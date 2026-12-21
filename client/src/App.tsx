import React, { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import {
  MousePointer2,
  StickyNote,
  Square,
  Circle,
  Type,
  Frame,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Trash2,
  Sparkles,
  X,
  Layers,
  GitBranch,
  FileText,
} from "lucide-react";

type Tool = "select" | "sticky" | "rect" | "ellipse" | "text" | "frame";
type ObjectType = Exclude<Tool, "select"> | "connector";

interface BoardObject {
  id: string;
  type: ObjectType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color?: string;
}

interface AiJobStatus {
  id: string;
  task: "cluster" | "diagram" | "summary";
  status: "queued" | "running" | "done" | "error";
  progress: number;
  message: string;
}

const COLORS: Record<ObjectType, string> = {
  sticky: "#FEF08A",
  rect: "#BFDBFE",
  ellipse: "#BBF7D0",
  text: "transparent",
  frame: "#F1F5F9",
  connector: "#475569",
};

export default function App() {
  const [boardId, setBoardId] = useState<string>("");
  const [token, setToken] = useState<string>("");
  const [status, setStatus] = useState<"connecting" | "live" | "offline">("connecting");
  const [objects, setObjects] = useState<BoardObject[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);

  // AI Facilitator UI state
  const [aiOpen, setAiOpen] = useState(false);
  const [diagramPrompt, setDiagramPrompt] = useState("Client -> API Gateway -> Redis -> Database");
  const [aiJob, setAiJob] = useState<AiJobStatus | null>(null);

  const docRef = useRef<Y.Doc | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const undoRef = useRef<Y.UndoManager | null>(null);
  const dragRef = useRef<{
    mode: "pan" | "move";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    objId?: string;
  } | null>(null);

  // 1. Initialize or join a board session
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const existingBoard = params.get("board");
    const existingToken = params.get("token");

    if (existingBoard && existingToken) {
      setBoardId(existingBoard);
      setToken(existingToken);
      return;
    }

    fetch("/api/eval/session", { method: "POST" })
      .then((res) => res.json())
      .then((data) => {
        setBoardId(data.board_id);
        setToken(data.owner_token);
        const url = new URL(window.location.href);
        url.searchParams.set("board", data.board_id);
        url.searchParams.set("token", data.owner_token);
        window.history.replaceState({}, "", url.toString());
      })
      .catch(() => setStatus("offline"));
  }, []);

  // 2. Connect Yjs CRDT + IndexedDB + WebSocket
  useEffect(() => {
    if (!boardId || !token) return;

    const doc = new Y.Doc();
    docRef.current = doc;
    const yObjects = doc.getMap<BoardObject>("objects");
    undoRef.current = new Y.UndoManager(yObjects);

    new IndexeddbPersistence(`mirro-${boardId}`, doc);

    const syncFromY = () => {
      setObjects(Array.from(yObjects.values()));
    };
    yObjects.observe(syncFromY);
    syncFromY();

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws?boardId=${boardId}&token=${token}`;
    const ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onopen = () => setStatus("live");
    ws.onclose = () => setStatus("offline");
    ws.onerror = () => setStatus("offline");

    ws.onmessage = (event) => {
      const update = new Uint8Array(event.data as ArrayBuffer);
      Y.applyUpdate(doc, update, "remote");
    };

    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "remote" && ws.readyState === WebSocket.OPEN) {
        ws.send(new Uint8Array(update));
      }
    });

    return () => {
      ws.close();
      doc.destroy();
    };
  }, [boardId, token]);

  // 3. Trigger async AI Facilitator job & poll progress
  const runAiTask = async (task: "cluster" | "diagram" | "summary") => {
    if (!boardId || !token) return;
    setAiJob({
      id: "pending",
      task,
      status: "queued",
      progress: 10,
      message: "Starting AI facilitator...",
    });

    try {
      const res = await fetch(`/api/boards/${boardId}/ai`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ task, prompt: diagramPrompt }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Failed to start AI job" }));
        setAiJob({
          id: "err",
          task,
          status: "error",
          progress: 100,
          message: err.error || "Request failed",
        });
        return;
      }

      const { jobId } = await res.json();
      const poll = setInterval(async () => {
        try {
          const pollRes = await fetch(`/api/boards/${boardId}/ai/${jobId}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!pollRes.ok) {
            clearInterval(poll);
            return;
          }
          const job: AiJobStatus = await pollRes.json();
          setAiJob(job);
          if (job.status === "done" || job.status === "error") {
            clearInterval(poll);
          }
        } catch {
          clearInterval(poll);
        }
      }, 250);
    } catch {
      setAiJob({
        id: "err",
        task,
        status: "error",
        progress: 100,
        message: "Network error calling AI endpoint",
      });
    }
  };

  const toCanvasCoords = (clientX: number, clientY: number) => ({
    x: (clientX - pan.x) / zoom,
    y: (clientY - pan.y) / zoom,
  });

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget) return;

    if (tool === "select") {
      setSelectedId(null);
      dragRef.current = {
        mode: "pan",
        startX: e.clientX,
        startY: e.clientY,
        origX: pan.x,
        origY: pan.y,
      };
      return;
    }

    const pos = toCanvasCoords(e.clientX, e.clientY);
    const id = crypto.randomUUID();
    const newObj: BoardObject = {
      id,
      type: tool,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      w: tool === "frame" ? 400 : tool === "sticky" ? 180 : 160,
      h: tool === "frame" ? 300 : tool === "sticky" ? 180 : 100,
      text: tool === "sticky" ? "New note" : tool === "text" ? "Text" : tool === "frame" ? "Frame" : "",
      color: COLORS[tool],
    };

    docRef.current?.transact(() => {
      docRef.current?.getMap<BoardObject>("objects").set(id, newObj);
    });
    setSelectedId(id);
    setTool("select");
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const drag = dragRef.current;
    if (!drag) return;

    if (drag.mode === "pan") {
      setPan({
        x: drag.origX + (e.clientX - drag.startX),
        y: drag.origY + (e.clientY - drag.startY),
      });
    } else if (drag.mode === "move" && drag.objId && docRef.current) {
      const yObjects = docRef.current.getMap<BoardObject>("objects");
      const current = yObjects.get(drag.objId);
      if (!current) return;
      docRef.current.transact(() => {
        yObjects.set(drag.objId!, {
          ...current,
          x: Math.round(drag.origX + (e.clientX - drag.startX) / zoom),
          y: Math.round(drag.origY + (e.clientY - drag.startY) / zoom),
        });
      });
    }
  };

  const handleMouseUp = () => {
    dragRef.current = null;
  };

  const updateText = (id: string, text: string) => {
    const yObjects = docRef.current?.getMap<BoardObject>("objects");
    const current = yObjects?.get(id);
    if (!current || !yObjects) return;
    docRef.current?.transact(() => {
      yObjects.set(id, { ...current, text });
    });
  };

  const deleteSelected = () => {
    if (!selectedId || !docRef.current) return;
    docRef.current.transact(() => {
      docRef.current?.getMap<BoardObject>("objects").delete(selectedId);
    });
    setSelectedId(null);
  };

  const tools: { id: Tool; icon: React.ReactNode; label: string }[] = [
    { id: "select", icon: <MousePointer2 size={18} />, label: "Select" },
    { id: "sticky", icon: <StickyNote size={18} />, label: "Sticky" },
    { id: "rect", icon: <Square size={18} />, label: "Rect" },
    { id: "ellipse", icon: <Circle size={18} />, label: "Ellipse" },
    { id: "text", icon: <Type size={18} />, label: "Text" },
    { id: "frame", icon: <Frame size={18} />, label: "Frame" },
  ];

  // Render frames behind regular shapes/stickies
  const sortedObjects = [...objects].sort((a, b) => {
    if (a.type === "frame" && b.type !== "frame") return -1;
    if (a.type !== "frame" && b.type === "frame") return 1;
    return 0;
  });

  return (
    <div
      className="relative w-screen h-screen bg-slate-50 overflow-hidden select-none"
      onMouseDown={handleCanvasMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onWheel={(e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          setZoom((z) => Math.min(3, Math.max(0.25, z - e.deltaY * 0.001)));
        }
      }}
      style={{
        backgroundImage: "radial-gradient(#cbd5e1 1px, transparent 1px)",
        backgroundSize: `${24 * zoom}px ${24 * zoom}px`,
        backgroundPosition: `${pan.x}px ${pan.y}px`,
        cursor: tool === "select" ? "grab" : "crosshair",
      }}
    >
      {/* Top Status Bar */}
      <div className="fixed top-4 left-4 z-20 flex items-center gap-3 bg-white/90 backdrop-blur px-4 py-2 rounded-xl shadow border border-slate-200">
        <span className="font-bold text-slate-800 tracking-tight">Mirro</span>
        <span
          className={`text-xs font-medium px-2 py-0.5 rounded-full ${
            status === "live"
              ? "bg-emerald-100 text-emerald-700"
              : "bg-amber-100 text-amber-700"
          }`}
        >
          {status === "live" ? "● Live CRDT" : "● Connecting/Offline"}
        </span>
        {boardId && (
          <button
            onClick={() => navigator.clipboard.writeText(window.location.href)}
            className="text-xs text-blue-600 hover:underline font-medium"
          >
            Copy Share Link
          </button>
        )}
      </div>

      {/* Top-Right AI Facilitator Button */}
      <button
        onClick={() => setAiOpen((v) => !v)}
        className="fixed top-4 right-4 z-30 flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl shadow-lg font-medium text-sm transition"
      >
        <Sparkles size={16} />
        AI Facilitator
      </button>

      {/* AI Facilitator Panel */}
      {aiOpen && (
        <div className="fixed top-16 right-4 z-30 w-80 bg-white rounded-2xl shadow-2xl border border-slate-200 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-slate-800">
              <Sparkles size={16} className="text-indigo-600" />
              AI Facilitator
            </div>
            <button onClick={() => setAiOpen(false)} className="text-slate-400 hover:text-slate-600">
              <X size={16} />
            </button>
          </div>

          <button
            onClick={() => runAiTask("cluster")}
            className="flex items-center gap-2 w-full px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-medium transition text-left"
          >
            <Layers size={16} className="text-indigo-600" />
            Cluster Sticky Notes
          </button>

          <div className="flex flex-col gap-1.5 border-t border-slate-100 pt-2">
            <label className="text-xs font-medium text-slate-500">Text to Diagram</label>
            <input
              type="text"
              value={diagramPrompt}
              onChange={(e) => setDiagramPrompt(e.target.value)}
              placeholder="Client -> API -> Database"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              onClick={() => runAiTask("diagram")}
              className="flex items-center justify-center gap-2 w-full px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition"
            >
              <GitBranch size={16} />
              Generate Diagram
            </button>
          </div>

          <button
            onClick={() => runAiTask("summary")}
            className="flex items-center gap-2 w-full px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-medium transition text-left border-t border-slate-100"
          >
            <FileText size={16} className="text-indigo-600" />
            Summarize Board & Actions
          </button>

          {aiJob && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex flex-col gap-1.5">
              <div className="flex justify-between text-xs font-medium text-slate-700">
                <span>{aiJob.message}</span>
                <span>{aiJob.progress}%</span>
              </div>
              <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    aiJob.status === "error" ? "bg-red-500" : "bg-indigo-600"
                  }`}
                  style={{ width: `${aiJob.progress}%` }}
                />
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-400">
            All AI edits land as a single CRDT transaction—synced live and 1-click undoable.
          </p>
        </div>
      )}

      {/* Left Toolbar */}
      <div className="fixed left-4 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-1 bg-white p-1.5 rounded-xl shadow-lg border border-slate-200">
        {tools.map((t) => (
          <button
            key={t.id}
            title={t.label}
            onClick={() => setTool(t.id)}
            className={`p-2.5 rounded-lg transition ${
              tool === t.id
                ? "bg-blue-600 text-white"
                : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            {t.icon}
          </button>
        ))}
        <div className="h-px bg-slate-200 my-1" />
        <button
          title="Undo"
          onClick={() => undoRef.current?.undo()}
          className="p-2.5 rounded-lg text-slate-700 hover:bg-slate-100"
        >
          <Undo2 size={18} />
        </button>
        <button
          title="Redo"
          onClick={() => undoRef.current?.redo()}
          className="p-2.5 rounded-lg text-slate-700 hover:bg-slate-100"
        >
          <Redo2 size={18} />
        </button>
        {selectedId && (
          <button
            title="Delete Selected"
            onClick={deleteSelected}
            className="p-2.5 rounded-lg text-red-600 hover:bg-red-50"
          >
            <Trash2 size={18} />
          </button>
        )}
      </div>

      {/* Bottom Zoom Controls */}
      <div className="fixed bottom-4 right-4 z-20 flex items-center gap-2 bg-white px-3 py-1.5 rounded-xl shadow border border-slate-200 text-sm text-slate-700">
        <button onClick={() => setZoom((z) => Math.max(0.25, z - 0.1))}>
          <ZoomOut size={16} />
        </button>
        <span className="w-12 text-center font-medium">{Math.round(zoom * 100)}%</span>
        <button onClick={() => setZoom((z) => Math.min(3, z + 0.1))}>
          <ZoomIn size={16} />
        </button>
      </div>

      {/* World Layer */}
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        {sortedObjects.map((obj) => {
          if (obj.type === "connector") {
            return (
              <div
                key={obj.id}
                style={{
                  left: obj.x,
                  top: obj.y,
                  width: Math.max(12, obj.w),
                  height: obj.h || 4,
                  backgroundColor: obj.color || "#475569",
                }}
                className="absolute rounded-full pointer-events-none"
              />
            );
          }

          return (
            <div
              key={obj.id}
              onMouseDown={(e) => {
                e.stopPropagation();
                setSelectedId(obj.id);
                dragRef.current = {
                  mode: "move",
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: obj.x,
                  origY: obj.y,
                  objId: obj.id,
                };
              }}
              style={{
                left: obj.x,
                top: obj.y,
                width: obj.w,
                height: obj.h,
                backgroundColor: obj.color || COLORS[obj.type],
                borderRadius: obj.type === "ellipse" ? "9999px" : "8px",
              }}
              className={`absolute p-3 flex shadow-sm cursor-move ${
                obj.type === "frame"
                  ? "items-start justify-start border-2 border-dashed border-slate-400"
                  : "items-center justify-center border border-slate-300/80"
              } ${selectedId === obj.id ? "ring-2 ring-blue-500" : ""}`}
            >
              <textarea
                value={obj.text}
                onChange={(e) => updateText(obj.id, e.target.value)}
                onMouseDown={(e) => e.stopPropagation()}
                className={`w-full h-full bg-transparent resize-none outline-none text-slate-800 ${
                  obj.type === "frame"
                    ? "text-xs font-bold uppercase tracking-wider text-slate-500"
                    : "text-sm text-center"
                }`}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}