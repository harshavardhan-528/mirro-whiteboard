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
  MessageSquare,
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
  Check,
} from "lucide-react";

type Role = "owner" | "editor" | "commenter" | "viewer";
type Tool = "select" | "sticky" | "rect" | "ellipse" | "text" | "frame" | "comment";
type ObjectType = Exclude<Tool, "select" | "comment"> | "connector";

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

interface CommentPin {
  id: string;
  x: number;
  y: number;
  text: string;
  author: string;
  color: string;
  resolved: boolean;
  createdAt: number;
}

interface RemoteCursor {
  userId: string;
  name: string;
  color: string;
  x: number;
  y: number;
  lastSeen: number;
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

const CURSOR_PALETTE = ["#2563EB", "#DB2777", "#059669", "#D97706", "#7C3AED", "#DC2626"];

function getRoleFromToken(jwtToken: string): Role {
  try {
    const payload = JSON.parse(atob(jwtToken.split(".")[1]));
    if (["owner", "editor", "commenter", "viewer"].includes(payload.role)) {
      return payload.role as Role;
    }
  } catch {
    // ignore malformed token
  }
  return "owner";
}

export default function App() {
  const [boardId, setBoardId] = useState<string>("");
  const [token, setToken] = useState<string>("");
  const [role, setRole] = useState<Role>("owner");
  const [roleTokens, setRoleTokens] = useState<Partial<Record<Role, string>>>({});
  const [status, setStatus] = useState<"connecting" | "live" | "offline">("connecting");
  const [objects, setObjects] = useState<BoardObject[]>([]);
  const [comments, setComments] = useState<CommentPin[]>([]);
  const [openCommentId, setOpenCommentId] = useState<string | null>(null);
  const [remoteCursors, setRemoteCursors] = useState<Record<string, RemoteCursor>>({});

  const [tool, setTool] = useState<Tool>("select");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [snapToGrid, setSnapToGrid] = useState(true);

  const snap = (v: number) => (snapToGrid ? Math.round(v / 20) * 20 : Math.round(v));

  // Local user identity for live cursors & comments
  const meRef = useRef<{ userId: string; name: string; color: string }>({
    userId: crypto.randomUUID().slice(0, 8),
    name: `User-${Math.floor(100 + Math.random() * 900)}`,
    color: CURSOR_PALETTE[Math.floor(Math.random() * CURSOR_PALETTE.length)],
  });

  // AI Facilitator UI state
  const [aiOpen, setAiOpen] = useState(false);
  const [diagramPrompt, setDiagramPrompt] = useState("Client -> API Gateway -> Redis -> Database");
  const [aiJob, setAiJob] = useState<AiJobStatus | null>(null);

  const docRef = useRef<Y.Doc | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const undoRef = useRef<Y.UndoManager | null>(null);
  const lastCursorSentRef = useRef<number>(0);
  const dragRef = useRef<{
    mode: "pan" | "move";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    objId?: string;
  } | null>(null);

  const canEdit = role === "owner" || role === "editor";
  const canComment = role === "owner" || role === "editor" || role === "commenter";

  // 1. Initialize or join a board session
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const existingBoard = params.get("board");
    const existingToken = params.get("token");

    if (existingBoard && existingToken) {
      setBoardId(existingBoard);
      setToken(existingToken);
      setRole(getRoleFromToken(existingToken));
      try {
        const cached = sessionStorage.getItem(`mirro-tokens-${existingBoard}`);
        if (cached) setRoleTokens(JSON.parse(cached));
      } catch {
        // ignore storage errors
      }
      return;
    }

    fetch("/api/eval/session", { method: "POST" })
      .then((res) => res.json())
      .then((data) => {
        const tokensMap: Record<Role, string> = {
          owner: data.owner_token,
          editor: data.editor_token,
          commenter: data.commenter_token,
          viewer: data.viewer_token,
        };
        setBoardId(data.board_id);
        setRoleTokens(tokensMap);
        setToken(data.owner_token);
        setRole("owner");
        sessionStorage.setItem(`mirro-tokens-${data.board_id}`, JSON.stringify(tokensMap));

        const url = new URL(window.location.href);
        url.searchParams.set("board", data.board_id);
        url.searchParams.set("token", data.owner_token);
        window.history.replaceState({}, "", url.toString());
      })
      .catch(() => setStatus("offline"));
  }, []);

  const switchRole = (nextRole: Role) => {
    const nextToken = roleTokens[nextRole];
    if (!nextToken) return;
    setRole(nextRole);
    setToken(nextToken);
    setTool("select");
    setSelectedId(null);
    if (nextRole !== "owner" && nextRole !== "editor") {
      setAiOpen(false);
    }
    const url = new URL(window.location.href);
    url.searchParams.set("token", nextToken);
    window.history.replaceState({}, "", url.toString());
  };

  // 2. Connect Yjs CRDT + IndexedDB + WebSocket (binary CRDT + JSON cursors)
  useEffect(() => {
    if (!boardId || !token) return;

    const doc = new Y.Doc();
    docRef.current = doc;
    const yObjects = doc.getMap<BoardObject>("objects");
    const yComments = doc.getMap<CommentPin>("comments");
    undoRef.current = new Y.UndoManager([yObjects, yComments]);

    new IndexeddbPersistence(`mirro-${boardId}`, doc);

    const syncObjects = () => setObjects(Array.from(yObjects.values()));
    const syncComments = () => setComments(Array.from(yComments.values()));
    yObjects.observe(syncObjects);
    yComments.observe(syncComments);
    syncObjects();
    syncComments();

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws?boardId=${boardId}&token=${token}`;
    const ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onopen = () => setStatus("live");
    ws.onclose = () => setStatus("offline");
    ws.onerror = () => setStatus("offline");

    ws.onmessage = (event) => {
      if (typeof event.data === "string") {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "cursor" && msg.userId !== meRef.current.userId) {
            setRemoteCursors((prev) => ({
              ...prev,
              [msg.userId]: { ...msg, lastSeen: Date.now() },
            }));
          }
        } catch {
          // ignore malformed presence frames
        }
        return;
      }

      const update = new Uint8Array(event.data as ArrayBuffer);
      Y.applyUpdate(doc, update, "remote");
    };

    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "remote" && ws.readyState === WebSocket.OPEN) {
        ws.send(new Uint8Array(update));
      }
    });

    // Prune stale cursors after 6 seconds of inactivity
    const pruneTimer = setInterval(() => {
      const now = Date.now();
      setRemoteCursors((prev) => {
        const next: Record<string, RemoteCursor> = {};
        let changed = false;
        for (const [id, c] of Object.entries(prev)) {
          if (now - c.lastSeen < 6000) next[id] = c;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 2000);

    return () => {
      clearInterval(pruneTimer);
      ws.close();
      doc.destroy();
    };
  }, [boardId, token]);

  // 3. Trigger async AI Facilitator job & poll progress
  const runAiTask = async (task: "cluster" | "diagram" | "summary") => {
    if (!boardId || !token || !canEdit) return;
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
      setOpenCommentId(null);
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

    if (tool === "comment") {
      if (!canComment) return;
      const id = crypto.randomUUID();
      const pin: CommentPin = {
        id,
        x: Math.round(pos.x),
        y: Math.round(pos.y),
        text: "",
        author: meRef.current.name,
        color: meRef.current.color,
        resolved: false,
        createdAt: Date.now(),
      };
      docRef.current?.transact(() => {
        docRef.current?.getMap<CommentPin>("comments").set(id, pin);
      });
      setOpenCommentId(id);
      setTool("select");
      return;
    }

    if (!canEdit) return;

    const id = crypto.randomUUID();
    const newObj: BoardObject = {
      id,
      type: tool,
      x: snap(pos.x),
      y: snap(pos.y),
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
    // Broadcast live cursor (throttled to ~25 fps)
    const now = Date.now();
    if (wsRef.current?.readyState === WebSocket.OPEN && now - lastCursorSentRef.current > 40) {
      lastCursorSentRef.current = now;
      const pos = toCanvasCoords(e.clientX, e.clientY);
      wsRef.current.send(
        JSON.stringify({
          type: "cursor",
          ...meRef.current,
          x: Math.round(pos.x),
          y: Math.round(pos.y),
        })
      );
    }

    const drag = dragRef.current;
    if (!drag) return;

    if (drag.mode === "pan") {
      setPan({
        x: drag.origX + (e.clientX - drag.startX),
        y: drag.origY + (e.clientY - drag.startY),
      });
    } else if (drag.mode === "move" && drag.objId && docRef.current && canEdit) {
      const yObjects = docRef.current.getMap<BoardObject>("objects");
      const current = yObjects.get(drag.objId);
      if (!current) return;
      docRef.current.transact(() => {
        yObjects.set(drag.objId!, {
          ...current,
          x: snap(drag.origX + (e.clientX - drag.startX) / zoom),
          y: snap(drag.origY + (e.clientY - drag.startY) / zoom),
        });
      });
    }
  };

  const handleMouseUp = () => {
    dragRef.current = null;
  };

  const updateText = (id: string, text: string) => {
    if (!canEdit) return;
    const yObjects = docRef.current?.getMap<BoardObject>("objects");
    const current = yObjects?.get(id);
    if (!current || !yObjects) return;
    docRef.current?.transact(() => {
      yObjects.set(id, { ...current, text });
    });
  };

  const updateCommentText = (id: string, text: string) => {
    if (!canComment) return;
    const yComments = docRef.current?.getMap<CommentPin>("comments");
    const current = yComments?.get(id);
    if (!current || !yComments) return;
    docRef.current?.transact(() => {
      yComments.set(id, { ...current, text });
    });
  };

  const resolveComment = (id: string) => {
    if (!canComment) return;
    docRef.current?.transact(() => {
      docRef.current?.getMap<CommentPin>("comments").delete(id);
    });
    if (openCommentId === id) setOpenCommentId(null);
  };

  const deleteSelected = () => {
    if (!selectedId || !docRef.current || !canEdit) return;
    docRef.current.transact(() => {
      docRef.current?.getMap<BoardObject>("objects").delete(selectedId);
    });
    setSelectedId(null);
  };

  const exportBoardJson = () => {
    const payload = {
      boardId,
      exportedAt: new Date().toISOString(),
      objects,
      comments,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mirro-${boardId || "board"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT")) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (!canEdit) return;
        e.preventDefault();
        if (e.shiftKey) undoRef.current?.redo();
        else undoRef.current?.undo();
        return;
      }

      if ((e.key === "Delete" || e.key === "Backspace") && selectedId && canEdit) {
        e.preventDefault();
        deleteSelected();
        return;
      }

      if (e.key === "Escape") {
        setTool("select");
        setSelectedId(null);
        setOpenCommentId(null);
        return;
      }

      const keyMap: Record<string, Tool> = {
        v: "select",
        s: "sticky",
        r: "rect",
        o: "ellipse",
        t: "text",
        f: "frame",
        c: "comment",
      };
      const next = keyMap[e.key.toLowerCase()];
      if (!next) return;
      if (next === "comment" && !canComment) return;
      if (next !== "select" && next !== "comment" && !canEdit) return;
      setTool(next);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canEdit, canComment, selectedId]);

  const tools: { id: Tool; icon: React.ReactNode; label: string; enabled: boolean }[] = [
    { id: "select", icon: <MousePointer2 size={18} />, label: "Select (V)", enabled: true },
    { id: "sticky", icon: <StickyNote size={18} />, label: "Sticky (S)", enabled: canEdit },
    { id: "rect", icon: <Square size={18} />, label: "Rect (R)", enabled: canEdit },
    { id: "ellipse", icon: <Circle size={18} />, label: "Ellipse (O)", enabled: canEdit },
    { id: "text", icon: <Type size={18} />, label: "Text (T)", enabled: canEdit },
    { id: "frame", icon: <Frame size={18} />, label: "Frame (F)", enabled: canEdit },
    { id: "comment", icon: <MessageSquare size={18} />, label: "Comment (C)", enabled: canComment },
  ];

  const sortedObjects = [...objects].sort((a, b) => {
    if (a.type === "frame" && b.type !== "frame") return -1;
    if (a.type !== "frame" && b.type === "frame") return 1;
    return 0;
  });

  const activePeers = Object.values(remoteCursors);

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
        {/* Presence Avatars */}
        <div className="flex items-center -space-x-1.5">
          <div
            title={`${meRef.current.name} (you - ${role})`}
            className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white ring-2 ring-white"
            style={{ backgroundColor: meRef.current.color }}
          >
            {meRef.current.name.slice(0, 1)}
          </div>
          {activePeers.map((p) => (
            <div
              key={p.userId}
              title={p.name}
              className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white ring-2 ring-white"
              style={{ backgroundColor: p.color }}
            >
              {p.name.slice(0, 1)}
            </div>
          ))}
        </div>
        {/* Role Switcher / RBAC Demo Bar */}
        {Object.keys(roleTokens).length > 0 && (
          <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
            {(["owner", "editor", "commenter", "viewer"] as Role[]).map((r) => (
              <button
                key={r}
                onClick={() => switchRole(r)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium capitalize transition ${
                  role === r
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        )}
        {boardId && (
          <button
            onClick={() => navigator.clipboard.writeText(window.location.href)}
            className="text-xs text-blue-600 hover:underline font-medium"
          >
            Copy Share Link
          </button>
        )}
      </div>

      {/* Offline Reconnect Banner */}
      {status === "offline" && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-30 bg-amber-50 border border-amber-300 text-amber-800 px-4 py-1.5 rounded-full shadow text-xs font-medium">
          Working offline — changes are saved locally in IndexedDB and will sync on reconnect.
        </div>
      )}

      {/* Top-Right AI Facilitator Button */}
      <button
        onClick={() => setAiOpen((v) => !v)}
        disabled={!canEdit}
        title={!canEdit ? "Only owner and editor can run AI actions" : "Open AI Facilitator"}
        className="fixed top-4 right-4 z-30 flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl shadow-lg font-medium text-sm transition disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <Sparkles size={16} />
        AI Facilitator
      </button>

      {/* AI Facilitator Panel */}
      {aiOpen && canEdit && (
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
            title={t.enabled ? t.label : `${t.label} (disabled for ${role})`}
            disabled={!t.enabled}
            onClick={() => setTool(t.id)}
            className={`p-2.5 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed ${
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
          title="Undo (Ctrl+Z)"
          disabled={!canEdit}
          onClick={() => undoRef.current?.undo()}
          className="p-2.5 rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Undo2 size={18} />
        </button>
        <button
          title="Redo (Ctrl+Shift+Z)"
          disabled={!canEdit}
          onClick={() => undoRef.current?.redo()}
          className="p-2.5 rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Redo2 size={18} />
        </button>
        {selectedId && canEdit && (
          <button
            title="Delete Selected (Del)"
            onClick={deleteSelected}
            className="p-2.5 rounded-lg text-red-600 hover:bg-red-50"
          >
            <Trash2 size={18} />
          </button>
        )}
      </div>

      {/* Bottom Zoom Controls + Grid Snap & Export */}
      <div className="fixed bottom-4 right-4 z-20 flex items-center gap-2 bg-white px-3 py-1.5 rounded-xl shadow border border-slate-200 text-sm text-slate-700">
        <button onClick={() => setZoom((z) => Math.max(0.25, z - 0.1))}>
          <ZoomOut size={16} />
        </button>
        <span className="w-12 text-center font-medium">{Math.round(zoom * 100)}%</span>
        <button onClick={() => setZoom((z) => Math.min(3, z + 0.1))}>
          <ZoomIn size={16} />
        </button>
        <div className="h-4 w-px bg-slate-200 mx-1" />
        <button
          onClick={() => setSnapToGrid((v) => !v)}
          className={`px-2 py-0.5 rounded-md text-xs font-medium transition ${
            snapToGrid ? "bg-blue-100 text-blue-700" : "text-slate-500 hover:bg-slate-100"
          }`}
          title="Toggle 20px snap-to-grid"
        >
          Grid {snapToGrid ? "ON" : "OFF"}
        </button>
        <button
          onClick={exportBoardJson}
          className="px-2 py-0.5 rounded-md text-xs font-medium text-slate-600 hover:bg-slate-100 transition"
          title="Export board as JSON"
        >
          Export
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
                if (!canEdit) return;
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
              className={`absolute p-3 flex shadow-sm ${
                canEdit ? "cursor-move" : "cursor-default"
              } ${
                obj.type === "frame"
                  ? "items-start justify-start border-2 border-dashed border-slate-400"
                  : "items-center justify-center border border-slate-300/80"
              } ${selectedId === obj.id ? "ring-2 ring-blue-500" : ""}`}
            >
              <textarea
                value={obj.text}
                readOnly={!canEdit}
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

        {/* Anchored Comment Pins */}
        {comments.map((pin) => (
          <div
            key={pin.id}
            style={{ left: pin.x, top: pin.y }}
            className="absolute z-30"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setOpenCommentId(openCommentId === pin.id ? null : pin.id)}
              className="w-7 h-7 rounded-full rounded-bl-none flex items-center justify-center text-white shadow-md ring-2 ring-white hover:scale-110 transition"
              style={{ backgroundColor: pin.color }}
              title={`Comment by ${pin.author}`}
            >
              <MessageSquare size={13} />
            </button>
            {openCommentId === pin.id && (
              <div className="mt-1 w-60 bg-white rounded-xl shadow-xl border border-slate-200 p-2.5 flex flex-col gap-2">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                  <span>{pin.author}</span>
                  {canComment && (
                    <button
                      onClick={() => resolveComment(pin.id)}
                      className="flex items-center gap-1 text-emerald-600 hover:underline"
                      title="Resolve comment"
                    >
                      <Check size={12} /> Resolve
                    </button>
                  )}
                </div>
                <textarea
                  autoFocus={canComment}
                  readOnly={!canComment}
                  value={pin.text}
                  onChange={(e) => updateCommentText(pin.id, e.target.value)}
                  placeholder={canComment ? "Write a comment..." : "Read-only"}
                  rows={3}
                  className="w-full text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-lg p-1.5 outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />
              </div>
            )}
          </div>
        ))}

        {/* Live Remote Cursors */}
        {activePeers.map((c) => (
          <div
            key={c.userId}
            style={{ left: c.x, top: c.y }}
            className="absolute z-40 pointer-events-none transition-all duration-75"
          >
            <MousePointer2
              size={18}
              fill={c.color}
              color="#FFFFFF"
              className="-ml-0.5 -mt-0.5 drop-shadow"
            />
            <span
              className="ml-3 -mt-1 inline-block px-1.5 py-0.5 rounded-full text-[10px] font-semibold text-white whitespace-nowrap shadow"
              style={{ backgroundColor: c.color }}
            >
              {c.name}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}