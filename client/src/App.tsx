import React, { useEffect, useMemo, useRef, useState } from "react";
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
  FileText,
  Check,
  Sun,
  Moon,
  Command,
  Copy,
  Lock,
  Unlock,
  ArrowUp,
  ArrowDown,
  Maximize2,
  Download,
  Grid,
  Bold,
  AlignLeft,
  AlignCenter,
  LayoutTemplate,
  Wand2,
  Send,
  MoveRight,
  History,
  Bell,
} from "lucide-react";

type Role = "owner" | "editor" | "commenter" | "viewer";
type Tool = "select" | "sticky" | "rect" | "ellipse" | "text" | "frame" | "comment" | "arrow";
type ObjectType = "sticky" | "rect" | "ellipse" | "text" | "frame" | "connector";
type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

interface BoardObject {
  id: string;
  type: ObjectType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color?: string;
  zIndex?: number;
  locked?: boolean;
  fontSize?: "sm" | "md" | "lg";
  bold?: boolean;
  align?: "left" | "center";
  fromId?: string;
  toId?: string;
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

interface VersionMeta {
  id: string;
  label: string;
  createdAt: number;
  objectCount: number;
}

interface MentionNotification {
  id: string;
  commentId: string;
  author: string;
  text: string;
  time: string;
  read: boolean;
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

interface AiLogEntry {
  id: string;
  time: string;
  text: string;
  kind: "info" | "done" | "error";
}

const COLORS: Record<ObjectType, string> = {
  sticky: "#FEF08A",
  rect: "#BFDBFE",
  ellipse: "#BBF7D0",
  text: "transparent",
  frame: "#F1F5F9",
  connector: "#475569",
};

const SWATCHES = ["#FEF08A", "#BFDBFE", "#BBF7D0", "#FBCFE8", "#DDD6FE", "#FED7AA", "#F1F5F9"];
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

function getEdgeAnchor(obj: BoardObject, targetX: number, targetY: number) {
  const cx = obj.x + obj.w / 2;
  const cy = obj.y + obj.h / 2;
  const dx = targetX - cx;
  const dy = targetY - cy;
  if (Math.abs(dx) * obj.h > Math.abs(dy) * obj.w) {
    return dx >= 0 ? { x: obj.x + obj.w, y: cy } : { x: obj.x, y: cy };
  }
  return dy >= 0 ? { x: cx, y: obj.y + obj.h } : { x: cx, y: obj.y };
}

export default function App() {
  const [boardId, setBoardId] = useState<string>("");
  const [boardTitle, setBoardTitle] = useState<string>("System Architecture Studio");
  const [token, setToken] = useState<string>("");
  const [role, setRole] = useState<Role>("owner");
  const [roleTokens, setRoleTokens] = useState<Partial<Record<Role, string>>>({});
  const [status, setStatus] = useState<"connecting" | "live" | "offline">("connecting");
  const [objects, setObjects] = useState<BoardObject[]>([]);
  const [comments, setComments] = useState<CommentPin[]>([]);
  const [openCommentId, setOpenCommentId] = useState<string | null>(null);
  const [remoteCursors, setRemoteCursors] = useState<Record<string, RemoteCursor>>({});

  const [tool, setTool] = useState<Tool>("select");
  const [arrowStartId, setArrowStartId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [darkMode, setDarkMode] = useState(false);

  // Modals & Drawers
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [versions, setVersions] = useState<VersionMeta[]>([]);
  const [versionName, setVersionName] = useState("");
  const lastSavedCountRef = useRef<number>(0);

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<MentionNotification[]>([]);
  const seenMentionsRef = useRef<Set<string>>(new Set());

  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("Client -> API Gateway -> Redis -> PostgreSQL");
  const [aiJob, setAiJob] = useState<AiJobStatus | null>(null);
  const [aiLogs, setAiLogs] = useState<AiLogEntry[]>([
    { id: "init", time: "Ready", text: "AI Facilitator connected to Yjs CRDT transaction queue.", kind: "info" },
  ]);

  const snap = (v: number) => (snapToGrid ? Math.round(v / 20) * 20 : Math.round(v));

  const meRef = useRef<{ userId: string; name: string; color: string }>({
    userId: crypto.randomUUID().slice(0, 8),
    name: `User-${Math.floor(100 + Math.random() * 900)}`,
    color: CURSOR_PALETTE[Math.floor(Math.random() * CURSOR_PALETTE.length)],
  });

  const docRef = useRef<Y.Doc | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const undoRef = useRef<Y.UndoManager | null>(null);
  const lastCursorSentRef = useRef<number>(0);
  const dragRef = useRef<{
    mode: "pan" | "move" | "resize";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW?: number;
    origH?: number;
    handle?: ResizeHandle;
    objId?: string;
  } | null>(null);

  const canEdit = role === "owner" || role === "editor";
  const canComment = role === "owner" || role === "editor" || role === "commenter";

  const selectedObj = useMemo(
    () => objects.find((o) => o.id === selectedId) || null,
    [objects, selectedId]
  );

  const pushAiLog = (text: string, kind: "info" | "done" | "error" = "info") => {
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    setAiLogs((prev) => [{ id: crypto.randomUUID(), time, text, kind }, ...prev].slice(0, 12));
  };

  // M4: Auto-save a server snapshot every 2 minutes if the board changed
  useEffect(() => {
    if (!boardId || !token || !canEdit) return;
    const timer = setInterval(async () => {
      if (objects.length === 0 || objects.length === lastSavedCountRef.current) return;
      try {
        const res = await fetch(`/api/boards/${boardId}/versions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ label: `Auto-save (${objects.length} objs)` }),
        });
        if (res.ok) lastSavedCountRef.current = objects.length;
      } catch {
        // silent background auto-save
      }
    }, 120000);
    return () => clearInterval(timer);
  }, [boardId, token, canEdit, objects.length]);

  // M4: Server Version History helpers
  const fetchVersions = async () => {
    if (!boardId || !token) return;
    try {
      const res = await fetch(`/api/boards/${boardId}/versions`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setVersions(data.versions || []);
      }
    } catch {
      // ignore network error
    }
  };

  const createCheckpoint = async (customLabel?: string) => {
    if (!boardId || !token || !canEdit) return;
    const label = customLabel?.trim() || versionName.trim() || `Checkpoint (${objects.length} objs)`;
    try {
      const res = await fetch(`/api/boards/${boardId}/versions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ label }),
      });
      if (res.ok) {
        setVersionName("");
        lastSavedCountRef.current = objects.length;
        await fetchVersions();
        pushAiLog(`Saved version "${label}".`, "done");
      } else {
        alert(`Save failed (${res.status}). Check backend server.`);
      }
    } catch {
      alert("Network error saving version.");
    }
  };

  const restoreVersion = async (versionId: string) => {
    if (!boardId || !token || !canEdit) return;
    try {
      const res = await fetch(`/api/boards/${boardId}/versions/${versionId}/restore`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setHistoryOpen(false);
        pushAiLog("Restored board from server snapshot (CRDT synced).", "done");
        setTimeout(zoomToFit, 100);
      } else {
        alert(`Restore failed (${res.status}).`);
      }
    } catch {
      alert("Network error restoring snapshot.");
    }
  };

  const deleteVersion = async (versionId: string) => {
    if (!boardId || !token || !canEdit) return;
    try {
      const res = await fetch(`/api/boards/${boardId}/versions/${versionId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const msg = await res.text();
        alert(`Delete failed (${res.status}): ${msg || "Check backend server"}`);
        return;
      }
      setVersions((prev) => prev.filter((v) => v.id !== versionId));
      pushAiLog("Removed snapshot from server history.", "info");
    } catch {
      alert("Network error deleting snapshot.");
    }
  };

  const clearAllHistory = async () => {
    if (!boardId || !token || !canEdit) return;
    if (!window.confirm("Clear ALL server version history snapshots? Your current board will not be erased.")) {
      return;
    }
    try {
      const res = await fetch(`/api/boards/${boardId}/versions`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const msg = await res.text();
        alert(`Clear history failed (${res.status}): ${msg || "Check backend server"}`);
        return;
      }
      setVersions([]);
      pushAiLog("Cleared all server version history.", "info");
    } catch {
      alert("Network error clearing history.");
    }
  };

  // M5: Detect @mentions in comments and push to in-app notification bell
  useEffect(() => {
    comments.forEach((c) => {
      const matches = c.text.match(/@[a-zA-Z0-9_-]+/g);
      if (matches && matches.length > 0) {
        const key = `${c.id}:${c.text}`;
        if (!seenMentionsRef.current.has(key)) {
          seenMentionsRef.current.add(key);
          setNotifications((prev) =>
            [
              {
                id: crypto.randomUUID(),
                commentId: c.id,
                author: c.author,
                text: c.text,
                time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                read: false,
              },
              ...prev,
            ].slice(0, 15)
          );
        }
      }
    });
  }, [comments]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const clearBoard = async () => {
    if (!canEdit || !docRef.current) return;
    if (!window.confirm("Clear the entire board? A safety snapshot will be saved to History.")) {
      return;
    }
    if (objects.length > 0) {
      await createCheckpoint("Before Clear Board");
    }
    docRef.current.transact(() => {
      docRef.current?.getMap<BoardObject>("objects").clear();
      docRef.current?.getMap<CommentPin>("comments").clear();
    });
    setSelectedId(null);
    setOpenCommentId(null);
    setPan({ x: 0, y: 0 });
    setZoom(1);
    pushAiLog("Board cleared (safety snapshot saved in History).", "info");
  };

  // 1. Initialize or join board session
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
    setArrowStartId(null);
    setSelectedId(null);
    if (nextRole !== "owner" && nextRole !== "editor") {
      setAiOpen(false);
    }
    const url = new URL(window.location.href);
    url.searchParams.set("token", nextToken);
    window.history.replaceState({}, "", url.toString());
  };

  // 2. Connect Yjs CRDT + IndexedDB + WebSocket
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

  // 3. Auto-Layout
  const autoLayoutBoard = () => {
    if (!canEdit || !docRef.current) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const items = Array.from(yObjects.values()).filter((o) => o.type !== "connector" && o.type !== "frame");
    if (items.length === 0) return;

    const cols = Math.max(2, Math.min(4, Math.ceil(Math.sqrt(items.length))));
    const gapX = 60;
    const gapY = 60;
    const startX = 120;
    const startY = 140;

    docRef.current.transact(() => {
      items.forEach((item, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        yObjects.set(item.id, {
          ...item,
          x: snap(startX + col * (Math.max(item.w, 180) + gapX)),
          y: snap(startY + row * (Math.max(item.h, 110) + gapY)),
        });
      });
    });
    pushAiLog(`Auto-aligned ${items.length} objects into a clean ${cols}-column grid (1 CRDT tx).`, "done");
    setTimeout(zoomToFit, 80);
  };

  // 4. Apply Starter Template
  const applyTemplate = (kind: "architecture" | "retro" | "roadmap") => {
    if (!canEdit || !docRef.current) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const newItems: BoardObject[] = [];

    if (kind === "architecture") {
      setBoardTitle("Microservices Architecture");
      const n1 = { id: crypto.randomUUID(), type: "rect" as const, x: 100, y: 220, w: 170, h: 90, text: "Web / Mobile\nClient", color: "#BFDBFE", bold: true, align: "center" as const, zIndex: 2 };
      const n2 = { id: crypto.randomUUID(), type: "rect" as const, x: 350, y: 220, w: 170, h: 90, text: "API Gateway\n& Auth", color: "#DDD6FE", bold: true, align: "center" as const, zIndex: 2 };
      const n3 = { id: crypto.randomUUID(), type: "rect" as const, x: 600, y: 120, w: 170, h: 90, text: "Core Service\n(Node / Java)", color: "#FEF08A", bold: true, align: "center" as const, zIndex: 2 };
      const n4 = { id: crypto.randomUUID(), type: "rect" as const, x: 600, y: 320, w: 170, h: 90, text: "AI Worker\nQueue", color: "#FBCFE8", bold: true, align: "center" as const, zIndex: 2 };
      const n5 = { id: crypto.randomUUID(), type: "rect" as const, x: 860, y: 220, w: 170, h: 90, text: "Redis + Primary\nDatabase", color: "#BBF7D0", bold: true, align: "center" as const, zIndex: 2 };
      newItems.push(
        n1, n2, n3, n4, n5,
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: n1.id, toId: n2.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: n2.id, toId: n3.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: n2.id, toId: n4.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: n3.id, toId: n5.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: n4.id, toId: n5.id, zIndex: 1 }
      );
    } else if (kind === "retro") {
      setBoardTitle("Sprint Retrospective");
      newItems.push(
        { id: crypto.randomUUID(), type: "frame", x: 80, y: 120, w: 280, h: 400, text: "WENT WELL", color: "#ECFDF5", zIndex: 0 },
        { id: crypto.randomUUID(), type: "frame", x: 400, y: 120, w: 280, h: 400, text: "TO IMPROVE", color: "#FEF3C7", zIndex: 0 },
        { id: crypto.randomUUID(), type: "frame", x: 720, y: 120, w: 280, h: 400, text: "ACTION ITEMS", color: "#EFF6FF", zIndex: 0 },
        { id: crypto.randomUUID(), type: "sticky", x: 110, y: 180, w: 220, h: 110, text: "Zero-downtime release!", color: "#BBF7D0", align: "left", zIndex: 2 },
        { id: crypto.randomUUID(), type: "sticky", x: 430, y: 180, w: 220, h: 110, text: "Need faster CI checks", color: "#FEF08A", align: "left", zIndex: 2 },
        { id: crypto.randomUUID(), type: "sticky", x: 750, y: 180, w: 220, h: 110, text: "Add automated eval script", color: "#BFDBFE", align: "left", zIndex: 2 }
      );
    } else {
      setBoardTitle("Q1 Product Roadmap");
      newItems.push(
        { id: crypto.randomUUID(), type: "frame", x: 80, y: 140, w: 300, h: 320, text: "NOW (M1)", color: "#EFF6FF", zIndex: 0 },
        { id: crypto.randomUUID(), type: "frame", x: 420, y: 140, w: 300, h: 320, text: "NEXT (M2)", color: "#F5F3FF", zIndex: 0 },
        { id: crypto.randomUUID(), type: "frame", x: 760, y: 140, w: 300, h: 320, text: "LATER (M3)", color: "#F1F5F9", zIndex: 0 },
        { id: crypto.randomUUID(), type: "rect", x: 110, y: 200, w: 240, h: 80, text: "Real-Time CRDT Sync", color: "#BFDBFE", bold: true, zIndex: 2 },
        { id: crypto.randomUUID(), type: "rect", x: 450, y: 200, w: 240, h: 80, text: "AI Facilitator Studio", color: "#DDD6FE", bold: true, zIndex: 2 },
        { id: crypto.randomUUID(), type: "rect", x: 790, y: 200, w: 240, h: 80, text: "Enterprise SSO & Audit", color: "#FED7AA", bold: true, zIndex: 2 }
      );
    }

    docRef.current.transact(() => {
      yObjects.clear();
      newItems.forEach((item) => yObjects.set(item.id, item));
    });
    setTemplatesOpen(false);
    pushAiLog(`Loaded "${kind}" starter template (${newItems.length} objects).`, "done");
    setTimeout(zoomToFit, 80);
  };

  // 5. Async AI Facilitator
  const runAiTask = async (task: "cluster" | "diagram" | "summary", customPrompt?: string) => {
    if (!boardId || !token || !canEdit) return;
    const promptToSend = customPrompt ?? aiPrompt;
    setAiOpen(true);
    pushAiLog(`Queued AI ${task}: "${promptToSend.slice(0, 40)}"`, "info");
    setAiJob({
      id: "pending",
      task,
      status: "queued",
      progress: 10,
      message: "Planning changes...",
    });

    try {
      const res = await fetch(`/api/boards/${boardId}/ai`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ task, prompt: promptToSend }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Failed to start AI job" }));
        setAiJob({ id: "err", task, status: "error", progress: 100, message: err.error || "Request failed" });
        pushAiLog(`Error: ${err.error || "Request failed"}`, "error");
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
          if (job.status === "done") {
            clearInterval(poll);
            pushAiLog(job.message, "done");
          } else if (job.status === "error") {
            clearInterval(poll);
            pushAiLog(job.message, "error");
          }
        } catch {
          clearInterval(poll);
        }
      }, 250);
    } catch {
      setAiJob({ id: "err", task, status: "error", progress: 100, message: "Network error calling AI endpoint" });
      pushAiLog("Network error calling AI endpoint", "error");
    }
  };

  // Object mutations
  const patchObject = (id: string, patch: Partial<BoardObject>) => {
    if (!canEdit || !docRef.current) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const current = yObjects.get(id);
    if (!current) return;
    docRef.current.transact(() => {
      yObjects.set(id, { ...current, ...patch });
    });
  };

  const duplicateSelected = () => {
    if (!canEdit || !selectedObj || selectedObj.type === "connector" || !docRef.current) return;
    const id = crypto.randomUUID();
    const copy: BoardObject = {
      ...selectedObj,
      id,
      x: snap(selectedObj.x + 30),
      y: snap(selectedObj.y + 30),
      locked: false,
      zIndex: (selectedObj.zIndex || 0) + 1,
    };
    docRef.current.transact(() => {
      docRef.current?.getMap<BoardObject>("objects").set(id, copy);
    });
    setSelectedId(id);
  };

  const deleteSelected = () => {
    if (!selectedId || !docRef.current || !canEdit) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const target = yObjects.get(selectedId);
    if (target?.locked) return;
    docRef.current.transact(() => {
      yObjects.delete(selectedId);
      for (const [k, v] of yObjects.entries()) {
        if (v.type === "connector" && (v.fromId === selectedId || v.toId === selectedId)) {
          yObjects.delete(k);
        }
      }
    });
    setSelectedId(null);
  };

  const shiftLayer = (delta: number) => {
    if (!selectedObj || !canEdit) return;
    const maxZ = objects.reduce((m, o) => Math.max(m, o.zIndex || 0), 0);
    const minZ = objects.reduce((m, o) => Math.min(m, o.zIndex || 0), 0);
    patchObject(selectedObj.id, { zIndex: delta > 0 ? maxZ + 1 : minZ - 1 });
  };

  const zoomToFit = () => {
    const boxes = objects.filter((o) => o.type !== "connector");
    if (boxes.length === 0) {
      setPan({ x: 0, y: 0 });
      setZoom(1);
      return;
    }
    const minX = Math.min(...boxes.map((o) => o.x));
    const minY = Math.min(...boxes.map((o) => o.y));
    const maxX = Math.max(...boxes.map((o) => o.x + o.w));
    const maxY = Math.max(...boxes.map((o) => o.y + o.h));
    const bw = Math.max(240, maxX - minX + 180);
    const bh = Math.max(240, maxY - minY + 180);
    const nextZoom = Math.min(1.4, Math.max(0.25, Math.min(window.innerWidth / bw, window.innerHeight / bh)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setZoom(nextZoom);
    setPan({
      x: Math.round(window.innerWidth / 2 - cx * nextZoom),
      y: Math.round(window.innerHeight / 2 - cy * nextZoom),
    });
  };

  // Export helpers (JSON, SVG, PNG, PDF)
  const exportBoardJson = () => {
    const payload = { boardId, title: boardTitle, exportedAt: new Date().toISOString(), objects, comments };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mirro-${boardId || "board"}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushAiLog("Exported board as JSON.", "done");
  };

  const escapeXml = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  const buildBoardSvg = () => {
    const boxes = objects.filter((o) => o.type !== "connector");
    const pad = 60;
    const minX = boxes.length ? Math.min(...boxes.map((o) => o.x)) - pad : 0;
    const minY = boxes.length ? Math.min(...boxes.map((o) => o.y)) - pad : 0;
    const maxX = boxes.length ? Math.max(...boxes.map((o) => o.x + o.w)) + pad : 800;
    const maxY = boxes.length ? Math.max(...boxes.map((o) => o.y + o.h)) + pad : 600;
    const width = Math.max(400, Math.round(maxX - minX));
    const height = Math.max(300, Math.round(maxY - minY));
    const bg = darkMode ? "#020617" : "#F8FAFC";
    const strokeCol = darkMode ? "#94A3B8" : "#475569";

    const lines: string[] = [];
    lines.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}">`);
    lines.push(`<defs><marker id="arr" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="${strokeCol}"/></marker></defs>`);
    lines.push(`<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${bg}" />`);

    connectors.forEach((c) => {
      if (c.fromId && c.toId) {
        const a = nodesById.get(c.fromId);
        const b = nodesById.get(c.toId);
        if (!a || !b) return;
        const start = getEdgeAnchor(a, b.x + b.w / 2, b.y + b.h / 2);
        const end = getEdgeAnchor(b, a.x + a.w / 2, a.y + a.h / 2);
        const mx = (start.x + end.x) / 2;
        lines.push(`<path d="M ${start.x} ${start.y} C ${mx} ${start.y}, ${mx} ${end.y}, ${end.x} ${end.y}" fill="none" stroke="${strokeCol}" stroke-width="2.5" marker-end="url(#arr)" />`);
      } else {
        lines.push(`<line x1="${c.x}" y1="${c.y + (c.h || 4) / 2}" x2="${c.x + Math.max(12, c.w)}" y2="${c.y + (c.h || 4) / 2}" stroke="${strokeCol}" stroke-width="2.5" marker-end="url(#arr)" />`);
      }
    });

    sortedNodes.forEach((o) => {
      const fill = o.color || COLORS[o.type];
      if (o.type === "ellipse") {
        lines.push(`<ellipse cx="${o.x + o.w / 2}" cy="${o.y + o.h / 2}" rx="${o.w / 2}" ry="${o.h / 2}" fill="${fill}" stroke="#94A3B8" stroke-width="1.5" />`);
      } else {
        const dash = o.type === "frame" ? ` stroke-dasharray="6 4"` : "";
        lines.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="12" fill="${fill}" stroke="#94A3B8" stroke-width="1.5"${dash} />`);
      }
      const textLines = (o.text || "").split("\n");
      const fontSize = o.fontSize === "lg" ? 18 : o.fontSize === "sm" ? 12 : 14;
      const fontWeight = o.bold ? "700" : "500";
      const startY = o.type === "frame" ? o.y + 22 : o.y + o.h / 2 - ((textLines.length - 1) * (fontSize + 4)) / 2;
      const xPos = o.type === "frame" || o.align === "left" ? o.x + 14 : o.x + o.w / 2;
      const anchor = o.type === "frame" || o.align === "left" ? "start" : "middle";
      textLines.forEach((line, idx) => {
        lines.push(
          `<text x="${xPos}" y="${startY + idx * (fontSize + 4)}" text-anchor="${anchor}" dominant-baseline="middle" font-family="Inter, Arial, sans-serif" font-size="${fontSize}" font-weight="${fontWeight}" fill="#0F172A">${escapeXml(line)}</text>`
        );
      });
    });

    lines.push(`</svg>`);
    return { svg: lines.join("\n"), width, height };
  };

  const exportBoardSvg = () => {
    const { svg } = buildBoardSvg();
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(boardTitle || "mirro-board").toLowerCase().replace(/\s+/g, "-")}.svg`;
    a.click();
    URL.revokeObjectURL(url);
    setExportOpen(false);
    pushAiLog("Exported board as SVG.", "done");
  };

  const exportBoardPng = () => {
    const { svg, width, height } = buildBoardSvg();
    const img = new Image();
    const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      const scale = 2; // crisp HD output
      const canvas = document.createElement("canvas");
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL("image/png");
        const a = document.createElement("a");
        a.href = pngUrl;
        a.download = `${(boardTitle || "mirro-board").toLowerCase().replace(/\s+/g, "-")}.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
      setExportOpen(false);
      pushAiLog("Exported board as PNG.", "done");
    };
    img.src = url;
  };

  const exportBoardPdf = () => {
    const { svg } = buildBoardSvg();
    const win = window.open("", "_blank");
    if (!win) {
      pushAiLog("Pop-up blocked — allow pop-ups to export PDF.", "error");
      return;
    }
    win.document.write(`<!doctype html><html><head><title>${escapeXml(boardTitle || "Mirro Board")}</title>
      <style>
        body { margin: 0; padding: 24px; display: flex; flex-direction: column; align-items: center; font-family: Inter, sans-serif; }
        h2 { margin: 0 0 12px 0; font-size: 16px; color: #0f172a; }
        svg { max-width: 100%; height: auto; border: 1px solid #e2e8f0; border-radius: 12px; }
        @media print { body { padding: 0; } svg { border: none; } }
      </style></head><body>
      <h2>${escapeXml(boardTitle || "Mirro Board")}</h2>
      ${svg}
      <script>window.onload = () => { setTimeout(() => window.print(), 200); };</script>
      </body></html>`);
    win.document.close();
    setExportOpen(false);
    pushAiLog("Opened print-ready PDF view.", "done");
  };

  const toCanvasCoords = (clientX: number, clientY: number) => ({
    x: (clientX - pan.x) / zoom,
    y: (clientY - pan.y) / zoom,
  });

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget) return;
    setArrowStartId(null);
    setExportOpen(false);

    if (tool === "select" || tool === "arrow") {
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
      docRef.current?.transact(() => {
        docRef.current?.getMap<CommentPin>("comments").set(id, {
          id,
          x: Math.round(pos.x),
          y: Math.round(pos.y),
          text: "",
          author: meRef.current.name,
          color: meRef.current.color,
          resolved: false,
          createdAt: Date.now(),
        });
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
      w: tool === "frame" ? 400 : tool === "sticky" ? 180 : 170,
      h: tool === "frame" ? 300 : tool === "sticky" ? 160 : 96,
      text: tool === "sticky" ? "New note" : tool === "text" ? "Heading" : tool === "frame" ? "Section" : "Node",
      color: COLORS[tool],
      zIndex: objects.length + 1,
      locked: false,
      fontSize: tool === "text" ? "lg" : "md",
      bold: tool === "text" || tool === "frame",
      align: "center",
    };

    docRef.current?.transact(() => {
      docRef.current?.getMap<BoardObject>("objects").set(id, newObj);
    });
    setSelectedId(id);
    setTool("select");
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const now = Date.now();
    if (wsRef.current?.readyState === WebSocket.OPEN && now - lastCursorSentRef.current > 40) {
      lastCursorSentRef.current = now;
      const pos = toCanvasCoords(e.clientX, e.clientY);
      wsRef.current.send(
        JSON.stringify({ type: "cursor", ...meRef.current, x: Math.round(pos.x), y: Math.round(pos.y) })
      );
    }

    const drag = dragRef.current;
    if (!drag) return;

    if (drag.mode === "pan") {
      setPan({ x: drag.origX + (e.clientX - drag.startX), y: drag.origY + (e.clientY - drag.startY) });
    } else if (drag.mode === "move" && drag.objId && docRef.current && canEdit) {
      const yObjects = docRef.current.getMap<BoardObject>("objects");
      const current = yObjects.get(drag.objId);
      if (!current || current.locked) return;
      docRef.current.transact(() => {
        yObjects.set(drag.objId!, {
          ...current,
          x: snap(drag.origX + (e.clientX - drag.startX) / zoom),
          y: snap(drag.origY + (e.clientY - drag.startY) / zoom),
        });
      });
    } else if (drag.mode === "resize" && drag.objId && drag.handle && docRef.current && canEdit) {
      const yObjects = docRef.current.getMap<BoardObject>("objects");
      const current = yObjects.get(drag.objId);
      if (!current || current.locked) return;
      const dx = (e.clientX - drag.startX) / zoom;
      const dy = (e.clientY - drag.startY) / zoom;
      let { x, y, w, h } = {
        x: drag.origX,
        y: drag.origY,
        w: drag.origW ?? current.w,
        h: drag.origH ?? current.h,
      };
      if (drag.handle.includes("e")) w = Math.max(80, snap(w + dx));
      if (drag.handle.includes("s")) h = Math.max(48, snap(h + dy));
      if (drag.handle.includes("w")) {
        const nextW = Math.max(80, snap(w - dx));
        x = snap(x + (w - nextW));
        w = nextW;
      }
      if (drag.handle.includes("n")) {
        const nextH = Math.max(48, snap(h - dy));
        y = snap(y + (h - nextH));
        h = nextH;
      }
      docRef.current.transact(() => {
        yObjects.set(drag.objId!, { ...current, x, y, w, h });
      });
    }
  };

  const handleMouseUp = () => {
    dragRef.current = null;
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

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
        setCmdQuery("");
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT")) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (!canEdit) return;
        e.preventDefault();
        if (e.shiftKey) undoRef.current?.redo();
        else undoRef.current?.undo();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
        if (!canEdit || !selectedId) return;
        e.preventDefault();
        duplicateSelected();
        return;
      }

      if ((e.key === "Delete" || e.key === "Backspace") && selectedId && canEdit) {
        e.preventDefault();
        deleteSelected();
        return;
      }

      if (e.key === "0") {
        zoomToFit();
        return;
      }

      if (e.key === "Escape") {
        setCmdOpen(false);
        setTemplatesOpen(false);
        setHistoryOpen(false);
        setExportOpen(false);
        setNotifOpen(false);
        setArrowStartId(null);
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
        a: "arrow",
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
  }, [canEdit, canComment, selectedId, objects]);

  const tools: { id: Tool; icon: React.ReactNode; label: string; enabled: boolean }[] = [
    { id: "select", icon: <MousePointer2 size={18} />, label: "Select (V)", enabled: true },
    { id: "sticky", icon: <StickyNote size={18} />, label: "Sticky (S)", enabled: canEdit },
    { id: "rect", icon: <Square size={18} />, label: "Rect (R)", enabled: canEdit },
    { id: "ellipse", icon: <Circle size={18} />, label: "Ellipse (O)", enabled: canEdit },
    { id: "arrow", icon: <MoveRight size={18} />, label: "Connect Arrow (A)", enabled: canEdit },
    { id: "text", icon: <Type size={18} />, label: "Text (T)", enabled: canEdit },
    { id: "frame", icon: <Frame size={18} />, label: "Frame (F)", enabled: canEdit },
    { id: "comment", icon: <MessageSquare size={18} />, label: "Comment (C)", enabled: canComment },
  ];

  const nodesById = useMemo(() => {
    const map = new Map<string, BoardObject>();
    objects.forEach((o) => map.set(o.id, o));
    return map;
  }, [objects]);

  const sortedNodes = useMemo(() => {
    return objects
      .filter((o) => o.type !== "connector")
      .sort((a, b) => {
        if (a.type === "frame" && b.type !== "frame") return -1;
        if (a.type !== "frame" && b.type === "frame") return 1;
        return (a.zIndex || 0) - (b.zIndex || 0);
      });
  }, [objects]);

  const connectors = useMemo(() => objects.filter((o) => o.type === "connector"), [objects]);
  const activePeers = Object.values(remoteCursors);

  const commands = useMemo(() => {
    const list = [
      { id: "history", label: "Open Version History (Auto-saved)", action: () => { setHistoryOpen(true); fetchVersions(); } },
      { id: "clear", label: "Clear / Reset Entire Board", action: clearBoard, disabled: !canEdit },
      { id: "layout", label: "Auto-Layout: Clean Up Overlapping Nodes", action: autoLayoutBoard, disabled: !canEdit },
      { id: "tpl", label: "Open Starter Templates...", action: () => setTemplatesOpen(true), disabled: !canEdit },
      { id: "theme", label: darkMode ? "Switch to Light Mode" : "Switch to Dark Mode", action: () => setDarkMode((v) => !v) },
      { id: "fit", label: "Zoom to Fit All Objects (0)", action: zoomToFit },
      { id: "grid", label: snapToGrid ? "Disable Snap-to-Grid" : "Enable Snap-to-Grid", action: () => setSnapToGrid((v) => !v) },
      { id: "export-png", label: "Export Board as PNG", action: exportBoardPng },
      { id: "export-svg", label: "Export Board as SVG", action: exportBoardSvg },
      { id: "export-pdf", label: "Export Board as PDF", action: exportBoardPdf },
      { id: "export-json", label: "Export Board as JSON", action: exportBoardJson },
      { id: "ai-cluster", label: "AI: Cluster Sticky Notes", action: () => runAiTask("cluster"), disabled: !canEdit },
      { id: "ai-diagram", label: "AI: Generate Architecture Diagram", action: () => runAiTask("diagram"), disabled: !canEdit },
      { id: "ai-summary", label: "AI: Summarize Board & Actions", action: () => runAiTask("summary"), disabled: !canEdit },
    ].filter((c) => !c.disabled);
    if (!cmdQuery.trim()) return list;
    const q = cmdQuery.toLowerCase();
    return list.filter((c) => c.label.toLowerCase().includes(q));
  }, [darkMode, snapToGrid, canEdit, cmdQuery, objects]);

  const minimap = useMemo(() => {
    const W = 164;
    const H = 104;
    const boxes = objects.filter((o) => o.type !== "connector");
    const allX = boxes.length ? boxes.flatMap((o) => [o.x, o.x + o.w]) : [0, 1200];
    const allY = boxes.length ? boxes.flatMap((o) => [o.y, o.y + o.h]) : [0, 800];
    const minX = Math.min(...allX, -pan.x / zoom) - 100;
    const minY = Math.min(...allY, -pan.y / zoom) - 100;
    const maxX = Math.max(...allX, (-pan.x + window.innerWidth) / zoom) + 100;
    const maxY = Math.max(...allY, (-pan.y + window.innerHeight) / zoom) + 100;
    const scale = Math.min(W / Math.max(1, maxX - minX), H / Math.max(1, maxY - minY));
    return { W, H, minX, minY, scale };
  }, [objects, pan, zoom]);

  const panelClass = darkMode
    ? "bg-slate-900/92 border-slate-700/80 text-slate-100"
    : "bg-white/92 border-slate-200/90 text-slate-800";

  const resizeHandles: { h: ResizeHandle; cls: string }[] = [
    { h: "nw", cls: "-top-1.5 -left-1.5 cursor-nwse-resize" },
    { h: "n", cls: "-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize" },
    { h: "ne", cls: "-top-1.5 -right-1.5 cursor-nesw-resize" },
    { h: "e", cls: "top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize" },
    { h: "se", cls: "-bottom-1.5 -right-1.5 cursor-nwse-resize" },
    { h: "s", cls: "-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize" },
    { h: "sw", cls: "-bottom-1.5 -left-1.5 cursor-nesw-resize" },
    { h: "w", cls: "top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize" },
  ];

  return (
    <div
      className={`relative w-screen h-screen overflow-hidden select-none transition-colors duration-200 ${
        darkMode ? "bg-slate-950 text-slate-100" : "bg-[#F8FAFC] text-slate-800"
      }`}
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
        backgroundImage: darkMode
          ? "radial-gradient(rgba(148,163,184,0.22) 1px, transparent 1px)"
          : "radial-gradient(#cbd5e1 1px, transparent 1px)",
        backgroundSize: `${24 * zoom}px ${24 * zoom}px`,
        backgroundPosition: `${pan.x}px ${pan.y}px`,
        cursor: tool === "select" ? "grab" : "crosshair",
      }}
    >
      {/* Top-Left Brand + Editable Title + Presence + RBAC */}
      <div
        className={`fixed top-4 left-4 z-20 flex items-center gap-2.5 backdrop-blur-md px-3.5 py-2 rounded-2xl shadow-lg border ${panelClass}`}
      >
        <div className="flex items-center gap-1.5 font-bold tracking-tight text-sm pr-1 border-r border-slate-500/20">
          <span className="w-2.5 h-2.5 rounded-full bg-indigo-500 inline-block" />
          Mirro
        </div>

        <input
          value={boardTitle}
          onChange={(e) => setBoardTitle(e.target.value)}
          className="bg-transparent outline-none text-xs font-semibold w-36 truncate hover:bg-slate-500/10 focus:bg-slate-500/10 px-1.5 py-0.5 rounded"
          title="Rename board"
        />

        <span
          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
            status === "live"
              ? darkMode
                ? "bg-emerald-500/20 text-emerald-300"
                : "bg-emerald-100 text-emerald-700"
              : "bg-amber-500/20 text-amber-500"
          }`}
        >
          {status === "live" ? "● Live" : "● Offline"}
        </span>

        <div className="flex items-center -space-x-1.5">
          <div
            title={`${meRef.current.name} (you - ${role})`}
            className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white ring-2 ring-white/80"
            style={{ backgroundColor: meRef.current.color }}
          >
            {meRef.current.name.slice(0, 1)}
          </div>
          {activePeers.map((p) => (
            <div
              key={p.userId}
              title={p.name}
              className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white ring-2 ring-white/80"
              style={{ backgroundColor: p.color }}
            >
              {p.name.slice(0, 1)}
            </div>
          ))}
        </div>

        {Object.keys(roleTokens).length > 0 && (
          <div className={`flex items-center gap-0.5 p-0.5 rounded-lg ${darkMode ? "bg-slate-800" : "bg-slate-100"}`}>
            {(["owner", "editor", "commenter", "viewer"] as Role[]).map((r) => (
              <button
                key={r}
                onClick={() => switchRole(r)}
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold capitalize transition ${
                  role === r
                    ? darkMode
                      ? "bg-slate-600 text-white shadow-sm"
                      : "bg-white text-slate-900 shadow-sm"
                    : "opacity-60 hover:opacity-100"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Arrow Connection Helper Banner */}
      {tool === "arrow" && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-30 bg-indigo-600 text-white px-4 py-1.5 rounded-full shadow-lg text-xs font-medium">
          {arrowStartId
            ? "Click the destination node to draw a smart arrow (Esc to cancel)"
            : "Click the starting node to connect with a smart SVG arrow"}
        </div>
      )}

      {/* Rich Floating Contextual Property Inspector */}
      {selectedObj && selectedObj.type !== "connector" && canEdit && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 backdrop-blur-md px-3 py-1.5 rounded-2xl shadow-xl border ${panelClass}`}
        >
          <div className="flex items-center gap-1">
            {SWATCHES.map((hex) => (
              <button
                key={hex}
                onClick={() => patchObject(selectedObj.id, { color: hex })}
                style={{ backgroundColor: hex }}
                className={`w-4 h-4 rounded-full border border-slate-400/50 transition hover:scale-110 ${
                  selectedObj.color === hex ? "ring-2 ring-indigo-500 ring-offset-1" : ""
                }`}
                title="Change fill color"
              />
            ))}
          </div>
          <div className="h-4 w-px bg-slate-500/20 mx-0.5" />
          {(["sm", "md", "lg"] as const).map((sz) => (
            <button
              key={sz}
              onClick={() => patchObject(selectedObj.id, { fontSize: sz })}
              className={`px-1.5 py-0.5 rounded text-[11px] font-semibold uppercase ${
                (selectedObj.fontSize || "md") === sz ? "bg-indigo-600 text-white" : "hover:bg-indigo-500/15"
              }`}
              title={`Font size ${sz.toUpperCase()}`}
            >
              {sz}
            </button>
          ))}
          <button
            onClick={() => patchObject(selectedObj.id, { bold: !selectedObj.bold })}
            className={`p-1 rounded-lg ${selectedObj.bold ? "bg-indigo-600 text-white" : "hover:bg-indigo-500/15"}`}
            title="Toggle Bold"
          >
            <Bold size={13} />
          </button>
          <button
            onClick={() =>
              patchObject(selectedObj.id, { align: selectedObj.align === "left" ? "center" : "left" })
            }
            className="p-1 rounded-lg hover:bg-indigo-500/15"
            title="Toggle Text Alignment"
          >
            {selectedObj.align === "left" ? <AlignLeft size={13} /> : <AlignCenter size={13} />}
          </button>
          <div className="h-4 w-px bg-slate-500/20 mx-0.5" />
          <button onClick={() => shiftLayer(1)} className="p-1 rounded-lg hover:bg-indigo-500/15" title="Bring Forward">
            <ArrowUp size={13} />
          </button>
          <button onClick={() => shiftLayer(-1)} className="p-1 rounded-lg hover:bg-indigo-500/15" title="Send Back">
            <ArrowDown size={13} />
          </button>
          <button onClick={duplicateSelected} className="p-1 rounded-lg hover:bg-indigo-500/15" title="Duplicate (Ctrl+D)">
            <Copy size={13} />
          </button>
          <button
            onClick={() => patchObject(selectedObj.id, { locked: !selectedObj.locked })}
            className={`p-1 rounded-lg ${selectedObj.locked ? "bg-amber-500/20 text-amber-500" : "hover:bg-indigo-500/15"}`}
            title={selectedObj.locked ? "Unlock" : "Lock"}
          >
            {selectedObj.locked ? <Lock size={13} /> : <Unlock size={13} />}
          </button>
          <button
            onClick={deleteSelected}
            disabled={selectedObj.locked}
            className="p-1 rounded-lg text-red-500 hover:bg-red-500/15 disabled:opacity-30"
            title="Delete (Del)"
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}

      {/* Top-Right Studio Actions (Cleaned up: Drafts merged into Auto-History) */}
      <div className="fixed top-4 right-4 z-30 flex items-center gap-1.5">
        {canEdit && (
          <>
            <button
              onClick={() => setTemplatesOpen(true)}
              className={`flex items-center gap-1 backdrop-blur-md px-2.5 py-2 rounded-xl shadow border text-xs font-medium transition hover:border-indigo-400 ${panelClass}`}
              title="Starter Templates"
            >
              <LayoutTemplate size={14} />
              Templates
            </button>
            <button
              onClick={clearBoard}
              className="flex items-center gap-1 px-2.5 py-2 rounded-xl shadow border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 text-xs font-semibold transition"
              title="Clear board (auto-saves a snapshot first)"
            >
              Clear
            </button>
          </>
        )}

        <button
          onClick={() => {
            setHistoryOpen(true);
            fetchVersions();
          }}
          className={`flex items-center gap-1 backdrop-blur-md px-2.5 py-2 rounded-xl shadow border text-xs font-medium transition hover:border-indigo-400 ${panelClass}`}
          title="Automatic Server Version History & Named Pins"
        >
          <History size={14} />
          History
        </button>

        {/* Notifications & @Mentions Bell */}
        <div className="relative">
          <button
            onClick={() => {
              setNotifOpen((v) => !v);
              setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
            }}
            className={`relative p-2 rounded-xl shadow border backdrop-blur-md transition hover:border-indigo-400 ${panelClass}`}
            title="Mentions & Notifications"
          >
            <Bell size={15} />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center">
                {unreadCount}
              </span>
            )}
          </button>

          {notifOpen && (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className={`absolute right-0 mt-2 w-72 rounded-2xl shadow-2xl border p-3 flex flex-col gap-2 z-50 ${panelClass}`}
            >
              <div className="flex items-center justify-between border-b border-slate-500/20 pb-1.5">
                <span className="text-xs font-bold">Notifications & @Mentions</span>
                <button onClick={() => setNotifOpen(false)} className="opacity-50 hover:opacity-100">
                  <X size={14} />
                </button>
              </div>
              {notifications.length === 0 ? (
                <p className="text-[11px] opacity-60 py-4 text-center">
                  No mentions yet. Type <strong>@owner</strong> or <strong>@name</strong> inside any comment pin.
                </p>
              ) : (
                <div className="max-h-60 overflow-y-auto flex flex-col gap-1.5">
                  {notifications.map((n) => (
                    <button
                      key={n.id}
                      onClick={() => {
                        setOpenCommentId(n.commentId);
                        setNotifOpen(false);
                      }}
                      className={`text-left p-2 rounded-xl border text-[11px] hover:border-indigo-500 transition ${
                        darkMode ? "bg-slate-800/80 border-slate-700" : "bg-slate-50 border-slate-200"
                      }`}
                    >
                      <div className="flex justify-between font-semibold mb-0.5">
                        <span>{n.author}</span>
                        <span className="opacity-50">{n.time}</span>
                      </div>
                      <div className="opacity-80 line-clamp-2">{n.text}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <button
          onClick={() => {
            setCmdOpen(true);
            setCmdQuery("");
          }}
          className={`flex items-center gap-1 backdrop-blur-md px-2.5 py-2 rounded-xl shadow border text-xs font-medium transition hover:border-indigo-400 ${panelClass}`}
          title="Command Palette (Ctrl+K)"
        >
          <Command size={13} />K
        </button>
        <button
          onClick={() => setDarkMode((v) => !v)}
          className={`p-2 rounded-xl shadow border backdrop-blur-md transition hover:border-indigo-400 ${panelClass}`}
          title="Toggle Dark Mode"
        >
          {darkMode ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button
          onClick={() => setAiOpen((v) => !v)}
          disabled={!canEdit}
          className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 rounded-xl shadow-lg font-semibold text-xs transition disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Sparkles size={15} />
          AI Studio
        </button>
      </div>

      {/* Templates Modal */}
      {templatesOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4"
          onMouseDown={() => setTemplatesOpen(false)}
        >
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className={`w-full max-w-lg rounded-2xl shadow-2xl border p-5 flex flex-col gap-4 ${panelClass}`}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Choose a Starter Template</h2>
              <button onClick={() => setTemplatesOpen(false)} className="opacity-50 hover:opacity-100">
                <X size={18} />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {[
                { id: "architecture" as const, title: "Microservices", desc: "Client, Gateway, Queue & DB with smart arrows" },
                { id: "retro" as const, title: "Sprint Retro", desc: "3 labeled frames for Went Well / Improve / Actions" },
                { id: "roadmap" as const, title: "Product Roadmap", desc: "Now / Next / Later timeline layout" },
              ].map((tpl) => (
                <button
                  key={tpl.id}
                  onClick={() => applyTemplate(tpl.id)}
                  className={`text-left p-3 rounded-xl border transition hover:border-indigo-500 hover:shadow-md ${
                    darkMode ? "bg-slate-800/80 border-slate-700" : "bg-slate-50 border-slate-200"
                  }`}
                >
                  <div className="font-semibold text-xs mb-1">{tpl.title}</div>
                  <div className="text-[11px] opacity-65 leading-snug">{tpl.desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Smart Automatic Version History Modal (M4) */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4"
          onMouseDown={() => setHistoryOpen(false)}
        >
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl shadow-2xl border p-5 flex flex-col gap-3 ${panelClass}`}
          >
            <div className="flex items-center justify-between border-b border-slate-500/20 pb-2">
              <div className="flex items-center gap-2 font-bold text-base">
                <History size={16} className="text-indigo-500" />
                Version History
              </div>
              <button onClick={() => setHistoryOpen(false)} className="opacity-50 hover:opacity-100">
                <X size={18} />
              </button>
            </div>
            {canEdit && (
              <div className="flex flex-col gap-2">
                <div className="flex gap-1.5">
                  <input
                    value={versionName}
                    onChange={(e) => setVersionName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && createCheckpoint()}
                    placeholder="Name this version (e.g. Before Demo)"
                    className={`flex-1 px-2.5 py-1.5 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${
                      darkMode ? "bg-slate-800 border-slate-600" : "bg-white border-slate-300"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => createCheckpoint()}
                    className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition"
                  >
                    + Pin
                  </button>
                </div>
                <div className="flex items-center justify-between text-[11px] opacity-65">
                  <span>Auto-saves every 20 edits, 2 min, or before AI/Clear</span>
                  <button
                    type="button"
                    onClick={clearAllHistory}
                    disabled={versions.length === 0}
                    className="text-red-500 hover:underline font-semibold disabled:opacity-35"
                  >
                    Clear All
                  </button>
                </div>
              </div>
            )}
            {versions.length === 0 ? (
              <p className="text-xs opacity-60 py-6 text-center">
                No snapshots yet. Changes auto-save automatically, or pin a named version above.
              </p>
            ) : (
              <div className="max-h-72 overflow-y-auto flex flex-col gap-2">
                {versions.map((v) => (
                  <div
                    key={v.id}
                    className={`flex items-center justify-between p-3 rounded-xl border ${
                      darkMode ? "bg-slate-800/80 border-slate-700" : "bg-slate-50 border-slate-200"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{v.label}</div>
                      <div className="text-[10px] opacity-60">
                        {new Date(v.createdAt).toLocaleString()} · {v.objectCount} objs
                      </div>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-1.5 ml-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            restoreVersion(v.id);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-medium"
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteVersion(v.id);
                          }}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/15 transition"
                          title="Delete this snapshot"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Command Palette Modal (Ctrl+K) */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-start justify-center pt-28"
          onMouseDown={() => setCmdOpen(false)}
        >
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl shadow-2xl border overflow-hidden ${panelClass}`}
          >
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-500/20">
              <Command size={16} className="opacity-60" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Type a command or AI action..."
                className="w-full bg-transparent outline-none text-sm"
              />
              <button onClick={() => setCmdOpen(false)} className="opacity-50 hover:opacity-100">
                <X size={16} />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-1.5">
              {commands.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    c.action();
                    setCmdOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-indigo-600 hover:text-white transition"
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Upgraded AI Facilitator Studio Drawer */}
      {aiOpen && canEdit && (
        <div
          className={`fixed top-16 right-4 bottom-16 z-30 w-80 backdrop-blur-md rounded-2xl shadow-2xl border p-4 flex flex-col gap-3 ${panelClass}`}
        >
          <div className="flex items-center justify-between border-b border-slate-500/20 pb-2">
            <div className="flex items-center gap-2 font-bold text-sm">
              <Sparkles size={16} className="text-indigo-500" />
              AI Facilitator Studio
            </div>
            <button onClick={() => setAiOpen(false)} className="opacity-50 hover:opacity-100">
              <X size={16} />
            </button>
          </div>

          <button
            onClick={autoLayoutBoard}
            className="flex items-center justify-center gap-2 w-full px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow transition"
          >
            <Wand2 size={14} />
            Auto-Layout & Clean Up Board
          </button>

          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-semibold opacity-70">Describe a diagram or workflow</label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && runAiTask("diagram")}
                placeholder="Client -> Gateway -> DB"
                className={`flex-1 px-2.5 py-2 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${
                  darkMode ? "bg-slate-800 border-slate-600" : "bg-white border-slate-300"
                }`}
              />
              <button
                onClick={() => runAiTask("diagram")}
                className="p-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white transition"
                title="Generate diagram"
              >
                <Send size={14} />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { label: "SaaS Backend", prompt: "Browser -> CDN -> API Gateway -> Redis -> Postgres" },
              { label: "ML Pipeline", prompt: "Data Ingest -> Feature Store -> Train -> Eval -> Deploy" },
              { label: "Auth Flow", prompt: "User -> Login -> JWT Issuer -> RBAC Middleware -> API" },
            ].map((chip) => (
              <button
                key={chip.label}
                onClick={() => {
                  setAiPrompt(chip.prompt);
                  runAiTask("diagram", chip.prompt);
                }}
                className={`px-2 py-1 rounded-full text-[10px] font-medium border transition hover:border-indigo-500 ${
                  darkMode ? "bg-slate-800 border-slate-700" : "bg-slate-100 border-slate-200"
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-500/20">
            <button
              onClick={() => runAiTask("cluster")}
              className={`flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs font-medium transition ${
                darkMode ? "bg-slate-800 hover:bg-slate-700" : "bg-slate-100 hover:bg-slate-200"
              }`}
            >
              <Layers size={14} className="text-indigo-500" />
              Cluster Notes
            </button>
            <button
              onClick={() => runAiTask("summary")}
              className={`flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs font-medium transition ${
                darkMode ? "bg-slate-800 hover:bg-slate-700" : "bg-slate-100 hover:bg-slate-200"
              }`}
            >
              <FileText size={14} className="text-indigo-500" />
              Summarize
            </button>
          </div>

          {aiJob && (
            <div className="bg-slate-500/10 border border-slate-500/20 rounded-xl p-2.5 flex flex-col gap-1.5">
              <div className="flex justify-between text-[11px] font-semibold">
                <span>{aiJob.message}</span>
                <span>{aiJob.progress}%</span>
              </div>
              <div className="w-full h-1.5 bg-slate-500/20 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    aiJob.status === "error" ? "bg-red-500" : "bg-indigo-500"
                  }`}
                  style={{ width: `${aiJob.progress}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto border-t border-slate-500/20 pt-2 flex flex-col gap-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider opacity-50">Execution Log</div>
            {aiLogs.map((log) => (
              <div
                key={log.id}
                className={`text-[11px] p-2 rounded-lg border ${
                  log.kind === "done"
                    ? "border-emerald-500/30 bg-emerald-500/10"
                    : log.kind === "error"
                    ? "border-red-500/30 bg-red-500/10"
                    : "border-slate-500/20 bg-slate-500/5"
                }`}
              >
                <span className="opacity-50 font-mono mr-1.5">{log.time}</span>
                <span>{log.text}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Left Toolbar */}
      <div
        className={`fixed left-4 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-1 backdrop-blur-md p-1.5 rounded-2xl shadow-xl border ${panelClass}`}
      >
        {tools.map((t) => (
          <button
            key={t.id}
            title={t.enabled ? t.label : `${t.label} (disabled for ${role})`}
            disabled={!t.enabled}
            onClick={() => {
              setTool(t.id);
              setArrowStartId(null);
            }}
            className={`p-2.5 rounded-xl transition disabled:opacity-25 disabled:cursor-not-allowed ${
              tool === t.id ? "bg-indigo-600 text-white shadow" : "hover:bg-indigo-500/15"
            }`}
          >
            {t.icon}
          </button>
        ))}
        <div className="h-px bg-slate-500/20 my-1" />
        <button
          title="Undo (Ctrl+Z)"
          disabled={!canEdit}
          onClick={() => undoRef.current?.undo()}
          className="p-2.5 rounded-xl hover:bg-indigo-500/15 disabled:opacity-25"
        >
          <Undo2 size={18} />
        </button>
        <button
          title="Redo (Ctrl+Shift+Z)"
          disabled={!canEdit}
          onClick={() => undoRef.current?.redo()}
          className="p-2.5 rounded-xl hover:bg-indigo-500/15 disabled:opacity-25"
        >
          <Redo2 size={18} />
        </button>
      </div>

      {/* Bottom-Left Interactive Minimap */}
      <div
        onMouseDown={(e) => {
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const worldX = (e.clientX - rect.left) / minimap.scale + minimap.minX;
          const worldY = (e.clientY - rect.top) / minimap.scale + minimap.minY;
          setPan({
            x: Math.round(window.innerWidth / 2 - worldX * zoom),
            y: Math.round(window.innerHeight / 2 - worldY * zoom),
          });
        }}
        className={`fixed bottom-4 left-4 z-20 rounded-xl border shadow-lg backdrop-blur-md overflow-hidden cursor-pointer ${panelClass}`}
        style={{ width: minimap.W, height: minimap.H }}
        title="Click minimap to jump"
      >
        {sortedNodes.map((o) => (
          <div
            key={o.id}
            style={{
              left: (o.x - minimap.minX) * minimap.scale,
              top: (o.y - minimap.minY) * minimap.scale,
              width: Math.max(3, o.w * minimap.scale),
              height: Math.max(2, o.h * minimap.scale),
              backgroundColor: o.color || COLORS[o.type],
            }}
            className="absolute rounded-[2px] opacity-90"
          />
        ))}
        <div
          style={{
            left: (-pan.x / zoom - minimap.minX) * minimap.scale,
            top: (-pan.y / zoom - minimap.minY) * minimap.scale,
            width: (window.innerWidth / zoom) * minimap.scale,
            height: (window.innerHeight / zoom) * minimap.scale,
          }}
          className="absolute border-2 border-indigo-500 bg-indigo-500/10 rounded-[2px] pointer-events-none"
        />
      </div>

      {/* Bottom-Right Controls */}
      <div
        className={`fixed bottom-4 right-4 z-20 flex items-center gap-1.5 backdrop-blur-md px-2.5 py-1.5 rounded-2xl shadow-lg border text-xs font-medium ${panelClass}`}
      >
        <button onClick={() => setZoom((z) => Math.max(0.25, z - 0.1))} className="p-1 rounded-lg hover:bg-indigo-500/15">
          <ZoomOut size={15} />
        </button>
        <span className="w-10 text-center">{Math.round(zoom * 100)}%</span>
        <button onClick={() => setZoom((z) => Math.min(3, z + 0.1))} className="p-1 rounded-lg hover:bg-indigo-500/15">
          <ZoomIn size={15} />
        </button>
        <button onClick={zoomToFit} className="p-1 rounded-lg hover:bg-indigo-500/15" title="Zoom to fit (0)">
          <Maximize2 size={14} />
        </button>
        <div className="h-4 w-px bg-slate-500/20 mx-0.5" />
        <button
          onClick={() => setSnapToGrid((v) => !v)}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg transition ${
            snapToGrid ? "bg-indigo-500/20 text-indigo-500" : "opacity-60 hover:opacity-100"
          }`}
        >
          <Grid size={13} />
          {snapToGrid ? "Snap" : "Free"}
        </button>

        <div className="relative">
          <button
            onClick={() => setExportOpen((v) => !v)}
            className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-indigo-500/15"
          >
            <Download size={13} />
            Export
          </button>
          {exportOpen && (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className={`absolute right-0 bottom-10 w-40 rounded-xl shadow-2xl border p-1.5 flex flex-col gap-0.5 z-50 ${panelClass}`}
            >
              <button
                onClick={exportBoardPng}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-indigo-600 hover:text-white transition"
              >
                Export as PNG
              </button>
              <button
                onClick={exportBoardSvg}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-indigo-600 hover:text-white transition"
              >
                Export as SVG
              </button>
              <button
                onClick={exportBoardPdf}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-indigo-600 hover:text-white transition"
              >
                Export as PDF
              </button>
              <div className="h-px bg-slate-500/20 my-0.5" />
              <button
                onClick={() => {
                  exportBoardJson();
                  setExportOpen(false);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-indigo-600 hover:text-white transition"
              >
                Export as JSON
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Infinite Canvas World Layer */}
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        {/* Dynamic SVG Curved Connectors with Arrowheads */}
        <svg className="absolute top-0 left-0 overflow-visible pointer-events-none" width={1} height={1}>
          <defs>
            <marker id="mirro-arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto">
              <path d="M0,0 L0,6 L9,3 z" fill={darkMode ? "#94a3b8" : "#475569"} />
            </marker>
          </defs>
          {connectors.map((c) => {
            if (c.fromId && c.toId) {
              const a = nodesById.get(c.fromId);
              const b = nodesById.get(c.toId);
              if (!a || !b) return null;
              const start = getEdgeAnchor(a, b.x + b.w / 2, b.y + b.h / 2);
              const end = getEdgeAnchor(b, a.x + a.w / 2, a.y + a.h / 2);
              const mx = (start.x + end.x) / 2;
              const d = `M ${start.x} ${start.y} C ${mx} ${start.y}, ${mx} ${end.y}, ${end.x} ${end.y}`;
              return (
                <path
                  key={c.id}
                  d={d}
                  fill="none"
                  stroke={darkMode ? "#94a3b8" : "#475569"}
                  strokeWidth={2.5}
                  markerEnd="url(#mirro-arrow)"
                />
              );
            }
            return (
              <line
                key={c.id}
                x1={c.x}
                y1={c.y + (c.h || 4) / 2}
                x2={c.x + Math.max(12, c.w)}
                y2={c.y + (c.h || 4) / 2}
                stroke={darkMode ? "#94a3b8" : c.color || "#475569"}
                strokeWidth={2.5}
                markerEnd="url(#mirro-arrow)"
              />
            );
          })}
        </svg>

        {/* Nodes & Frames */}
        {sortedNodes.map((obj) => {
          const isSelected = selectedId === obj.id;
          const isArrowStart = arrowStartId === obj.id;
          const textSizeCls =
            obj.fontSize === "lg" ? "text-lg" : obj.fontSize === "sm" ? "text-xs" : "text-sm";
          return (
            <div
              key={obj.id}
              onMouseDown={(e) => {
                e.stopPropagation();
                if (tool === "arrow" && canEdit) {
                  if (!arrowStartId) {
                    setArrowStartId(obj.id);
                  } else if (arrowStartId !== obj.id && docRef.current) {
                    const id = crypto.randomUUID();
                    docRef.current.transact(() => {
                      docRef.current?.getMap<BoardObject>("objects").set(id, {
                        id,
                        type: "connector",
                        x: 0,
                        y: 0,
                        w: 10,
                        h: 10,
                        text: "",
                        fromId: arrowStartId,
                        toId: obj.id,
                        zIndex: 1,
                      });
                    });
                    setArrowStartId(null);
                    setTool("select");
                  }
                  return;
                }
                if (!canEdit) return;
                setSelectedId(obj.id);
                if (obj.locked) return;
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
                borderRadius: obj.type === "ellipse" ? "9999px" : "12px",
              }}
              className={`absolute p-3 flex shadow-md transition-shadow ${
                tool === "arrow" ? "cursor-crosshair" : canEdit && !obj.locked ? "cursor-move" : "cursor-default"
              } ${
                obj.type === "frame"
                  ? "items-start justify-start border-2 border-dashed border-slate-400"
                  : "items-center justify-center border border-slate-300/80"
              } ${isSelected || isArrowStart ? "ring-2 ring-indigo-500 shadow-xl" : ""}`}
            >
              {obj.locked && <Lock size={12} className="absolute top-1.5 right-1.5 text-slate-600 opacity-70" />}
              <textarea
                value={obj.text}
                readOnly={!canEdit || obj.locked}
                onChange={(e) => patchObject(obj.id, { text: e.target.value })}
                onMouseDown={(e) => e.stopPropagation()}
                className={`w-full h-full bg-transparent resize-none outline-none text-slate-800 ${
                  obj.type === "frame"
                    ? "text-xs font-bold uppercase tracking-wider text-slate-600"
                    : `${textSizeCls} ${obj.bold ? "font-bold" : "font-medium"} ${
                        obj.align === "left" ? "text-left" : "text-center"
                      }`
                }`}
              />

              {/* 8-Way Resize Handles */}
              {isSelected && canEdit && !obj.locked &&
                resizeHandles.map((rh) => (
                  <div
                    key={rh.h}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      dragRef.current = {
                        mode: "resize",
                        handle: rh.h,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: obj.x,
                        origY: obj.y,
                        origW: obj.w,
                        origH: obj.h,
                        objId: obj.id,
                      };
                    }}
                    className={`absolute w-2.5 h-2.5 bg-white border-2 border-indigo-600 rounded-[2px] shadow ${rh.cls}`}
                  />
                ))}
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
              <div className={`mt-1 w-60 rounded-xl shadow-xl border p-2.5 flex flex-col gap-2 ${panelClass}`}>
                <div className="flex items-center justify-between text-[11px] font-semibold opacity-70">
                  <span>{pin.author}</span>
                  {canComment && (
                    <button
                      onClick={() => resolveComment(pin.id)}
                      className="flex items-center gap-1 text-emerald-500 hover:underline"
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
                  placeholder={canComment ? "Write a comment (try @owner)..." : "Read-only"}
                  rows={3}
                  className={`w-full text-xs border rounded-lg p-1.5 outline-none focus:ring-2 focus:ring-indigo-500 resize-none ${
                    darkMode ? "bg-slate-800 border-slate-600" : "bg-slate-50 border-slate-200"
                  }`}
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
            <MousePointer2 size={18} fill={c.color} color="#FFFFFF" className="-ml-0.5 -mt-0.5 drop-shadow" />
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