import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import {
  MousePointer2,
  MessageSquare,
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
  Wand2,
  Send,
  History,
  Bell,
  Play,
  RotateCw,
  EyeOff,
  Clipboard,
  Plus,
  Share2,
  LayoutGrid,
  SquarePen,
  Undo2,
} from "lucide-react";
import StudioRibbon, { type AlignMode } from "./components/StudioRibbon";
import StudioSidebar from "./components/StudioSidebar";
import AuthScreen, { type AuthUser } from "./components/AuthScreen";
import Dashboard, { type BoardSummary } from "./components/Dashboard";
import ShareModal from "./components/ShareModal";
import { API_BASE, getWsUrl } from "./config";
import {
  type AiJobStatus,
  type AiLogEntry,
  type AlignGuide,
  type BoardObject,
  COLORS,
  CURSOR_PALETTE,
  type CommentPin,
  type MentionNotification,
  type Point2D,
  type RemoteCursor,
  type ResizeHandle,
  type Role,
  type Side,
  type SidebarTab,
  type Tool,
  type VersionMeta,
  buildBoardSvg,
  buildTemplateItems,
  computeAlignGuides,
  distanceToSegment,
  getEdgeAnchor,
  getRoleFromToken,
  getSideAnchor,
  pointsToSvgPath,
  resolveFontFamilyCss,
  resolveFontSize,
  resolveRadius,
  resolveStrokeStyle,
  resolveStrokeWidth,
  resolveTextColor,
} from "./types";

interface ContextMenuState {
  x: number;
  y: number;
  targetId: string | null;
}

interface DragState {
  mode: "pan" | "move" | "resize" | "marquee" | "rotate" | "arrow" | "erase";
  startX: number;
  startY: number;
  origPanX?: number;
  origPanY?: number;
  moveSnapshot?: Record<string, { x: number; y: number; w: number; h: number }>;
  marqueeStart?: { x: number; y: number };
  resizeTarget?: {
    id: string;
    handle: ResizeHandle;
    origW: number;
    origH: number;
    origCX: number;
    origCY: number;
    origRot: number;
  };
  rotateTarget?: { id: string; cx: number; cy: number };
  arrowFromId?: string;
}

type AiTask = "cluster" | "diagram" | "summary" | "critique";
type AiMode = "architecture" | "sequence" | "retro" | "risk" | "actions";
type AiScope = "board" | "selected";
type LayoutPreset = "auto" | "horizontal" | "swimlanes" | "radial";
type ConnectorRouting = "curved" | "orthogonal";

interface AiSummaryCard {
  title: string;
  highlights: string[];
  actions: string[];
  createdAt: string;
}

interface AiUndoSnapshot {
  id: string;
  task: Exclude<AiTask, "critique">;
  mode: AiMode;
  prompt: string;
  createdAt: string;
  previousObjects: Record<string, BoardObject>;
  addedCount: number;
  removedCount: number;
}

const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const HIGHLIGHTER_COLOR = "#FACC15";
const HIGHLIGHTER_WIDTH = 18;
const HIGHLIGHTER_OPACITY = 0.35;
const PEN_WIDTH = 3;

const splitStrokePoints = (points: Point2D[], center: Point2D, radius: number): Point2D[][] => {
  if (points.length === 0) return [];
  if (points.length === 1) {
    return Math.hypot(points[0].x - center.x, points[0].y - center.y) <= radius ? [] : [points];
  }

  const segments: Point2D[][] = [];
  let current: Point2D[] = [];

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const prev = i > 0 ? points[i - 1] : pt;
    const hit =
      i === 0
        ? Math.hypot(pt.x - center.x, pt.y - center.y) <= radius
        : distanceToSegment(center, prev, pt) <= radius;

    if (hit) {
      if (current.length >= 2) segments.push(current);
      current = [];
    } else {
      current.push(pt);
    }
  }

  if (current.length >= 2) segments.push(current);
  return segments;
};

const computeStrokeBounds = (points: Point2D[]) => {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return {
    x: minX,
    y: minY,
    w: Math.max(4, Math.max(...xs) - minX),
    h: Math.max(4, Math.max(...ys) - minY),
  };
};

export default function App() {
  const [boardId, setBoardId] = useState("");
  const [boardTitle, setBoardTitle] = useState("System Architecture Studio");
  const [token, setToken] = useState("");
  const [role, setRole] = useState<Role>("owner");
  const [roleTokens, setRoleTokens] = useState<Partial<Record<Role, string>>>({});
  const [userToken, setUserToken] = useState<string>(() => localStorage.getItem("mirro-user-token") || "");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [status, setStatus] = useState<"connecting" | "live" | "offline">("connecting");

  const [objects, setObjects] = useState<BoardObject[]>([]);
  const [comments, setComments] = useState<CommentPin[]>([]);
  const [openCommentId, setOpenCommentId] = useState<string | null>(null);
  const [draftComment, setDraftComment] = useState<{ x: number; y: number; text: string } | null>(null);
  const [commentDraftText, setCommentDraftText] = useState("");
  const [commentDirty, setCommentDirty] = useState(false);
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [remoteCursors, setRemoteCursors] = useState<Record<string, RemoteCursor>>({});

  // Canvas & Studio UI State
  const [tool, setTool] = useState<Tool>("select");
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("elements");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [arrowStartId, setArrowStartId] = useState<string | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [presentMode, setPresentMode] = useState(false);

  const [pan, setPan] = useState({ x: 300, y: 120 });
  const [zoom, setZoom] = useState(1);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [darkMode, setDarkMode] = useState(false);

  // Freehand stroke & connector label state
  const [penColor, setPenColor] = useState("#0F172A");
  const [highlighterColor, setHighlighterColor] = useState(HIGHLIGHTER_COLOR);
  const [draftStroke, setDraftStroke] = useState<{
    points: Point2D[];
    isHighlighter: boolean;
    color: string;
    width: number;
  } | null>(null);
  const [editingConnectorId, setEditingConnectorId] = useState<string | null>(null);
  const [connectorLabelDraft, setConnectorLabelDraft] = useState("");

  // Interactive feedback overlays
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [guides, setGuides] = useState<AlignGuide[]>([]);
  const [arrowPreview, setArrowPreview] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  // Modals & Drawers
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [versions, setVersions] = useState<VersionMeta[]>([]);
  const [versionName, setVersionName] = useState("");
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<MentionNotification[]>([]);

  // Upgraded AI Facilitator state
  const [aiOpen, setAiOpen] = useState(false);
  const [aiOptionsOpen, setAiOptionsOpen] = useState(false);
  const [aiLogOpen, setAiLogOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("Client -> API Gateway -> Redis -> PostgreSQL");
  const [aiMode, setAiMode] = useState<AiMode>("architecture");
  const [aiScope, setAiScope] = useState<AiScope>("board");
  const [layoutPreset, setLayoutPreset] = useState<LayoutPreset>("auto");
  const [connectorRouting, setConnectorRouting] = useState<ConnectorRouting>("curved");
  const [replacePreviousAiDiagram, setReplacePreviousAiDiagram] = useState(false);
  const [checkpointBeforeAi, setCheckpointBeforeAi] = useState(true);
  const [aiJob, setAiJob] = useState<AiJobStatus | null>(null);
  const [aiSummary, setAiSummary] = useState<AiSummaryCard | null>(null);
  const [lastAiRequest, setLastAiRequest] = useState<{ task: AiTask; prompt: string } | null>(null);
  const [aiUndoStack, setAiUndoStack] = useState<AiUndoSnapshot[]>([]);
  const [aiLogs, setAiLogs] = useState<AiLogEntry[]>([
    { id: "init", time: "Ready", text: "AI Facilitator connected to Yjs CRDT transaction queue.", kind: "info" },
  ]);

  const meRef = useRef({
    userId: crypto.randomUUID().slice(0, 8),
    name: `User-${Math.floor(100 + Math.random() * 900)}`,
    color: CURSOR_PALETTE[Math.floor(Math.random() * CURSOR_PALETTE.length)],
  });

  const docRef = useRef<Y.Doc | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const undoRef = useRef<Y.UndoManager | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const clipboardRef = useRef<BoardObject[]>([]);
  const lastCursorSentRef = useRef(0);
  const lastSavedCountRef = useRef(0);
  const seenMentionsRef = useRef<Set<string>>(new Set());
  const aiPollRef = useRef<number | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const pendingAiSnapshotRef = useRef<{
    task: Exclude<AiTask, "critique">;
    mode: AiMode;
    prompt: string;
    previousObjects: Record<string, BoardObject>;
    replacePrevious: boolean;
  } | null>(null);

  const canEdit = role === "owner" || role === "editor";
  const canComment = role === "owner" || role === "editor" || role === "commenter";
  const snap = (v: number) => (snapToGrid ? Math.round(v / 20) * 20 : Math.round(v));

  const nodesById = useMemo(() => {
    const map = new Map<string, BoardObject>();
    objects.forEach((o) => map.set(o.id, o));
    return map;
  }, [objects]);

  const selectedObjs = useMemo(
    () => objects.filter((o) => selectedIds.includes(o.id)),
    [objects, selectedIds]
  );

  const visibleFrames = useMemo(
    () => objects.filter((o) => o.type === "frame" && !o.hidden).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)),
    [objects]
  );

  const visibleNodes = useMemo(
    () =>
      objects
        .filter((o) => o.type !== "connector" && o.type !== "frame" && o.type !== "stroke" && !o.hidden)
        .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)),
    [objects]
  );

  const visibleStrokes = useMemo(
    () => objects.filter((o) => o.type === "stroke" && !o.hidden).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)),
    [objects]
  );

  const visibleConnectors = useMemo(
    () => objects.filter((o) => o.type === "connector" && !o.hidden),
    [objects]
  );

  const allVisibleBoxes = useMemo(() => [...visibleFrames, ...visibleNodes], [visibleFrames, visibleNodes]);

  const pushAiLog = (text: string, kind: "info" | "done" | "error" = "info") => {
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    setAiLogs((prev) => [{ id: crypto.randomUUID(), time, text, kind }, ...prev].slice(0, 16));
  };

  const buildConnectorPath = (sx: number, sy: number, ex: number, ey: number) => {
    if (connectorRouting === "orthogonal") {
      const mx = (sx + ex) / 2;
      return `M ${sx} ${sy} L ${mx} ${sy} L ${mx} ${ey} L ${ex} ${ey}`;
    }
    const mx = (sx + ex) / 2;
    return `M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${ey}, ${ex} ${ey}`;
  };

  useEffect(() => {
    return () => {
      if (aiPollRef.current !== null) window.clearInterval(aiPollRef.current);
      aiAbortRef.current?.abort();
    };
  }, []);

  // Auto-save a server snapshot every 2 minutes if the board changed
  useEffect(() => {
    if (!boardId || !token || !canEdit) return;
    const timer = window.setInterval(async () => {
      if (objects.length === 0 || objects.length === lastSavedCountRef.current) return;
      try {
        const res = await fetch(`${API_BASE}/api/boards/${boardId}/versions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ label: `Auto-save (${objects.length} objs)` }),
        });
        if (res.ok) lastSavedCountRef.current = objects.length;
      } catch {
        // silent background auto-save
      }
    }, 120000);
    return () => clearInterval(timer);
  }, [boardId, token, canEdit, objects.length]);

  const fetchVersions = async () => {
    if (!boardId || !token) return;
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/versions`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setVersions(data.versions || []);
      }
    } catch {
      // ignore
    }
  };

  const createCheckpoint = async (customLabel?: string) => {
    if (!boardId || !token || !canEdit) return;
    const label = customLabel?.trim() || versionName.trim() || `Checkpoint (${objects.length} objs)`;
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/versions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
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
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/versions/${versionId}/restore`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setHistoryOpen(false);
        setSelectedIds([]);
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
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/versions/${versionId}`, {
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
    if (!window.confirm("Clear ALL server version history snapshots? Your current board will not be erased.")) return;
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/versions`, {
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

  // Detect @mentions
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

  // Keep open comment draft synced with remote updates unless user is actively editing
  useEffect(() => {
    if (!openCommentId || commentDirty) return;
    const pin = comments.find((c) => c.id === openCommentId);
    if (pin) setCommentDraftText(pin.text);
  }, [comments, openCommentId, commentDirty]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  // Session bootstrap
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareParam = params.get("share");
    const existingBoard = params.get("board");
    const existingToken = params.get("token");

    const init = async () => {
      let currentUser: AuthUser | null = null;
      const savedToken = localStorage.getItem("mirro-user-token") || "";
      if (savedToken) {
        try {
          const meRes = await fetch(`${API_BASE}/api/auth/me`, {
            headers: { Authorization: `Bearer ${savedToken}` },
          });
          if (meRes.ok) {
            const meData = await meRes.json();
            currentUser = meData.user;
            setUser(currentUser);
            setUserToken(savedToken);
          } else {
            localStorage.removeItem("mirro-user-token");
            setUserToken("");
          }
        } catch {
          // keep offline
        }
      }

      if (shareParam) {
        try {
          const res = await fetch(`${API_BASE}/api/shares/${encodeURIComponent(shareParam)}/redeem`, {
            method: "POST",
            headers: savedToken && currentUser ? { Authorization: `Bearer ${savedToken}` } : undefined,
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            const url = new URL(window.location.href);
            url.searchParams.delete("share");
            url.searchParams.set("board", data.boardId);
            if (!data.joinedAsMember && data.token) {
              url.searchParams.set("token", data.token);
            }
            window.history.replaceState({}, "", url.toString());
            setBoardId(data.boardId);
            setBoardTitle(data.title || "Shared Board");
            setRole(data.role);
            setToken(data.joinedAsMember ? savedToken : data.token);
          } else {
            setShareError(data.error || "This share link is invalid or revoked.");
          }
        } catch {
          setShareError("Could not redeem share link.");
        }
        setAuthReady(true);
        return;
      }

      if (existingBoard && existingToken) {
        setBoardId(existingBoard);
        setToken(existingToken);
        setRole(getRoleFromToken(existingToken));
        try {
          const cached = sessionStorage.getItem(`mirro-tokens-${existingBoard}`);
          if (cached) setRoleTokens(JSON.parse(cached));
        } catch {
          // ignore
        }
        setAuthReady(true);
        return;
      }

      if (existingBoard && currentUser && savedToken) {
        setBoardId(existingBoard);
        setToken(savedToken);
        try {
          const res = await fetch(`${API_BASE}/api/boards`, {
            headers: { Authorization: `Bearer ${savedToken}` },
          });
          if (res.ok) {
            const data = await res.json();
            const match = (data.boards || []).find((b: BoardSummary) => b.id === existingBoard);
            if (match) {
              setRole(match.role);
              setBoardTitle(match.title);
            }
          }
        } catch {
          // ignore
        }
      }

      setAuthReady(true);
    };

    void init();
  }, []);

  const handleAuthSuccess = (nextToken: string, nextUser: AuthUser) => {
    localStorage.setItem("mirro-user-token", nextToken);
    setUserToken(nextToken);
    setUser(nextUser);
    setShareError(null);
  };

  const handleSignOut = () => {
    localStorage.removeItem("mirro-user-token");
    setUserToken("");
    setUser(null);
    setBoardId("");
    setToken("");
    setRoleTokens({});
    const url = new URL(window.location.href);
    url.search = "";
    window.history.replaceState({}, "", url.toString());
  };

  const handleTryDemo = async () => {
    setDemoBusy(true);
    setShareError(null);
    try {
      const res = await fetch(`${API_BASE}/api/eval/session`, { method: "POST" });
      if (!res.ok) {
        setShareError("Demo boards are disabled on this server.");
        return;
      }
      const data = await res.json();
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
    } catch {
      setShareError("Network error starting demo board.");
    } finally {
      setDemoBusy(false);
    }
  };

  const handleOpenBoard = (board: BoardSummary) => {
    setBoardId(board.id);
    setBoardTitle(board.title);
    setRole(board.role);
    setToken(userToken);
    setRoleTokens({});
    const url = new URL(window.location.href);
    url.searchParams.delete("token");
    url.searchParams.delete("share");
    url.searchParams.set("board", board.id);
    window.history.replaceState({}, "", url.toString());
  };

  const handleBackToBoards = () => {
    setBoardId("");
    setSelectedIds([]);
    setEditingId(null);
    setEditingConnectorId(null);
    setOpenCommentId(null);
    setCommentDirty(false);
    setDraftComment(null);
    const url = new URL(window.location.href);
    url.search = "";
    window.history.replaceState({}, "", url.toString());
  };

  const switchRole = (nextRole: Role) => {
    const nextToken = roleTokens[nextRole];
    if (!nextToken) return;
    setRole(nextRole);
    setToken(nextToken);
    setTool("select");
    setArrowStartId(null);
    setSelectedIds([]);
    setEditingId(null);
    setEditingConnectorId(null);
    setOpenCommentId(null);
    setCommentDirty(false);
    setDraftComment(null);
    setCommentError(null);
    if (nextRole !== "owner" && nextRole !== "editor") setAiOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.set("token", nextToken);
    window.history.replaceState({}, "", url.toString());
  };

  // Yjs CRDT + IndexedDB + WebSocket
  useEffect(() => {
    if (!boardId || !token) return;
    const doc = new Y.Doc();
    docRef.current = doc;
    const yObjects = doc.getMap<BoardObject>("objects");
    const yComments = doc.getMap<CommentPin>("comments");
    const yMeta = doc.getMap<unknown>("meta");
    undoRef.current = new Y.UndoManager([yObjects, yComments], { captureTimeout: 500 });

    const idb = new IndexeddbPersistence(`mirro-${boardId}`, doc);

    const syncObjects = () => setObjects(Array.from(yObjects.values()));
    const syncComments = () => setComments(Array.from(yComments.values()));
    const syncMeta = () => {
      const remoteTitle = yMeta.get("title");
      if (typeof remoteTitle === "string" && remoteTitle.trim()) {
        setBoardTitle(remoteTitle);
      }
    };
    yObjects.observe(syncObjects);
    yComments.observe(syncComments);
    yMeta.observe(syncMeta);
    syncObjects();
    syncComments();
    syncMeta();

    const ws = new WebSocket(getWsUrl(boardId, token));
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
            setRemoteCursors((prev) => ({ ...prev, [msg.userId]: { ...msg, lastSeen: Date.now() } }));
          }
        } catch {
          // ignore
        }
        return;
      }
      Y.applyUpdate(doc, new Uint8Array(event.data as ArrayBuffer), "remote");
    };

    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "remote" && ws.readyState === WebSocket.OPEN) {
        ws.send(new Uint8Array(update));
      }
    });

    const pruneTimer = window.setInterval(() => {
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
      idb.destroy();
      doc.destroy();
    };
  }, [boardId, token]);

  // Coordinate helper
  const toWorld = (clientX: number, clientY: number) => ({
    x: (clientX - pan.x) / zoom,
    y: (clientY - pan.y) / zoom,
  });

  const getViewportCenterWorld = () => {
    const leftOffset = presentMode ? 0 : sidebarTab ? 312 : 56;
    const topOffset = presentMode ? 0 : 92;
    return toWorld(
      leftOffset + (window.innerWidth - leftOffset) / 2,
      topOffset + (window.innerHeight - topOffset) / 2
    );
  };

  // Board title sync
  const updateBoardTitle = (nextTitle: string) => {
    if (!canEdit) return;
    setBoardTitle(nextTitle);
    if (docRef.current && nextTitle.trim()) {
      const yMeta = docRef.current.getMap<unknown>("meta");
      docRef.current.transact(() => {
        yMeta.set("title", nextTitle);
      });
    }
  };

  // Voice-to-Sticky handler wired to StudioRibbon
  const handleVoiceSticky = (sticky: BoardObject) => {
    if (!canEdit || !docRef.current) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const maxZ = Array.from(yObjects.values()).reduce((m, o) => Math.max(m, o.zIndex || 0), 1);
    const c = getViewportCenterWorld();
    const w = sticky.w || 200;
    const h = sticky.h || 140;
    const id = sticky.id || crypto.randomUUID();
    const nextSticky: BoardObject = {
      ...sticky,
      id,
      type: "sticky",
      x: snap(c.x - w / 2),
      y: snap(c.y - h / 2),
      w,
      h,
      text: (sticky.text || "").trim() || "Voice note",
      color: sticky.color || COLORS.sticky,
      align: sticky.align || "left",
      locked: false,
      hidden: false,
      zIndex: maxZ + 1,
    };
    docRef.current.transact(() => {
      yObjects.set(id, nextSticky);
    });
    setSelectedIds([id]);
    setTool("select");
    pushAiLog(`Voice sticky added: "${nextSticky.text.slice(0, 40)}"`, "done");
  };

  // Freehand stroke helpers (separate pen vs highlighter ink state)
  const startFreehandStroke = (pt: Point2D, activeTool: "pen" | "highlighter") => {
    const isHighlighter = activeTool === "highlighter";
    setDraftStroke({
      points: [pt],
      isHighlighter,
      color: isHighlighter ? highlighterColor : penColor,
      width: isHighlighter ? HIGHLIGHTER_WIDTH : PEN_WIDTH,
    });
  };

  const commitDraftStroke = () => {
    if (!draftStroke || !canEdit || !docRef.current) {
      setDraftStroke(null);
      return;
    }
    const pts = draftStroke.points;
    if (pts.length >= 1) {
      const bounds = computeStrokeBounds(pts);
      const maxZ = objects.reduce((m, o) => Math.max(m, o.zIndex || 0), 1);
      const id = crypto.randomUUID();
      const strokeObj: BoardObject = {
        id,
        type: "stroke",
        ...bounds,
        text: "Stroke",
        color: "transparent",
        strokeColor: draftStroke.color,
        strokeWidth: draftStroke.width,
        opacity: draftStroke.isHighlighter ? HIGHLIGHTER_OPACITY : 1,
        isHighlighter: draftStroke.isHighlighter,
        points: pts,
        zIndex: maxZ + 1,
      };
      docRef.current.transact(() => docRef.current?.getMap<BoardObject>("objects").set(id, strokeObj));
    }
    setDraftStroke(null);
  };

  // Comment mutations
  const submitDraftComment = async () => {
    if (!draftComment || !canComment) return;
    const text = draftComment.text.trim();
    if (!text) return;
    setCommentError(null);

    if (canEdit && docRef.current) {
      const id = crypto.randomUUID();
      const newPin: CommentPin = {
        id,
        x: draftComment.x,
        y: draftComment.y,
        text,
        author: meRef.current.name,
        color: meRef.current.color,
        resolved: false,
        createdAt: Date.now(),
      };
      docRef.current.transact(() => {
        docRef.current?.getMap<CommentPin>("comments").set(id, newPin);
      });
      setDraftComment(null);
      setOpenCommentId(id);
      setCommentDraftText(text);
      setCommentDirty(false);
      return;
    }

    if (!boardId || !token) return;
    setCommentBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          x: draftComment.x,
          y: draftComment.y,
          text,
          author: meRef.current.name,
          color: meRef.current.color,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `Failed (${res.status})` }));
        setCommentError(err.error || `Failed (${res.status})`);
        return;
      }
      const created: CommentPin = await res.json();
      setComments((prev) => (prev.some((c) => c.id === created.id) ? prev : [...prev, created]));
      setDraftComment(null);
      setOpenCommentId(created.id);
      setCommentDraftText(created.text);
      setCommentDirty(false);
    } catch {
      setCommentError("Network error posting comment.");
    } finally {
      setCommentBusy(false);
    }
  };

  const saveCommentText = async (pin: CommentPin) => {
    const text = commentDraftText.trim();
    if (!text || !boardId || !token) return;
    setCommentError(null);
    setCommentBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/comments/${pin.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `Failed (${res.status})` }));
        setCommentError(err.error || `Failed (${res.status})`);
        return;
      }
      const updated: CommentPin = await res.json();
      setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setCommentDraftText(updated.text);
      setCommentDirty(false);
    } catch {
      setCommentError("Network error saving comment.");
    } finally {
      setCommentBusy(false);
    }
  };

  const toggleResolveComment = async (pin: CommentPin) => {
    if (!canComment) return;
    setCommentError(null);
    const nextResolved = !pin.resolved;

    if (canEdit && docRef.current) {
      const yc = docRef.current.getMap<CommentPin>("comments");
      const cur = yc.get(pin.id);
      if (cur) docRef.current.transact(() => yc.set(pin.id, { ...cur, resolved: nextResolved }));
      if (nextResolved) {
        setOpenCommentId(null);
        setCommentDirty(false);
      }
      return;
    }

    if (!boardId || !token) return;
    setCommentBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/comments/${pin.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ resolved: nextResolved }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `Failed (${res.status})` }));
        setCommentError(err.error || `Failed (${res.status})`);
        return;
      }
      const updated: CommentPin = await res.json();
      setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      if (nextResolved) {
        setOpenCommentId(null);
        setCommentDirty(false);
      }
    } catch {
      setCommentError("Network error updating comment.");
    } finally {
      setCommentBusy(false);
    }
  };

  const deleteCommentPin = async (pin: CommentPin) => {
    if (!canComment) return;
    setCommentError(null);

    if (canEdit && docRef.current) {
      docRef.current.transact(() => docRef.current?.getMap<CommentPin>("comments").delete(pin.id));
      setOpenCommentId(null);
      setCommentDirty(false);
      return;
    }

    if (!boardId || !token) return;
    setCommentBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/comments/${pin.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `Failed (${res.status})` }));
        setCommentError(err.error || `Failed (${res.status})`);
        return;
      }
      setComments((prev) => prev.filter((c) => c.id !== pin.id));
      setOpenCommentId(null);
      setCommentDirty(false);
    } catch {
      setCommentError("Network error deleting comment.");
    } finally {
      setCommentBusy(false);
    }
  };

  // Object mutations
  const patchObject = (id: string, patch: Partial<BoardObject>) => {
    if (!canEdit || !docRef.current) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const cur = yObjects.get(id);
    if (!cur) return;
    docRef.current.transact(() => yObjects.set(id, { ...cur, ...patch }));
  };

  const patchSelected = (patch: Partial<BoardObject>) => {
    if (!canEdit || !docRef.current || selectedIds.length === 0) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    docRef.current.transact(() => {
      selectedIds.forEach((id) => {
        const cur = yObjects.get(id);
        if (cur) yObjects.set(id, { ...cur, ...patch });
      });
    });
  };

  const insertObjectAtCenter = (preset: Partial<BoardObject>) => {
    if (!canEdit || !docRef.current) return;
    const c = getViewportCenterWorld();
    const w = preset.w ?? 170;
    const h = preset.h ?? 96;
    const id = crypto.randomUUID();
    const jitter = (Math.random() - 0.5) * 32;
    const maxZ = objects.reduce((m, o) => Math.max(m, o.zIndex || 0), 1);
    const obj: BoardObject = {
      id,
      type: preset.type ?? "rect",
      shapeKind: preset.shapeKind,
      x: snap(c.x - w / 2 + jitter),
      y: snap(c.y - h / 2 + jitter),
      w,
      h,
      text: preset.text ?? "Node",
      color: preset.color ?? COLORS[preset.type ?? "rect"],
      zIndex: typeof preset.zIndex === "number" ? preset.zIndex : maxZ + 1,
      locked: false,
      hidden: false,
      fontSizePx: preset.fontSizePx,
      fontFamily: preset.fontFamily,
      bold: preset.bold,
      align: preset.align ?? "center",
      textColor: preset.textColor,
      strokeColor: preset.strokeColor,
      strokeWidth: preset.strokeWidth,
      strokeStyle: preset.strokeStyle,
      borderRadius: preset.borderRadius,
      imageUrl: preset.imageUrl,
    };
    docRef.current.transact(() => {
      docRef.current?.getMap<BoardObject>("objects").set(id, obj);
    });
    setSelectedIds([id]);
    setTool("select");
  };

  const createConnector = (fromId: string, toId: string) => {
    if (!canEdit || !docRef.current || fromId === toId) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const dup = Array.from(yObjects.values()).some(
      (o) => o.type === "connector" && o.fromId === fromId && o.toId === toId
    );
    if (dup) return;
    const id = crypto.randomUUID();
    docRef.current.transact(() => {
      yObjects.set(id, { id, type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", label: "", fromId, toId, zIndex: 1 });
    });
  };

  const copySelected = () => {
    const chosen = objects.filter((o) => selectedIds.includes(o.id) && o.type !== "connector");
    if (chosen.length === 0) return;
    const idSet = new Set(chosen.map((o) => o.id));
    const internalConns = objects.filter(
      (o) => o.type === "connector" && o.fromId && o.toId && idSet.has(o.fromId) && idSet.has(o.toId)
    );
    clipboardRef.current = [...chosen, ...internalConns];
  };

  const pasteClipboard = () => {
    if (!canEdit || !docRef.current || clipboardRef.current.length === 0) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const idMap = new Map<string, string>();
    const newSel: string[] = [];
    const maxZ = objects.reduce((m, o) => Math.max(m, o.zIndex || 0), 1);

    docRef.current.transact(() => {
      clipboardRef.current
        .filter((o) => o.type !== "connector")
        .forEach((o, i) => {
          const nid = crypto.randomUUID();
          idMap.set(o.id, nid);
          newSel.push(nid);
          const shiftedPoints = o.points?.map((p) => ({ x: p.x + 28, y: p.y + 28 }));
          yObjects.set(nid, {
            ...o,
            id: nid,
            x: o.x + 28,
            y: o.y + 28,
            points: shiftedPoints,
            locked: false,
            hidden: false,
            zIndex: maxZ + i + 1,
          });
        });
      clipboardRef.current
        .filter((o) => o.type === "connector")
        .forEach((c) => {
          const f = c.fromId ? idMap.get(c.fromId) : undefined;
          const t = c.toId ? idMap.get(c.toId) : undefined;
          if (f && t) {
            const nid = crypto.randomUUID();
            yObjects.set(nid, { ...c, id: nid, fromId: f, toId: t });
          }
        });
    });
    clipboardRef.current = clipboardRef.current.map((o) =>
      o.type === "connector"
        ? o
        : { ...o, x: o.x + 28, y: o.y + 28, points: o.points?.map((p) => ({ x: p.x + 28, y: p.y + 28 })) }
    );
    setSelectedIds(newSel);
  };

  const duplicateSelected = () => {
    if (!canEdit || selectedIds.length === 0) return;
    copySelected();
    pasteClipboard();
  };

  const groupSelected = () => {
    if (!canEdit || !docRef.current || selectedIds.length < 2) return;
    const gid = crypto.randomUUID();
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    docRef.current.transact(() => {
      selectedIds.forEach((id) => {
        const cur = yObjects.get(id);
        if (cur && cur.type !== "connector") {
          yObjects.set(id, { ...cur, groupId: gid });
        }
      });
    });
    pushAiLog(`Grouped ${selectedIds.length} objects.`, "done");
  };

  const ungroupSelected = () => {
    if (!canEdit || !docRef.current || selectedIds.length === 0) return;
    const targetGroups = new Set(
      selectedIds.map((id) => nodesById.get(id)?.groupId).filter((g): g is string => Boolean(g))
    );
    if (targetGroups.size === 0) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    docRef.current.transact(() => {
      for (const [id, cur] of yObjects.entries()) {
        if (cur.groupId && targetGroups.has(cur.groupId)) {
          const next = { ...cur };
          delete next.groupId;
          yObjects.set(id, next);
        }
      }
    });
    pushAiLog("Ungrouped selection.", "info");
  };

  const pasteImageFromClipboard = async () => {
    if (!canEdit || !navigator.clipboard?.read) return false;
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith("image/"));
        if (!imgType) continue;
        const blob = await item.getType(imgType);
        if (blob.size > MAX_IMAGE_BYTES) {
          alert("Pasted image exceeds 1.5 MB sync limit.");
          return true;
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        insertObjectAtCenter({
          type: "image",
          w: 320,
          h: 200,
          text: "Pasted image",
          imageUrl: dataUrl,
          color: "transparent",
          strokeStyle: "none",
        });
        return true;
      }
    } catch {
      // fall back to object clipboard
    }
    return false;
  };

  // Partial / segment eraser for freehand strokes + object delete for non-frame targets
  const eraseAtWorldPoint = (pt: Point2D, hitTargetId?: string) => {
    if (!canEdit || !docRef.current) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const radius = 14 / zoom;
    const toDelete: string[] = [];
    const toUpsert: BoardObject[] = [];
    let maxZ = objects.reduce((m, o) => Math.max(m, o.zIndex || 0), 1);

    for (const [id, obj] of yObjects.entries()) {
      if (obj.locked || obj.hidden) continue;
      if (obj.type === "stroke" && obj.points?.length) {
        const segments = splitStrokePoints(obj.points, pt, radius);
        const unchanged = segments.length === 1 && segments[0].length === obj.points.length;
        if (unchanged) continue;

        if (segments.length === 0) {
          toDelete.push(id);
        } else {
          const firstBounds = computeStrokeBounds(segments[0]);
          toUpsert.push({ ...obj, ...firstBounds, points: segments[0] });
          for (let i = 1; i < segments.length; i++) {
            maxZ += 1;
            const segBounds = computeStrokeBounds(segments[i]);
            toUpsert.push({
              ...obj,
              id: crypto.randomUUID(),
              ...segBounds,
              points: segments[i],
              zIndex: maxZ,
            });
          }
        }
      } else if (hitTargetId && id === hitTargetId && obj.type !== "frame") {
        toDelete.push(id);
      }
    }

    if (toDelete.length > 0 || toUpsert.length > 0) {
      docRef.current.transact(() => {
        toDelete.forEach((id) => yObjects.delete(id));
        toUpsert.forEach((nextObj) => yObjects.set(nextObj.id, nextObj));
      });
    }
  };

  const deleteIds = (ids: string[]) => {
    if (!canEdit || !docRef.current || ids.length === 0) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    docRef.current.transact(() => {
      ids.forEach((id) => {
        const target = yObjects.get(id);
        if (target && !target.locked) yObjects.delete(id);
      });
      for (const [k, v] of yObjects.entries()) {
        if (v.type === "connector") {
          const fromGone = Boolean(v.fromId && !yObjects.has(v.fromId));
          const toGone = Boolean(v.toId && !yObjects.has(v.toId));
          if (fromGone || toGone) yObjects.delete(k);
        }
      }
    });
    setSelectedIds((prev) => prev.filter((id) => yObjects.has(id)));
  };

  const shiftLayerBulk = (dir: "front" | "back") => {
    if (!canEdit || !docRef.current || selectedIds.length === 0) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const maxZ = objects.reduce((m, o) => Math.max(m, o.zIndex || 0), 0);
    const minZ = objects.reduce((m, o) => Math.min(m, o.zIndex || 0), 0);
    docRef.current.transact(() => {
      selectedIds.forEach((id, i) => {
        const o = yObjects.get(id);
        if (!o) return;
        yObjects.set(id, { ...o, zIndex: dir === "front" ? maxZ + 1 + i : minZ - 1 - i });
      });
    });
  };

  const stepSingleLayer = (id: string, dir: "up" | "down") => {
    if (!canEdit || !docRef.current) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const list = Array.from(yObjects.values())
      .filter((o) => o.type !== "connector")
      .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
    const idx = list.findIndex((o) => o.id === id);
    if (idx === -1) return;
    const targetIdx = dir === "up" ? Math.min(list.length - 1, idx + 1) : Math.max(0, idx - 1);
    if (idx === targetIdx) return;
    [list[idx], list[targetIdx]] = [list[targetIdx], list[idx]];
    docRef.current.transact(() => {
      list.forEach((item, i) => yObjects.set(item.id, { ...item, zIndex: i + 1 }));
    });
  };

  const alignSelected = (mode: AlignMode) => {
    if (!canEdit || !docRef.current) return;
    const items = selectedObjs.filter((o) => o.type !== "connector" && o.type !== "stroke" && !o.locked);
    if (items.length < 2) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const minX = Math.min(...items.map((o) => o.x));
    const maxX = Math.max(...items.map((o) => o.x + o.w));
    const minY = Math.min(...items.map((o) => o.y));
    const maxY = Math.max(...items.map((o) => o.y + o.h));

    docRef.current.transact(() => {
      if (mode === "distH" && items.length >= 3) {
        const sorted = [...items].sort((a, b) => a.x - b.x);
        const totalW = sorted.reduce((s, o) => s + o.w, 0);
        const gap = (maxX - minX - totalW) / (sorted.length - 1);
        let cursor = minX;
        sorted.forEach((o) => {
          yObjects.set(o.id, { ...o, x: Math.round(cursor) });
          cursor += o.w + gap;
        });
        return;
      }
      if (mode === "distV" && items.length >= 3) {
        const sorted = [...items].sort((a, b) => a.y - b.y);
        const totalH = sorted.reduce((s, o) => s + o.h, 0);
        const gap = (maxY - minY - totalH) / (sorted.length - 1);
        let cursor = minY;
        sorted.forEach((o) => {
          yObjects.set(o.id, { ...o, y: Math.round(cursor) });
          cursor += o.h + gap;
        });
        return;
      }
      items.forEach((o) => {
        let nx = o.x;
        let ny = o.y;
        if (mode === "left") nx = minX;
        if (mode === "centerX") nx = Math.round((minX + maxX) / 2 - o.w / 2);
        if (mode === "right") nx = maxX - o.w;
        if (mode === "top") ny = minY;
        if (mode === "centerY") ny = Math.round((minY + maxY) / 2 - o.h / 2);
        if (mode === "bottom") ny = maxY - o.h;
        yObjects.set(o.id, { ...o, x: nx, y: ny });
      });
    });
  };

  const clearBoard = async () => {
    if (!canEdit || !docRef.current) return;
    if (!window.confirm("Clear the entire board? A safety snapshot will be saved to History.")) return;
    if (objects.length > 0) await createCheckpoint("Before Clear Board");
    docRef.current.transact(() => {
      docRef.current?.getMap<BoardObject>("objects").clear();
      docRef.current?.getMap<CommentPin>("comments").clear();
    });
    setSelectedIds([]);
    setEditingId(null);
    setEditingConnectorId(null);
    setOpenCommentId(null);
    setCommentDirty(false);
    setDraftComment(null);
    setCommentError(null);
    pushAiLog("Board cleared (safety snapshot saved in History).", "info");
  };

  const zoomToFit = () => {
    const boxes = allVisibleBoxes;
    const leftPad = presentMode ? 40 : sidebarTab ? 340 : 80;
    const topPad = presentMode ? 40 : 120;
    const availW = Math.max(300, window.innerWidth - leftPad - 60);
    const availH = Math.max(240, window.innerHeight - topPad - 80);

    if (boxes.length === 0) {
      setZoom(1);
      setPan({ x: leftPad, y: topPad });
      return;
    }
    const minX = Math.min(...boxes.map((o) => o.x));
    const minY = Math.min(...boxes.map((o) => o.y));
    const maxX = Math.max(...boxes.map((o) => o.x + o.w));
    const maxY = Math.max(...boxes.map((o) => o.y + o.h));
    const bw = Math.max(240, maxX - minX + 120);
    const bh = Math.max(200, maxY - minY + 120);
    const nextZoom = Math.min(1.4, Math.max(0.25, Math.min(availW / bw, availH / bh)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setZoom(nextZoom);
    setPan({
      x: Math.round(leftPad + availW / 2 - cx * nextZoom),
      y: Math.round(topPad + availH / 2 - cy * nextZoom),
    });
  };

  const autoLayoutBoard = (preset: LayoutPreset = layoutPreset) => {
    if (!canEdit || !docRef.current) return;
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const targetSet =
      aiScope === "selected" && selectedIds.length > 0 ? new Set(selectedIds) : null;
    const items = Array.from(yObjects.values()).filter(
      (o) =>
        o.type !== "connector" &&
        o.type !== "frame" &&
        o.type !== "stroke" &&
        !o.hidden &&
        (!targetSet || targetSet.has(o.id))
    );
    if (items.length === 0) return;

    docRef.current.transact(() => {
      if (preset === "horizontal") {
        let cursorX = 120;
        items.forEach((item) => {
          yObjects.set(item.id, { ...item, x: snap(cursorX), y: snap(240) });
          cursorX += Math.max(item.w, 180) + 64;
        });
      } else if (preset === "swimlanes") {
        const lanes = 3;
        items.forEach((item, idx) => {
          const lane = idx % lanes;
          const col = Math.floor(idx / lanes);
          yObjects.set(item.id, {
            ...item,
            x: snap(120 + col * (Math.max(item.w, 200) + 70)),
            y: snap(140 + lane * 200),
          });
        });
      } else if (preset === "radial") {
        const cx = 560;
        const cy = 360;
        const radius = Math.max(180, items.length * 42);
        items.forEach((item, idx) => {
          const angle = (2 * Math.PI * idx) / items.length;
          yObjects.set(item.id, {
            ...item,
            x: snap(cx + Math.cos(angle) * radius - item.w / 2),
            y: snap(cy + Math.sin(angle) * radius - item.h / 2),
          });
        });
      } else {
        const cols = Math.max(2, Math.min(4, Math.ceil(Math.sqrt(items.length))));
        items.forEach((item, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          yObjects.set(item.id, {
            ...item,
            x: snap(120 + col * (Math.max(item.w, 180) + 60)),
            y: snap(140 + row * (Math.max(item.h, 110) + 60)),
          });
        });
      }
    });
    pushAiLog(`Applied "${preset}" layout to ${items.length} objects.`, "done");
    setTimeout(zoomToFit, 80);
  };

  const applyTemplate = (kind: "architecture" | "retro" | "roadmap" | "flowchart") => {
    if (!canEdit || !docRef.current) return;
    const tpl = buildTemplateItems(kind);
    setBoardTitle(tpl.title);
    const yObjects = docRef.current.getMap<BoardObject>("objects");
    const yMeta = docRef.current.getMap<unknown>("meta");
    docRef.current.transact(() => {
      yObjects.clear();
      tpl.items.forEach((item) => yObjects.set(item.id, item));
      yMeta.set("title", tpl.title);
    });
    setSelectedIds([]);
    setEditingId(null);
    pushAiLog(`Loaded "${kind}" template (${tpl.items.length} objects).`, "done");
    setTimeout(zoomToFit, 80);
  };

  const captureBoardObjectsMap = (): Record<string, BoardObject> => {
    const yObjects = docRef.current?.getMap<BoardObject>("objects");
    const snapshot: Record<string, BoardObject> = {};
    if (!yObjects) return snapshot;
    yObjects.forEach((val, key) => {
      snapshot[key] = structuredClone(val);
    });
    return snapshot;
  };

  const undoLastAiRun = () => {
    const yObjects = docRef.current?.getMap<BoardObject>("objects");
    const last = aiUndoStack[0];
    if (!docRef.current || !yObjects || !last) return;

    const prevKeys = new Set(Object.keys(last.previousObjects));
    const currentKeys = Array.from(yObjects.keys());

    docRef.current.transact(() => {
      currentKeys.forEach((id) => {
        if (!prevKeys.has(id)) yObjects.delete(id);
      });
      Object.entries(last.previousObjects).forEach(([id, obj]) => {
        yObjects.set(id, obj);
      });
    });

    setAiUndoStack((prev) => prev.slice(1));
    setSelectedIds([]);
    pushAiLog(`Undid AI ${last.task} (${last.mode}) — restored ${prevKeys.size} objects.`, "info");
  };

  const cancelAiJob = () => {
    if (aiPollRef.current !== null) {
      window.clearInterval(aiPollRef.current);
      aiPollRef.current = null;
    }
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    pendingAiSnapshotRef.current = null;
    setAiJob((prev) => (prev ? { ...prev, status: "error", message: "Cancelled by user." } : null));
    pushAiLog("Cancelled active AI job.", "info");
  };

  const buildLocalSummary = (scopeItems: BoardObject[], allItems: BoardObject[]): AiSummaryCard => {
    const stickies = scopeItems.filter((o) => o.type === "sticky").map((o) => o.text.trim()).filter(Boolean);
    const nodes = scopeItems.filter((o) => o.type !== "connector" && o.type !== "stroke" && o.type !== "frame");
    const frameCount = allItems.filter((o) => o.type === "frame" && !o.hidden).length;
    const connectors = allItems.filter((o) => o.type === "connector");
    const highlights = [
      `${nodes.length} nodes across ${frameCount} frames, linked by ${connectors.length} connectors.`,
      stickies.length ? `Top notes: ${stickies.slice(0, 3).join(" · ")}` : "No sticky notes in current scope.",
      aiMode === "risk"
        ? "Check single-point-of-failure nodes and unguarded external boundaries."
        : aiMode === "sequence"
        ? "Verify auth tokens, retry backoff, and idempotency keys on each hop."
        : "Confirm owners and SLAs for every service box.",
    ];
    const actions = [
      "Assign an owner and target milestone to each core component.",
      "Resolve open @mention comment pins before freezing the diagram.",
      "Save a named checkpoint in History after finalizing layout.",
    ];
    return {
      title: `${aiMode.toUpperCase()} Brief (${aiScope === "selected" && selectedIds.length ? "Selection" : "Board"})`,
      highlights,
      actions,
      createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
  };

  // AI Facilitator (cluster, diagram, summary, critique)
  const runAiTask = async (task: AiTask, customPrompt?: string) => {
    if (!boardId || !token || !canEdit) return;
    if (aiPollRef.current !== null) {
      window.clearInterval(aiPollRef.current);
      aiPollRef.current = null;
    }
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    const promptToSend = customPrompt ?? (task === "critique" ? "Critique architecture and disconnected nodes" : aiPrompt);
    setLastAiRequest({ task, prompt: promptToSend });
    if (task !== "critique") setAiOpen(true);

    if (checkpointBeforeAi && (task === "cluster" || task === "diagram") && objects.length > 0) {
      await createCheckpoint(`Before AI: ${task}`);
    }

    const beforeMap = captureBoardObjectsMap();
    const effectiveScope: AiScope = aiScope === "selected" && selectedIds.length > 0 ? "selected" : "board";
    const shouldReplacePrevious =
      replacePreviousAiDiagram && task === "diagram" && aiUndoStack[0]?.task === "diagram";

    if (task === "cluster" || task === "diagram" || task === "summary") {
      pendingAiSnapshotRef.current = {
        task,
        mode: aiMode,
        prompt: promptToSend,
        previousObjects: beforeMap,
        replacePrevious: shouldReplacePrevious,
      };
    } else {
      pendingAiSnapshotRef.current = null;
    }

    const scopedPrompt = `[mode=${aiMode}; scope=${effectiveScope}; layout=${layoutPreset}; selectedIds=${selectedIds.join(",")}] ${promptToSend}`;

    pushAiLog(`Queued AI ${task} (${aiMode}, ${effectiveScope}): "${promptToSend.slice(0, 44)}"`, "info");
    setAiJob({ id: "pending", task, status: "queued", progress: 10, message: "Planning changes..." });

    try {
      const res = await fetch(`${API_BASE}/api/boards/${boardId}/ai`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          task,
          prompt: scopedPrompt,
          mode: aiMode,
          scope: effectiveScope,
          layout: layoutPreset,
          selectedIds: effectiveScope === "selected" ? selectedIds : undefined,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Failed to start AI job" }));
        pendingAiSnapshotRef.current = null;
        setAiJob({ id: "err", task, status: "error", progress: 100, message: err.error || "Request failed" });
        pushAiLog(`Error: ${err.error || "Request failed"}`, "error");
        return;
      }
      const { jobId } = await res.json();
      aiPollRef.current = window.setInterval(async () => {
        try {
          const pollRes = await fetch(`${API_BASE}/api/boards/${boardId}/ai/${jobId}`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
          });
          if (!pollRes.ok) {
            if (aiPollRef.current !== null) window.clearInterval(aiPollRef.current);
            aiPollRef.current = null;
            return;
          }
          const job: AiJobStatus = await pollRes.json();
          setAiJob(job);
          if (job.status === "done") {
            if (aiPollRef.current !== null) window.clearInterval(aiPollRef.current);
            aiPollRef.current = null;
            pushAiLog(job.message, "done");

            const pending = pendingAiSnapshotRef.current;
            pendingAiSnapshotRef.current = null;

            if (pending && task !== "summary") {
              const yObjects = docRef.current?.getMap<BoardObject>("objects");
              const prevDiagSnapshot = aiUndoStack[0];
              if (pending.replacePrevious && prevDiagSnapshot && yObjects && docRef.current) {
                const prevKeys = new Set(Object.keys(prevDiagSnapshot.previousObjects));
                const currentKeys = Array.from(yObjects.keys());
                docRef.current.transact(() => {
                  currentKeys.forEach((id) => {
                    if (!prevKeys.has(id)) yObjects.delete(id);
                  });
                });
              }

              const afterMap = captureBoardObjectsMap();
              const prevKeys = new Set(Object.keys(pending.previousObjects));
              const afterKeys = new Set(Object.keys(afterMap));
              const addedCount = Array.from(afterKeys).filter((k) => !prevKeys.has(k)).length;
              const removedCount = Array.from(prevKeys).filter((k) => !afterKeys.has(k)).length;
              const snapEntry: AiUndoSnapshot = {
                id: crypto.randomUUID(),
                task: pending.task,
                mode: pending.mode,
                prompt: pending.prompt,
                createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                previousObjects: pending.previousObjects,
                addedCount,
                removedCount,
              };
              setAiUndoStack((prev) => [snapEntry, ...prev].slice(0, 8));
            }

            if (task === "summary") {
              const liveObjects = docRef.current
                ? Array.from(docRef.current.getMap<BoardObject>("objects").values())
                : objects;
              const scopeItems =
                effectiveScope === "selected"
                  ? liveObjects.filter((o) => selectedIds.includes(o.id))
                  : liveObjects;
              setAiSummary(buildLocalSummary(scopeItems, liveObjects));
            } else if (task !== "critique" && layoutPreset !== "auto") {
              autoLayoutBoard(layoutPreset);
            }
          } else if (job.status === "error") {
            if (aiPollRef.current !== null) window.clearInterval(aiPollRef.current);
            aiPollRef.current = null;
            pendingAiSnapshotRef.current = null;
            pushAiLog(job.message, "error");
          }
        } catch {
          if (aiPollRef.current !== null) window.clearInterval(aiPollRef.current);
          aiPollRef.current = null;
        }
      }, 250);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      pendingAiSnapshotRef.current = null;
      setAiJob({ id: "err", task, status: "error", progress: 100, message: "Network error" });
      pushAiLog("Network error calling AI endpoint", "error");
    }
  };

  const insertSummaryAsSticky = () => {
    if (!aiSummary) return;
    const body = [
      aiSummary.title,
      ...aiSummary.highlights.map((h) => `• ${h}`),
      "Next:",
      ...aiSummary.actions.map((a) => `- ${a}`),
    ].join("\n");
    insertObjectAtCenter({
      type: "sticky",
      w: 280,
      h: 220,
      text: body,
      color: "#DBEAFE",
      align: "left",
    });
    pushAiLog("Inserted AI summary brief as a sticky note.", "done");
  };

  const copySummaryToClipboard = async () => {
    if (!aiSummary) return;
    const text = [
      aiSummary.title,
      ...aiSummary.highlights.map((h) => `- ${h}`),
      "Actions:",
      ...aiSummary.actions.map((a) => `- ${a}`),
    ].join("\n");
    try {
      await navigator.clipboard?.writeText(text);
      pushAiLog("Copied AI summary brief to clipboard.", "done");
    } catch {
      pushAiLog("Clipboard write blocked by browser.", "error");
    }
  };

  // Exports
  const exportBoardJson = () => {
    const blob = new Blob(
      [JSON.stringify({ boardId, title: boardTitle, exportedAt: new Date().toISOString(), objects, comments }, null, 2)],
      { type: "application/json" }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mirro-${boardId || "board"}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushAiLog("Exported board as JSON.", "done");
  };

  const exportBoardSvg = () => {
    const { svg } = buildBoardSvg(objects, darkMode);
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
    const { svg, width, height } = buildBoardSvg(objects, darkMode);
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = width * 2;
        canvas.height = height * 2;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.scale(2, 2);
          ctx.drawImage(img, 0, 0);
          const a = document.createElement("a");
          a.href = canvas.toDataURL("image/png");
          a.download = `${(boardTitle || "mirro-board").toLowerCase().replace(/\s+/g, "-")}.png`;
          a.click();
          pushAiLog("Exported board as PNG.", "done");
        }
      } catch {
        pushAiLog("PNG export blocked (embedded external image); use SVG export.", "error");
      } finally {
        URL.revokeObjectURL(url);
        setExportOpen(false);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setExportOpen(false);
      pushAiLog("Failed to render SVG to PNG.", "error");
    };
    img.src = url;
  };

  const exportBoardPdf = () => {
    const { svg } = buildBoardSvg(objects, darkMode);
    const safeTitle = boardTitle
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
    const win = window.open("", "_blank", "noopener,noreferrer");
    if (!win) {
      pushAiLog("Pop-up blocked — allow pop-ups to export PDF.", "error");
      return;
    }
    win.document.write(
      `<!doctype html><html><head><title>${safeTitle}</title><style>body{margin:0;padding:24px;display:flex;flex-direction:column;align-items:center;font-family:Inter,sans-serif;}h2{margin:0 0 12px;font-size:16px;}svg{max-width:100%;height:auto;border:1px solid #e2e8f0;border-radius:12px;}@media print{body{padding:0;}svg{border:none;}}</style></head><body><h2>${safeTitle}</h2>${svg}<script>window.onload=()=>setTimeout(()=>window.print(),200);</script></body></html>`
    );
    win.document.close();
    setExportOpen(false);
    pushAiLog("Opened print-ready PDF view.", "done");
  };

  // Canvas pointer interactions
  const handleCanvasMouseDown = (e: ReactMouseEvent) => {
    setContextMenu(null);
    setExportOpen(false);
    setNotifOpen(false);
    if (e.button === 2) return;

    if (e.button === 1 || tool === "hand" || spaceHeld) {
      e.preventDefault();
      dragRef.current = {
        mode: "pan",
        startX: e.clientX,
        startY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y,
      };
      return;
    }

    if (e.target !== e.currentTarget) return;
    setEditingId(null);
    setEditingConnectorId(null);
    setArrowStartId(null);

    if ((tool === "pen" || tool === "highlighter") && canEdit) {
      startFreehandStroke(toWorld(e.clientX, e.clientY), tool);
      return;
    }

    if (tool === "eraser" && canEdit) {
      dragRef.current = { mode: "erase", startX: e.clientX, startY: e.clientY };
      eraseAtWorldPoint(toWorld(e.clientX, e.clientY));
      return;
    }

    if (tool === "comment") {
      if (!canComment) return;
      const pos = toWorld(e.clientX, e.clientY);
      setDraftComment({ x: Math.round(pos.x), y: Math.round(pos.y), text: "" });
      setOpenCommentId(null);
      setCommentDirty(false);
      setCommentError(null);
      setTool("select");
      return;
    }

    if (!e.shiftKey) setSelectedIds([]);
    setOpenCommentId(null);
    setCommentDirty(false);
    setCommentError(null);
    const startW = toWorld(e.clientX, e.clientY);
    dragRef.current = {
      mode: "marquee",
      startX: e.clientX,
      startY: e.clientY,
      marqueeStart: startW,
    };
  };

  const handleNodeMouseDown = (e: ReactMouseEvent, obj: BoardObject) => {
    if (e.button === 2) return;
    if (tool === "hand" || spaceHeld || e.button === 1) {
      e.stopPropagation();
      dragRef.current = { mode: "pan", startX: e.clientX, startY: e.clientY, origPanX: pan.x, origPanY: pan.y };
      return;
    }
    e.stopPropagation();
    setContextMenu(null);

    if (tool === "eraser" && canEdit && !obj.locked) {
      dragRef.current = { mode: "erase", startX: e.clientX, startY: e.clientY };
      eraseAtWorldPoint(toWorld(e.clientX, e.clientY), obj.id);
      return;
    }

    if (tool === "arrow" && canEdit) {
      if (!arrowStartId) setArrowStartId(obj.id);
      else {
        createConnector(arrowStartId, obj.id);
        setArrowStartId(null);
        setTool("select");
      }
      return;
    }

    if (editingId === obj.id) return;
    setEditingId(null);

    let nextSel = selectedIds;
    if (e.shiftKey) {
      nextSel = selectedIds.includes(obj.id)
        ? selectedIds.filter((id) => id !== obj.id)
        : [...selectedIds, obj.id];
      setSelectedIds(nextSel);
      return;
    }
    if (!selectedIds.includes(obj.id)) {
      nextSel = [obj.id];
      setSelectedIds(nextSel);
    }

    if (!canEdit || obj.locked) return;

    const groupIds = new Set(
      nextSel.map((id) => nodesById.get(id)?.groupId).filter((g): g is string => Boolean(g))
    );
    const expandedIds = new Set(nextSel);
    if (groupIds.size > 0) {
      objects.forEach((o) => {
        if (o.groupId && groupIds.has(o.groupId)) expandedIds.add(o.id);
      });
    }

    const snapMap: Record<string, { x: number; y: number; w: number; h: number }> = {};
    expandedIds.forEach((id) => {
      const o = nodesById.get(id);
      if (o && o.type !== "connector" && !o.locked) {
        snapMap[id] = { x: o.x, y: o.y, w: o.w, h: o.h };
      }
    });
    if (Object.keys(snapMap).length === 0) return;

    dragRef.current = {
      mode: "move",
      startX: e.clientX,
      startY: e.clientY,
      moveSnapshot: snapMap,
    };
  };

  const handleMouseMove = (e: ReactMouseEvent) => {
    const now = Date.now();
    if (wsRef.current?.readyState === WebSocket.OPEN && now - lastCursorSentRef.current > 40) {
      lastCursorSentRef.current = now;
      const pos = toWorld(e.clientX, e.clientY);
      wsRef.current.send(
        JSON.stringify({ type: "cursor", ...meRef.current, x: Math.round(pos.x), y: Math.round(pos.y) })
      );
    }

    if (draftStroke && canEdit) {
      const pt = toWorld(e.clientX, e.clientY);
      const last = draftStroke.points[draftStroke.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 3 / zoom) {
        setDraftStroke((prev) => (prev ? { ...prev, points: [...prev.points, pt] } : null));
      }
      return;
    }

    const drag = dragRef.current;
    if (!drag) return;

    if (tool === "eraser" && canEdit && drag.mode === "erase") {
      eraseAtWorldPoint(toWorld(e.clientX, e.clientY));
      return;
    }

    if (drag.mode === "pan") {
      setPan({ x: (drag.origPanX ?? 0) + (e.clientX - drag.startX), y: (drag.origPanY ?? 0) + (e.clientY - drag.startY) });
      return;
    }

    if (drag.mode === "marquee" && drag.marqueeStart) {
      const cur = toWorld(e.clientX, e.clientY);
      const x = Math.min(drag.marqueeStart.x, cur.x);
      const y = Math.min(drag.marqueeStart.y, cur.y);
      const w = Math.abs(cur.x - drag.marqueeStart.x);
      const h = Math.abs(cur.y - drag.marqueeStart.y);
      setMarquee({ x, y, w, h });
      return;
    }

    if (drag.mode === "arrow" && drag.arrowFromId) {
      const src = nodesById.get(drag.arrowFromId);
      const cur = toWorld(e.clientX, e.clientY);
      if (src) {
        const start = getEdgeAnchor(src, cur.x, cur.y);
        setArrowPreview({ x1: start.x, y1: start.y, x2: cur.x, y2: cur.y });
      }
      return;
    }

    if (drag.mode === "move" && drag.moveSnapshot && docRef.current && canEdit) {
      const rawDx = (e.clientX - drag.startX) / zoom;
      const rawDy = (e.clientY - drag.startY) / zoom;
      const movingIds = Object.keys(drag.moveSnapshot);
      const movingSet = new Set(movingIds);
      const others = allVisibleBoxes.filter((o) => !movingSet.has(o.id));

      const xs = movingIds.map((id) => drag.moveSnapshot![id].x + rawDx);
      const rights = movingIds.map((id) => drag.moveSnapshot![id].x + drag.moveSnapshot![id].w + rawDx);
      const ys = movingIds.map((id) => drag.moveSnapshot![id].y + rawDy);
      const bottoms = movingIds.map((id) => drag.moveSnapshot![id].y + drag.moveSnapshot![id].h + rawDy);
      const box = {
        x: Math.min(...xs),
        y: Math.min(...ys),
        w: Math.max(...rights) - Math.min(...xs),
        h: Math.max(...bottoms) - Math.min(...ys),
      };

      const { dx: gdx, dy: gdy, guides: gLines } = computeAlignGuides(box, others, 7 / zoom);
      setGuides(gLines);

      const finalDx = gLines.some((g) => g.axis === "x") ? rawDx + gdx : snap(rawDx);
      const finalDy = gLines.some((g) => g.axis === "y") ? rawDy + gdy : snap(rawDy);

      const yObjects = docRef.current.getMap<BoardObject>("objects");
      docRef.current.transact(() => {
        movingIds.forEach((id) => {
          const cur = yObjects.get(id);
          const orig = drag.moveSnapshot![id];
          if (cur && orig) {
            const nextPoints = cur.points?.map((p) => ({
              x: Math.round(p.x + finalDx),
              y: Math.round(p.y + finalDy),
            }));
            yObjects.set(id, {
              ...cur,
              x: Math.round(orig.x + finalDx),
              y: Math.round(orig.y + finalDy),
              points: nextPoints,
            });
          }
        });
      });
      return;
    }

    if (drag.mode === "resize" && drag.resizeTarget && docRef.current && canEdit) {
      const rt = drag.resizeTarget;
      const yObjects = docRef.current.getMap<BoardObject>("objects");
      const cur = yObjects.get(rt.id);
      if (!cur || cur.locked) return;

      const rad = (rt.origRot * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const wx = (e.clientX - drag.startX) / zoom;
      const wy = (e.clientY - drag.startY) / zoom;
      const ldx = wx * cos + wy * sin;
      const ldy = -wx * sin + wy * cos;

      let left = -rt.origW / 2;
      let right = rt.origW / 2;
      let top = -rt.origH / 2;
      let bottom = rt.origH / 2;
      if (rt.handle.includes("e")) right = Math.max(left + 44, rt.origW / 2 + ldx);
      if (rt.handle.includes("w")) left = Math.min(right - 44, -rt.origW / 2 + ldx);
      if (rt.handle.includes("s")) bottom = Math.max(top + 28, rt.origH / 2 + ldy);
      if (rt.handle.includes("n")) top = Math.min(bottom - 28, -rt.origH / 2 + ldy);

      const nw = rt.origRot === 0 && snapToGrid ? Math.max(40, snap(right - left)) : Math.round(right - left);
      const nh = rt.origRot === 0 && snapToGrid ? Math.max(28, snap(bottom - top)) : Math.round(bottom - top);
      const lcx = (left + right) / 2;
      const lcy = (top + bottom) / 2;
      const wcx = rt.origCX + (lcx * cos - lcy * sin);
      const wcy = rt.origCY + (lcx * sin + lcy * cos);
      const nx = rt.origRot === 0 && snapToGrid ? snap(wcx - nw / 2) : Math.round(wcx - nw / 2);
      const ny = rt.origRot === 0 && snapToGrid ? snap(wcy - nh / 2) : Math.round(wcy - nh / 2);

      docRef.current.transact(() => yObjects.set(rt.id, { ...cur, x: nx, y: ny, w: nw, h: nh }));
      return;
    }

    if (drag.mode === "rotate" && drag.rotateTarget && docRef.current && canEdit) {
      const rt = drag.rotateTarget;
      const pos = toWorld(e.clientX, e.clientY);
      let deg = (Math.atan2(pos.y - rt.cy, pos.x - rt.cx) * 180) / Math.PI + 90;
      if (deg < 0) deg += 360;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      else {
        for (const cardinal of [0, 90, 180, 270, 360]) {
          if (Math.abs(deg - cardinal) < 4) {
            deg = cardinal % 360;
            break;
          }
        }
      }
      const yObjects = docRef.current.getMap<BoardObject>("objects");
      const cur = yObjects.get(rt.id);
      if (cur) docRef.current.transact(() => yObjects.set(rt.id, { ...cur, rotation: Math.round(deg) % 360 }));
    }
  };

  const handleMouseUp = (e: ReactMouseEvent) => {
    if (draftStroke) {
      commitDraftStroke();
      return;
    }

    const drag = dragRef.current;
    if (drag?.mode === "marquee" && marquee && marquee.w > 4 && marquee.h > 4) {
      const hit = allVisibleBoxes
        .filter((o) => o.x < marquee.x + marquee.w && o.x + o.w > marquee.x && o.y < marquee.y + marquee.h && o.y + o.h > marquee.y)
        .map((o) => o.id);
      setSelectedIds((prev) => (e.shiftKey ? Array.from(new Set([...prev, ...hit])) : hit));
    }
    if (drag?.mode === "arrow" && drag.arrowFromId) {
      const p = toWorld(e.clientX, e.clientY);
      const target = [...allVisibleBoxes]
        .reverse()
        .find((o) => o.id !== drag.arrowFromId && p.x >= o.x - 8 && p.x <= o.x + o.w + 8 && p.y >= o.y - 8 && p.y <= o.y + o.h + 8);
      if (target) createConnector(drag.arrowFromId, target.id);
    }
    dragRef.current = null;
    setMarquee(null);
    setGuides([]);
    setArrowPreview(null);
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const nextZoom = Math.min(3, Math.max(0.25, zoom - e.deltaY * 0.0015));
      const wx = (e.clientX - pan.x) / zoom;
      const wy = (e.clientY - pan.y) / zoom;
      setZoom(nextZoom);
      setPan({ x: e.clientX - wx * nextZoom, y: e.clientY - wy * nextZoom });
    } else {
      setPan((prev) => ({ x: prev.x - e.deltaX, y: prev.y - e.deltaY }));
    }
  };

  const openContextMenu = (e: ReactMouseEvent, targetId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (targetId && !selectedIds.includes(targetId)) setSelectedIds([targetId]);
    setContextMenu({
      x: Math.min(window.innerWidth - 200, e.clientX),
      y: Math.min(window.innerHeight - 280, e.clientY),
      targetId,
    });
  };

  // Fresh ref for global keyboard shortcuts
  const stateRef = useRef({
    canEdit,
    canComment,
    selectedIds,
    editingId,
    objects,
    presentMode,
    deleteIds,
    copySelected,
    pasteClipboard,
    pasteImageFromClipboard,
    duplicateSelected,
    groupSelected,
    ungroupSelected,
    zoomToFit,
  });
  stateRef.current = {
    canEdit,
    canComment,
    selectedIds,
    editingId,
    objects,
    presentMode,
    deleteIds,
    copySelected,
    pasteClipboard,
    pasteImageFromClipboard,
    duplicateSelected,
    groupSelected,
    ungroupSelected,
    zoomToFit,
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = stateRef.current;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
        setCmdQuery("");
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") {
        if (e.key === "Escape") {
          (e.target as HTMLElement).blur();
          setEditingId(null);
          setEditingConnectorId(null);
        }
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        setSpaceHeld(true);
        return;
      }

      if (e.key === "Escape") {
        if (s.presentMode) setPresentMode(false);
        setCmdOpen(false);
        setHistoryOpen(false);
        setExportOpen(false);
        setNotifOpen(false);
        setShareOpen(false);
        setContextMenu(null);
        setArrowStartId(null);
        setEditingId(null);
        setEditingConnectorId(null);
        setDraftStroke(null);
        setTool("select");
        setSelectedIds([]);
        setOpenCommentId(null);
        setCommentDirty(false);
        setDraftComment(null);
        setCommentError(null);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (!s.canEdit) return;
        e.preventDefault();
        if (e.shiftKey) undoRef.current?.redo();
        else undoRef.current?.undo();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
        if (s.selectedIds.length > 0) s.copySelected();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") {
        if (s.canEdit) {
          e.preventDefault();
          void s.pasteImageFromClipboard().then((handled) => {
            if (!handled) s.pasteClipboard();
          });
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "g") {
        if (!s.canEdit) return;
        e.preventDefault();
        if (e.shiftKey) s.ungroupSelected();
        else s.groupSelected();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
        if (!s.canEdit || s.selectedIds.length === 0) return;
        e.preventDefault();
        s.duplicateSelected();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedIds(s.objects.filter((o) => o.type !== "connector" && !o.hidden).map((o) => o.id));
        return;
      }

      if ((e.key === "Delete" || e.key === "Backspace") && s.selectedIds.length > 0 && s.canEdit) {
        e.preventDefault();
        s.deleteIds(s.selectedIds);
        return;
      }

      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) && s.selectedIds.length > 0 && s.canEdit) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const yObjects = docRef.current?.getMap<BoardObject>("objects");
        if (!yObjects || !docRef.current) return;
        docRef.current.transact(() => {
          s.selectedIds.forEach((id) => {
            const cur = yObjects.get(id);
            if (cur && !cur.locked && cur.type !== "connector") {
              yObjects.set(id, {
                ...cur,
                x: cur.x + dx,
                y: cur.y + dy,
                points: cur.points?.map((p) => ({ x: p.x + dx, y: p.y + dy })),
              });
            }
          });
        });
        return;
      }

      if (e.key === "0" && !e.metaKey && !e.ctrlKey) {
        s.zoomToFit();
        return;
      }

      const k = e.key.toLowerCase();
      if (k === "v") setTool("select");
      else if (k === "h") setTool(s.canEdit && e.shiftKey ? "highlighter" : "hand");
      else if (k === "a" && s.canEdit) setTool("arrow");
      else if (k === "c" && s.canComment) setTool("comment");
      else if (k === "p" && s.canEdit) setTool("pen");
      else if (k === "e" && s.canEdit) setTool("eraser");
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceHeld(false);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  const commands = useMemo(() => {
    const list = [
      { id: "share", label: "Share Board & Manage Members", action: () => setShareOpen(true) },
      { id: "present", label: "Enter Presentation Mode", action: () => { setPresentMode(true); setTimeout(zoomToFit, 50); } },
      { id: "history", label: "Open Version History (Auto-saved)", action: () => { setHistoryOpen(true); fetchVersions(); } },
      { id: "undo-ai", label: "Undo Last AI Diagram / Action", action: undoLastAiRun, disabled: !canEdit || aiUndoStack.length === 0 },
      { id: "group", label: "Group Selection (Ctrl+G)", action: groupSelected, disabled: !canEdit || selectedIds.length < 2 },
      { id: "ungroup", label: "Ungroup Selection (Ctrl+Shift+G)", action: ungroupSelected, disabled: !canEdit || selectedIds.length === 0 },
      { id: "clear", label: "Clear / Reset Entire Board", action: clearBoard, disabled: !canEdit },
      { id: "layout", label: "Auto-Layout: Clean Up Nodes", action: () => autoLayoutBoard(layoutPreset), disabled: !canEdit },
      { id: "tpl", label: "Browse Templates Panel", action: () => setSidebarTab("templates") },
      { id: "layers", label: "Open Layers Panel", action: () => setSidebarTab("layers") },
      { id: "selectall", label: "Select All Objects (Ctrl+A)", action: () => setSelectedIds(allVisibleBoxes.map((o) => o.id)) },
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
      { id: "ai-critique", label: "AI: Architecture Critique Pins", action: () => runAiTask("critique"), disabled: !canEdit },
    ].filter((c) => !c.disabled);
    if (!cmdQuery.trim()) return list;
    const q = cmdQuery.toLowerCase();
    return list.filter((c) => c.label.toLowerCase().includes(q));
  }, [darkMode, snapToGrid, canEdit, cmdQuery, allVisibleBoxes, selectedIds.length, layoutPreset, aiUndoStack.length]);

  const minimap = useMemo(() => {
    const W = 152;
    const H = 96;
    const allX = allVisibleBoxes.length ? allVisibleBoxes.flatMap((o) => [o.x, o.x + o.w]) : [0, 1200];
    const allY = allVisibleBoxes.length ? allVisibleBoxes.flatMap((o) => [o.y, o.y + o.h]) : [0, 800];
    const minX = Math.min(...allX, -pan.x / zoom) - 100;
    const minY = Math.min(...allY, -pan.y / zoom) - 100;
    const maxX = Math.max(...allX, (-pan.x + window.innerWidth) / zoom) + 100;
    const maxY = Math.max(...allY, (-pan.y + window.innerHeight) / zoom) + 100;
    const scale = Math.min(W / Math.max(1, maxX - minX), H / Math.max(1, maxY - minY));
    return { W, H, minX, minY, scale };
  }, [allVisibleBoxes, pan, zoom]);

  const panelClass = darkMode
    ? "bg-slate-900/95 border-slate-700/80 text-slate-100"
    : "bg-white/95 border-slate-200 text-slate-800";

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

  const activePeers = Object.values(remoteCursors);
  const singleSelectedId = selectedIds.length === 1 ? selectedIds[0] : null;
  const minimapLeft = presentMode ? 16 : sidebarTab ? 328 : 72;
  const critiqueBusy = aiJob?.task === "critique" && (aiJob.status === "queued" || aiJob.status === "running");

  const renderNode = (obj: BoardObject) => {
    const isSelected = selectedIds.includes(obj.id);
    const isSingle = singleSelectedId === obj.id;
    const isEditing = editingId === obj.id;
    const isArrowStart = arrowStartId === obj.id;
    const isDiamond = obj.shapeKind === "diamond";
    const fill = obj.color || COLORS[obj.type];
    const strokeW = resolveStrokeWidth(obj);
    const strokeS = resolveStrokeStyle(obj);
    const strokeCol = obj.strokeColor || (obj.type === "frame" ? "#94A3B8" : "rgba(15,23,42,0.16)");
    const radius = resolveRadius(obj);
    const fontSize = resolveFontSize(obj);
    const fontFamily = resolveFontFamilyCss(obj);
    const textCol = resolveTextColor(obj, darkMode);
    const opacity = typeof obj.opacity === "number" ? obj.opacity : 1;
    const align = obj.type === "frame" ? "left" : obj.align || "center";
    const textDeco = [obj.underline ? "underline" : "", obj.strikethrough ? "line-through" : ""].filter(Boolean).join(" ");

    const anchorDots: { side: Side; cls: string }[] = [
      { side: "top", cls: "-top-2.5 left-1/2 -translate-x-1/2" },
      { side: "right", cls: "top-1/2 -right-2.5 -translate-y-1/2" },
      { side: "bottom", cls: "-bottom-2.5 left-1/2 -translate-x-1/2" },
      { side: "left", cls: "top-1/2 -left-2.5 -translate-y-1/2" },
    ];

    return (
      <div
        key={obj.id}
        onMouseDown={(e) => handleNodeMouseDown(e, obj)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (!canEdit || obj.locked || obj.type === "image") return;
          setSelectedIds([obj.id]);
          setEditingId(obj.id);
        }}
        onContextMenu={(e) => openContextMenu(e, obj.id)}
        style={{
          left: obj.x,
          top: obj.y,
          width: obj.w,
          height: obj.h,
          opacity,
          transform: obj.rotation ? `rotate(${obj.rotation}deg)` : undefined,
          backgroundColor: isDiamond || obj.type === "image" ? "transparent" : fill,
          borderRadius: isDiamond ? 0 : radius,
          borderStyle: isDiamond ? "none" : strokeS === "none" ? "none" : strokeS,
          borderWidth: isDiamond ? 0 : strokeW,
          borderColor: strokeCol,
        }}
        className={`group absolute flex overflow-hidden transition-shadow ${
          tool === "hand" || spaceHeld
            ? "cursor-grab"
            : tool === "arrow"
            ? "cursor-crosshair"
            : isEditing
            ? "cursor-text"
            : canEdit && !obj.locked
            ? "cursor-move"
            : "cursor-default"
        } ${obj.type === "frame" ? "items-start justify-start p-3" : obj.type === "image" ? "p-0" : "items-center justify-center p-3"} ${
          obj.type === "text" || obj.type === "image" || isDiamond ? "" : obj.type === "sticky" ? "shadow-md" : "shadow-sm"
        } ${isSelected || isArrowStart ? "ring-2 ring-indigo-500 ring-offset-0" : ""}`}
      >
        {isDiamond && (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none drop-shadow-sm"
          >
            <polygon
              points="50,2 98,50 50,98 2,50"
              fill={fill}
              stroke={strokeS === "none" ? "none" : strokeCol}
              strokeWidth={strokeW}
              vectorEffect="non-scaling-stroke"
              strokeDasharray={strokeS === "dashed" ? "6 4" : undefined}
            />
          </svg>
        )}

        {obj.locked && <Lock size={12} className="absolute top-1.5 right-1.5 text-slate-600 opacity-70 pointer-events-none z-20" />}

        {obj.type === "image" && obj.imageUrl ? (
          <img
            src={obj.imageUrl}
            alt={obj.text || "Board image"}
            draggable={false}
            className="relative z-10 w-full h-full object-contain pointer-events-none select-none"
          />
        ) : isEditing ? (
          <textarea
            autoFocus
            value={obj.text}
            onChange={(e) => patchObject(obj.id, { text: e.target.value })}
            onBlur={() => setEditingId(null)}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              fontFamily,
              fontSize,
              color: textCol,
              fontWeight: obj.bold ? 700 : 500,
              fontStyle: obj.italic ? "italic" : "normal",
              textDecoration: textDeco || "none",
              textAlign: align,
            }}
            className={`relative z-10 w-full h-full bg-transparent resize-none outline-none leading-snug ${
              obj.type === "frame" ? "uppercase tracking-wider" : ""
            }`}
          />
        ) : (
          <div
            style={{
              fontFamily,
              fontSize,
              color: textCol,
              fontWeight: obj.bold ? 700 : 500,
              fontStyle: obj.italic ? "italic" : "normal",
              textDecoration: textDeco || "none",
              textAlign: align,
            }}
            className={`relative z-10 w-full whitespace-pre-wrap break-words pointer-events-none leading-snug ${
              obj.type === "frame" ? "uppercase tracking-wider" : ""
            }`}
          >
            {obj.text}
          </div>
        )}

        {canEdit && !isEditing && !presentMode && obj.type !== "frame" && obj.type !== "text" &&
          anchorDots.map((dot) => (
            <button
              key={dot.side}
              type="button"
              onMouseDown={(e) => {
                e.stopPropagation();
                const start = getSideAnchor(obj, dot.side);
                setArrowPreview({ x1: start.x, y1: start.y, x2: start.x, y2: start.y });
                dragRef.current = {
                  mode: "arrow",
                  startX: e.clientX,
                  startY: e.clientY,
                  arrowFromId: obj.id,
                };
              }}
              title="Drag to connect arrow"
              className={`absolute w-3.5 h-3.5 rounded-full bg-indigo-500 border-2 border-white shadow opacity-0 group-hover:opacity-100 hover:scale-125 transition-opacity z-20 cursor-crosshair ${dot.cls}`}
            />
          ))}

        {isSingle && canEdit && !obj.locked && !presentMode && (
          <div
            onMouseDown={(e) => {
              e.stopPropagation();
              dragRef.current = {
                mode: "rotate",
                startX: e.clientX,
                startY: e.clientY,
                rotateTarget: { id: obj.id, cx: obj.x + obj.w / 2, cy: obj.y + obj.h / 2 },
              };
            }}
            className="absolute -top-8 left-1/2 -translate-x-1/2 flex flex-col items-center cursor-grab active:cursor-grabbing z-30"
            title="Drag to rotate (hold Shift for 15° snap)"
          >
            <span className="w-5 h-5 rounded-full bg-white border-2 border-indigo-600 shadow flex items-center justify-center text-indigo-600">
              <RotateCw size={10} />
            </span>
            <span className="w-px h-3 bg-indigo-500" />
          </div>
        )}

        {isSingle && canEdit && !obj.locked && !presentMode &&
          resizeHandles.map((rh) => (
            <div
              key={rh.h}
              onMouseDown={(e) => {
                e.stopPropagation();
                dragRef.current = {
                  mode: "resize",
                  startX: e.clientX,
                  startY: e.clientY,
                  resizeTarget: {
                    id: obj.id,
                    handle: rh.h,
                    origW: obj.w,
                    origH: obj.h,
                    origCX: obj.x + obj.w / 2,
                    origCY: obj.y + obj.h / 2,
                    origRot: obj.rotation || 0,
                  },
                };
              }}
              className={`absolute w-2.5 h-2.5 bg-white border-2 border-indigo-600 rounded-[2px] shadow z-30 ${rh.cls}`}
            />
          ))}
      </div>
    );
  };

  if (!authReady) {
    return (
      <div
        className={`min-h-screen w-screen flex items-center justify-center text-xs opacity-60 ${
          darkMode ? "bg-slate-950 text-slate-100" : "bg-[#F4F6FA] text-slate-800"
        }`}
      >
        Loading Mirro...
      </div>
    );
  }

  if (!boardId) {
    if (user && userToken) {
      return (
        <Dashboard
          user={user}
          userToken={userToken}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((v) => !v)}
          onOpenBoard={handleOpenBoard}
          onSignOut={handleSignOut}
        />
      );
    }
    return (
      <AuthScreen
        darkMode={darkMode}
        onAuthSuccess={handleAuthSuccess}
        onTryDemo={handleTryDemo}
        demoBusy={demoBusy}
        shareError={shareError}
      />
    );
  }

  return (
    <div
      className={`relative w-screen h-screen overflow-hidden select-none mirro-canvas-select transition-colors duration-200 ${
        darkMode ? "bg-slate-950 text-slate-100" : "bg-[#F4F6FA] text-slate-800"
      }`}
      onMouseDown={handleCanvasMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onContextMenu={(e) => openContextMenu(e, null)}
      onWheel={handleWheel}
      style={{
        backgroundImage: darkMode
          ? "radial-gradient(rgba(148,163,184,0.2) 1px, transparent 1px)"
          : "radial-gradient(#cbd5e1 1px, transparent 1px)",
        backgroundSize: `${24 * zoom}px ${24 * zoom}px`,
        backgroundPosition: `${pan.x}px ${pan.y}px`,
        cursor:
          tool === "hand" || spaceHeld
            ? "grab"
            : tool === "comment" || tool === "arrow" || tool === "pen" || tool === "highlighter" || tool === "eraser"
            ? "crosshair"
            : "default",
      }}
    >
      {/* Presentation Mode Exit Pill */}
      {presentMode && (
        <button
          onClick={() => setPresentMode(false)}
          className="fixed top-4 right-4 z-50 px-3.5 py-2 rounded-full bg-slate-900/85 text-white text-xs font-semibold shadow-lg hover:bg-slate-900 flex items-center gap-1.5 backdrop-blur"
        >
          <X size={14} /> Exit Presentation (Esc)
        </button>
      )}

      {/* Slim Canva / MS Word Fixed Top Header */}
      {!presentMode && (
        <header
          onMouseDown={(e) => e.stopPropagation()}
          className={`fixed top-0 left-0 right-0 z-40 h-12 px-3 border-b flex items-center justify-between gap-2 ${
            darkMode ? "bg-slate-900 border-slate-800 text-slate-100" : "bg-white border-slate-200 text-slate-800"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex items-center gap-1.5 font-extrabold tracking-tight text-sm pr-2 border-r border-slate-500/20 shrink-0">
              <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 inline-block" />
              Mirro
            </div>
            <input
              value={boardTitle}
              readOnly={!canEdit}
              onChange={(e) => updateBoardTitle(e.target.value)}
              className={`bg-transparent outline-none text-xs font-semibold w-40 truncate px-1.5 py-1 rounded ${
                canEdit ? "hover:bg-slate-500/10 focus:bg-slate-500/10" : "opacity-85 cursor-default"
              }`}
              title={canEdit ? "Rename board (synced)" : "Board title (read-only)"}
            />
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                status === "live"
                  ? darkMode
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-emerald-100 text-emerald-700"
                  : "bg-amber-500/20 text-amber-500"
              }`}
            >
              {status === "live" ? "● Live" : "● Offline"}
            </span>
            <div className="hidden md:flex items-center -space-x-1.5 shrink-0">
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
              <div className={`hidden lg:flex items-center gap-0.5 p-0.5 rounded-lg shrink-0 ${darkMode ? "bg-slate-800" : "bg-slate-100"}`}>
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

          <div className="flex items-center gap-1.5 shrink-0">
            {user && (
              <button
                onClick={handleBackToBoards}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium hover:border-indigo-400 transition ${
                  darkMode ? "border-slate-700 hover:bg-slate-800" : "border-slate-200 hover:bg-slate-50"
                }`}
                title="Back to Boards Dashboard"
              >
                <LayoutGrid size={13} />
                <span className="hidden sm:inline">Boards</span>
              </button>
            )}
            <button
              onClick={() => setShareOpen(true)}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium hover:border-indigo-400 transition ${
                darkMode ? "border-slate-700 hover:bg-slate-800" : "border-slate-200 hover:bg-slate-50"
              }`}
              title="Share & Members"
            >
              <Share2 size={13} />
              <span className="hidden sm:inline">Share</span>
            </button>
            {canEdit && (
              <button
                onClick={clearBoard}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition ${
                  darkMode
                    ? "border-slate-700 text-slate-300 hover:border-red-500/50 hover:text-red-400"
                    : "border-slate-200 text-slate-600 hover:border-red-500/40 hover:text-red-600"
                }`}
                title="Clear board (auto-saves snapshot)"
              >
                Clear
              </button>
            )}
            <button
              onClick={() => { setHistoryOpen(true); fetchVersions(); }}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium hover:border-indigo-400 transition ${
                darkMode ? "border-slate-700 hover:bg-slate-800" : "border-slate-200 hover:bg-slate-50"
              }`}
              title="Auto-saved Version History & Named Pins"
            >
              <History size={13} />
              <span className="hidden sm:inline">History</span>
            </button>

            <div className="relative">
              <button
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
                }}
                className={`relative p-1.5 rounded-lg border hover:border-indigo-400 transition ${
                  darkMode ? "border-slate-700" : "border-slate-200"
                }`}
                title="Notifications & @Mentions"
              >
                <Bell size={14} />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className={`absolute right-0 mt-2 w-72 rounded-2xl shadow-2xl border p-3 flex flex-col gap-2 z-50 ${panelClass}`}>
                  <div className="flex items-center justify-between border-b border-slate-500/20 pb-1.5">
                    <span className="text-xs font-bold">Notifications & @Mentions</span>
                    <button onClick={() => setNotifOpen(false)} className="opacity-50 hover:opacity-100"><X size={14} /></button>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="text-[11px] opacity-60 py-4 text-center">No mentions yet. Type <strong>@owner</strong> in a comment.</p>
                  ) : (
                    <div className="max-h-60 overflow-y-auto mirro-scroll flex flex-col gap-1.5">
                      {notifications.map((n) => (
                        <button
                          key={n.id}
                          onClick={() => {
                            const target = comments.find((c) => c.id === n.commentId);
                            if (target) {
                              setCommentDraftText(target.text);
                              setCommentDirty(false);
                            }
                            setCommentError(null);
                            setOpenCommentId(n.commentId);
                            setNotifOpen(false);
                          }}
                          className={`text-left p-2 rounded-xl border text-[11px] hover:border-indigo-500 ${darkMode ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-200"}`}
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
              onClick={() => { setCmdOpen(true); setCmdQuery(""); }}
              className={`flex items-center gap-0.5 px-2 py-1.5 rounded-lg border text-[11px] font-medium hover:border-indigo-400 transition ${
                darkMode ? "border-slate-700" : "border-slate-200"
              }`}
              title="Command Palette (Ctrl+K)"
            >
              <Command size={12} />K
            </button>
            <button
              onClick={() => { setPresentMode(true); setTimeout(zoomToFit, 50); }}
              className={`p-1.5 rounded-lg border hover:border-indigo-400 transition ${darkMode ? "border-slate-700" : "border-slate-200"}`}
              title="Presentation Mode"
            >
              <Play size={14} />
            </button>
            <button
              onClick={() => setDarkMode((v) => !v)}
              className={`p-1.5 rounded-lg border hover:border-indigo-400 transition ${darkMode ? "border-slate-700" : "border-slate-200"}`}
              title="Toggle Dark Mode"
            >
              {darkMode ? <Sun size={14} /> : <Moon size={14} />}
            </button>
            <button
              onClick={() => setAiOpen((v) => !v)}
              disabled={!canEdit}
              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg shadow font-semibold text-[11px] transition disabled:opacity-40"
            >
              <Sparkles size={13} />
              AI Studio
            </button>
          </div>
        </header>
      )}

      {/* Permanent Formatting Ribbon (Wired: onVoiceSticky) */}
      {!presentMode && (
        <StudioRibbon
          darkMode={darkMode}
          canEdit={canEdit}
          activeTool={tool}
          penColor={tool === "highlighter" ? highlighterColor : penColor}
          onChangePenColor={(hex) => {
            if (tool === "highlighter") setHighlighterColor(hex);
            else setPenColor(hex);
          }}
          selectedObjs={selectedObjs}
          snapToGrid={snapToGrid}
          onToggleGrid={() => setSnapToGrid((v) => !v)}
          onZoomToFit={zoomToFit}
          onPatchSelected={patchSelected}
          onAlign={alignSelected}
          onShiftLayer={shiftLayerBulk}
          onDuplicate={duplicateSelected}
          onDelete={() => deleteIds(selectedIds)}
          onVoiceSticky={handleVoiceSticky}
        />
      )}

      {/* Collapsible Left Studio Rail (Wired: onRunAiCritique & critiqueBusy) */}
      {!presentMode && (
        <StudioSidebar
          darkMode={darkMode}
          role={role}
          canEdit={canEdit}
          canComment={canComment}
          tool={tool}
          onSetTool={(t) => { setTool(t); setArrowStartId(null); }}
          activeTab={sidebarTab}
          onSetTab={setSidebarTab}
          objects={objects}
          selectedIds={selectedIds}
          onSelectLayer={(id, additive) =>
            setSelectedIds((prev) =>
              additive ? (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]) : [id]
            )
          }
          onToggleHidden={(id) => {
            const o = nodesById.get(id);
            if (o) patchObject(id, { hidden: !o.hidden });
          }}
          onToggleLock={(id) => {
            const o = nodesById.get(id);
            if (o) patchObject(id, { locked: !o.locked });
          }}
          onStepLayer={stepSingleLayer}
          onDeleteLayer={(id) => deleteIds([id])}
          onInsertObject={insertObjectAtCenter}
          onApplyTemplate={applyTemplate}
          onUndo={() => undoRef.current?.undo()}
          onRedo={() => undoRef.current?.redo()}
          onRunAiCritique={() => void runAiTask("critique")}
          critiqueBusy={critiqueBusy}
        />
      )}

      {/* Tool Helper Banners */}
      {tool === "arrow" && !presentMode && (
        <div className="fixed top-28 left-1/2 -translate-x-1/2 z-40 bg-indigo-600 text-white px-4 py-1.5 rounded-full shadow-lg text-xs font-medium pointer-events-none">
          {arrowStartId
            ? "Click destination node to connect arrow (Esc to cancel)"
            : "Click starting node, OR just hover any node and drag its blue edge dot"}
        </div>
      )}
      {(tool === "pen" || tool === "highlighter" || tool === "eraser") && !presentMode && (
        <div className="fixed top-28 left-1/2 -translate-x-1/2 z-40 bg-slate-900/90 text-white px-4 py-1.5 rounded-full shadow-lg text-xs font-medium pointer-events-none">
          {tool === "pen"
            ? "Freehand Pen active — drag on canvas to sketch (Esc or V to exit)"
            : tool === "highlighter"
            ? "Highlighter active — drag over notes or diagrams (Esc, V, or Shift+H to exit)"
            : "Partial Eraser active — drag across strokes to carve segments or click objects"}
        </div>
      )}

      {/* Connector Label Editor */}
      {editingConnectorId && canEdit && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className={`fixed bottom-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1.5 px-3 py-2 rounded-xl border shadow-xl ${panelClass}`}
        >
          <input
            autoFocus
            value={connectorLabelDraft}
            onChange={(e) => setConnectorLabelDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                patchObject(editingConnectorId, { label: connectorLabelDraft.trim() });
                setEditingConnectorId(null);
              } else if (e.key === "Escape") {
                setEditingConnectorId(null);
              }
            }}
            placeholder="Connector label (e.g. REST, JWT)"
            className="text-xs bg-transparent outline-none w-48"
          />
          <button
            onClick={() => {
              patchObject(editingConnectorId, { label: connectorLabelDraft.trim() });
              setEditingConnectorId(null);
            }}
            className="px-2 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold"
          >
            Save
          </button>
        </div>
      )}

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className={`fixed z-50 w-48 rounded-xl shadow-2xl border p-1.5 flex flex-col gap-0.5 text-xs ${panelClass}`}
        >
          {contextMenu.targetId ? (
            <>
              <button onClick={() => { copySelected(); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left">
                <Copy size={13} /> Copy <span className="ml-auto opacity-50 text-[10px]">Ctrl+C</span>
              </button>
              {canEdit && (
                <>
                  <button onClick={() => { duplicateSelected(); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left">
                    <Plus size={13} /> Duplicate <span className="ml-auto opacity-50 text-[10px]">Ctrl+D</span>
                  </button>
                  {selectedIds.length >= 2 && (
                    <button onClick={() => { groupSelected(); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left">
                      <Layers size={13} /> Group <span className="ml-auto opacity-50 text-[10px]">Ctrl+G</span>
                    </button>
                  )}
                  {selectedIds.some((id) => Boolean(nodesById.get(id)?.groupId)) && (
                    <button onClick={() => { ungroupSelected(); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left">
                      <Layers size={13} /> Ungroup <span className="ml-auto opacity-50 text-[10px]">⇧G</span>
                    </button>
                  )}
                  <button onClick={() => { shiftLayerBulk("front"); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left">
                    <ArrowUp size={13} /> Bring to Front
                  </button>
                  <button onClick={() => { shiftLayerBulk("back"); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left">
                    <ArrowDown size={13} /> Send to Back
                  </button>
                  <div className="h-px bg-slate-500/20 my-0.5" />
                  <button
                    onClick={() => {
                      const o = nodesById.get(contextMenu.targetId!);
                      if (o) patchSelected({ locked: !o.locked });
                      setContextMenu(null);
                    }}
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left"
                  >
                    {nodesById.get(contextMenu.targetId)?.locked ? <Unlock size={13} /> : <Lock size={13} />}
                    {nodesById.get(contextMenu.targetId)?.locked ? "Unlock" : "Lock"}
                  </button>
                  <button onClick={() => { patchSelected({ hidden: true }); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left">
                    <EyeOff size={13} /> Hide Layer
                  </button>
                  <button onClick={() => { deleteIds(selectedIds); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-red-500 hover:bg-red-500/15 text-left">
                    <Trash2 size={13} /> Delete <span className="ml-auto opacity-50 text-[10px]">Del</span>
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              {canEdit && (
                <>
                  <button
                    onClick={() => {
                      void pasteImageFromClipboard().then((handled) => {
                        if (!handled) pasteClipboard();
                      });
                      setContextMenu(null);
                    }}
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left"
                  >
                    <Clipboard size={13} /> Paste <span className="ml-auto opacity-50 text-[10px]">Ctrl+V</span>
                  </button>
                  <button onClick={() => { insertObjectAtCenter({ type: "sticky", w: 180, h: 160, text: "New note", color: "#FEF08A", align: "left" }); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left">
                    <Plus size={13} /> Add Sticky Note
                  </button>
                </>
              )}
              <button onClick={() => { setSelectedIds(allVisibleBoxes.map((o) => o.id)); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left">
                Select All <span className="ml-auto opacity-50 text-[10px]">Ctrl+A</span>
              </button>
              <button onClick={() => { zoomToFit(); setContextMenu(null); }} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white text-left">
                <Maximize2 size={13} /> Zoom to Fit
              </button>
            </>
          )}
        </div>
      )}

      {/* Version History Modal */}
      {historyOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4" onMouseDown={() => setHistoryOpen(false)}>
          <div onMouseDown={(e) => e.stopPropagation()} className={`w-full max-w-md rounded-2xl shadow-2xl border p-5 flex flex-col gap-3 ${panelClass}`}>
            <div className="flex items-center justify-between border-b border-slate-500/20 pb-2">
              <div className="flex items-center gap-2 font-bold text-base">
                <History size={16} className="text-indigo-500" /> Version History
              </div>
              <button onClick={() => setHistoryOpen(false)} className="opacity-50 hover:opacity-100"><X size={18} /></button>
            </div>
            {canEdit && (
              <div className="flex flex-col gap-2">
                <div className="flex gap-1.5">
                  <input
                    value={versionName}
                    onChange={(e) => setVersionName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && createCheckpoint()}
                    placeholder="Name this version (e.g. Before Demo)"
                    className={`flex-1 px-2.5 py-1.5 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${darkMode ? "bg-slate-800 border-slate-600" : "bg-white border-slate-300"}`}
                  />
                  <button type="button" onClick={() => createCheckpoint()} className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">
                    + Pin
                  </button>
                </div>
                <div className="flex items-center justify-between text-[11px] opacity-65">
                  <span>Auto-saves every 20 edits, 2 min, or before AI/Clear</span>
                  <button type="button" onClick={clearAllHistory} disabled={versions.length === 0} className="text-red-500 hover:underline font-semibold disabled:opacity-35">
                    Clear All
                  </button>
                </div>
              </div>
            )}
            {versions.length === 0 ? (
              <p className="text-xs opacity-60 py-6 text-center">No snapshots yet. Changes auto-save automatically.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto mirro-scroll flex flex-col gap-2">
                {versions.map((v) => (
                  <div key={v.id} className={`flex items-center justify-between p-3 rounded-xl border ${darkMode ? "bg-slate-800/80 border-slate-700" : "bg-slate-50 border-slate-200"}`}>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{v.label}</div>
                      <div className="text-[10px] opacity-60">{new Date(v.createdAt).toLocaleString()} · {v.objectCount} objs</div>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-1.5 ml-3">
                        <button type="button" onClick={(e) => { e.stopPropagation(); restoreVersion(v.id); }} className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-medium">
                          Restore
                        </button>
                        <button type="button" onClick={(e) => { e.stopPropagation(); deleteVersion(v.id); }} className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/15" title="Delete snapshot">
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

      {/* Command Palette (Ctrl+K) */}
      {cmdOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-start justify-center pt-28" onMouseDown={() => setCmdOpen(false)}>
          <div onMouseDown={(e) => e.stopPropagation()} className={`w-full max-w-md rounded-2xl shadow-2xl border overflow-hidden ${panelClass}`}>
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-500/20">
              <Command size={16} className="opacity-60" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Type a command or AI action..."
                className="w-full bg-transparent outline-none text-sm"
              />
              <button onClick={() => setCmdOpen(false)} className="opacity-50 hover:opacity-100"><X size={16} /></button>
            </div>
            <div className="max-h-72 overflow-y-auto mirro-scroll p-1.5">
              {commands.map((c) => (
                <button
                  key={c.id}
                  onClick={() => { c.action(); setCmdOpen(false); }}
                  className="w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-indigo-600 hover:text-white transition"
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Streamlined AI Facilitator Studio Drawer */}
      {aiOpen && canEdit && !presentMode && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className={`mirro-ai-drawer fixed top-[104px] right-3 bottom-16 z-30 w-80 max-w-[calc(100vw-2rem)] backdrop-blur-md rounded-2xl shadow-2xl border p-3.5 flex flex-col gap-2.5 overflow-y-auto mirro-scroll ${panelClass}`}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-500/20 pb-2 gap-1.5">
            <div className="flex items-center gap-1.5 font-bold text-sm min-w-0">
              <Sparkles size={15} className="text-indigo-500 shrink-0" />
              <span className="truncate">AI Studio</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={undoLastAiRun}
                disabled={aiUndoStack.length === 0}
                className="flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-500/30 text-[10px] font-semibold hover:bg-indigo-500/15 disabled:opacity-35"
                title={
                  aiUndoStack[0]
                    ? `Undo ${aiUndoStack[0].task} (+${aiUndoStack[0].addedCount}/-${aiUndoStack[0].removedCount})`
                    : "No AI runs to undo"
                }
              >
                <Undo2 size={11} /> Undo ({aiUndoStack.length})
              </button>
              <button onClick={() => setAiOpen(false)} className="opacity-50 hover:opacity-100 p-0.5">
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Multi-line Prompt + Primary Generate */}
          <div className="relative flex flex-col gap-1.5">
            <textarea
              rows={3}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void runAiTask("diagram");
                }
              }}
              placeholder="Describe a diagram or workflow (Enter to generate, Shift+Enter for newline)"
              className={`w-full pr-10 px-2.5 py-2 rounded-xl border text-xs resize-none outline-none focus:ring-2 focus:ring-indigo-500 ${
                darkMode ? "bg-slate-800 border-slate-700" : "bg-white border-slate-300"
              }`}
            />
            <button
              type="button"
              onClick={() => void runAiTask("diagram")}
              className="absolute bottom-2 right-2 p-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white shadow"
              title="Generate diagram"
            >
              <Send size={13} />
            </button>
          </div>

          {/* Compact Presets + Secondary Layout */}
          <div className="flex items-center gap-1.5">
            <div className="flex flex-wrap gap-1 flex-1">
              {[
                { label: "SaaS", prompt: "Browser -> CDN -> API Gateway -> Redis -> Postgres" },
                { label: "ML", prompt: "Data Ingest -> Feature Store -> Train -> Eval -> Deploy" },
                { label: "Auth", prompt: "User -> Login -> JWT Issuer -> RBAC Middleware -> API" },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => {
                    setAiPrompt(chip.prompt);
                    void runAiTask("diagram", chip.prompt);
                  }}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-medium border hover:border-indigo-500 ${
                    darkMode ? "bg-slate-800 border-slate-700" : "bg-slate-100 border-slate-200"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => autoLayoutBoard(layoutPreset)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium shrink-0 ${
                darkMode ? "border-slate-700 hover:bg-slate-800" : "border-slate-300 hover:bg-slate-100"
              }`}
            >
              <Wand2 size={12} /> Layout
            </button>
          </div>

          {/* Quick AI Actions */}
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => void runAiTask("cluster")}
              className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl text-xs font-medium border ${
                darkMode ? "bg-slate-800/80 border-slate-700 hover:bg-slate-800" : "bg-slate-50 border-slate-200 hover:bg-slate-100"
              }`}
            >
              <Layers size={13} className="text-indigo-500" /> Cluster
            </button>
            <button
              type="button"
              onClick={() => void runAiTask("summary")}
              className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl text-xs font-medium border ${
                darkMode ? "bg-slate-800/80 border-slate-700 hover:bg-slate-800" : "bg-slate-50 border-slate-200 hover:bg-slate-100"
              }`}
            >
              <FileText size={13} className="text-indigo-500" /> Summary
            </button>
            <button
              type="button"
              disabled={critiqueBusy}
              onClick={() => void runAiTask("critique")}
              className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl text-xs font-medium border disabled:opacity-40 ${
                darkMode ? "bg-slate-800/80 border-slate-700 hover:bg-slate-800" : "bg-slate-50 border-slate-200 hover:bg-slate-100"
              }`}
            >
              <Sparkles size={13} className="text-violet-500" /> Critique
            </button>
          </div>

          {/* Collapsible Options (Collapsed by default) */}
          <div className="border border-slate-500/20 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setAiOptionsOpen((v) => !v)}
              className="w-full px-2.5 py-1.5 text-[11px] font-semibold flex items-center justify-between opacity-80 hover:opacity-100"
            >
              <span>Options · {aiMode} · {layoutPreset}</span>
              <span>{aiOptionsOpen ? "▴" : "▾"}</span>
            </button>
            {aiOptionsOpen && (
              <div className="px-2.5 pb-2.5 pt-1 flex flex-col gap-2 border-t border-slate-500/15 text-[11px]">
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={aiMode}
                    onChange={(e) => setAiMode(e.target.value as AiMode)}
                    className={`px-2 py-1 rounded-lg border outline-none ${darkMode ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-200"}`}
                  >
                    <option value="architecture">Architecture</option>
                    <option value="sequence">Sequence / API</option>
                    <option value="retro">Sprint Retro</option>
                    <option value="risk">Risk Audit</option>
                    <option value="actions">Action Items</option>
                  </select>
                  <select
                    value={aiScope}
                    onChange={(e) => setAiScope(e.target.value as AiScope)}
                    className={`px-2 py-1 rounded-lg border outline-none ${darkMode ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-200"}`}
                  >
                    <option value="board">Whole Board</option>
                    <option value="selected">Selected ({selectedIds.length})</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={layoutPreset}
                    onChange={(e) => setLayoutPreset(e.target.value as LayoutPreset)}
                    className={`px-2 py-1 rounded-lg border outline-none ${darkMode ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-200"}`}
                  >
                    <option value="auto">Grid</option>
                    <option value="horizontal">Pipeline</option>
                    <option value="swimlanes">Swimlanes</option>
                    <option value="radial">Radial</option>
                  </select>
                  <select
                    value={connectorRouting}
                    onChange={(e) => setConnectorRouting(e.target.value as ConnectorRouting)}
                    className={`px-2 py-1 rounded-lg border outline-none ${darkMode ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-200"}`}
                  >
                    <option value="curved">Curved edges</option>
                    <option value="orthogonal">Orthogonal</option>
                  </select>
                </div>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replacePreviousAiDiagram}
                    onChange={(e) => setReplacePreviousAiDiagram(e.target.checked)}
                    className="accent-indigo-600 rounded"
                  />
                  Replace previous AI diagram
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checkpointBeforeAi}
                    onChange={(e) => setCheckpointBeforeAi(e.target.checked)}
                    className="accent-indigo-600 rounded"
                  />
                  Save checkpoint before AI edits
                </label>
              </div>
            )}
          </div>

          {/* Job Progress + Cancel/Retry */}
          {aiJob && (
            <div className="bg-slate-500/10 border border-slate-500/20 rounded-xl p-2 flex flex-col gap-1">
              <div className="flex justify-between items-center text-[11px] font-semibold gap-2">
                <span className="truncate">{aiJob.message}</span>
                <span className="shrink-0">{aiJob.progress}%</span>
              </div>
              <div className="w-full h-1.5 bg-slate-500/20 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${aiJob.status === "error" ? "bg-red-500" : "bg-indigo-500"}`}
                  style={{ width: `${aiJob.progress}%` }}
                />
              </div>
              {(aiJob.status === "queued" || aiJob.status === "running" || aiJob.status === "error") && (
                <div className="flex justify-end gap-2">
                  {(aiJob.status === "queued" || aiJob.status === "running") && (
                    <button type="button" onClick={cancelAiJob} className="text-[10px] font-semibold text-amber-500 hover:underline">
                      Cancel
                    </button>
                  )}
                  {aiJob.status === "error" && lastAiRequest && (
                    <button
                      type="button"
                      onClick={() => void runAiTask(lastAiRequest.task, lastAiRequest.prompt)}
                      className="text-[10px] font-semibold text-indigo-400 hover:underline"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Structured Summary Card */}
          {aiSummary && (
            <div
              className={`rounded-xl border p-2.5 flex flex-col gap-1.5 text-[11px] ${
                darkMode ? "bg-slate-800/80 border-slate-700" : "bg-indigo-50/60 border-indigo-200"
              }`}
            >
              <div className="flex items-center justify-between font-bold">
                <span className="truncate">{aiSummary.title}</span>
                <span className="text-[10px] opacity-60">{aiSummary.createdAt}</span>
              </div>
              <ul className="list-disc pl-4 space-y-0.5 opacity-90">
                {aiSummary.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={insertSummaryAsSticky}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-semibold"
                >
                  <SquarePen size={11} /> Insert Sticky
                </button>
                <button
                  type="button"
                  onClick={copySummaryToClipboard}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-500/30 hover:bg-slate-500/10 text-[10px] font-semibold"
                >
                  <Copy size={11} /> Copy
                </button>
              </div>
            </div>
          )}

          {/* Collapsible Execution Log */}
          <div className="mt-auto border-t border-slate-500/20 pt-2">
            <button
              type="button"
              onClick={() => setAiLogOpen((v) => !v)}
              className="w-full flex items-center justify-between text-[10px] font-bold uppercase tracking-wider opacity-60 hover:opacity-100"
            >
              <span>Log · {aiLogs[0]?.text.slice(0, 28) || "Ready"}</span>
              <span>{aiLogOpen ? "▾" : "▴"}</span>
            </button>
            {aiLogOpen && (
              <div className="mt-1.5 max-h-36 overflow-y-auto mirro-scroll flex flex-col gap-1">
                {aiLogs.map((log) => (
                  <div
                    key={log.id}
                    className={`text-[11px] p-1.5 rounded-lg border ${
                      log.kind === "done"
                        ? "border-emerald-500/30 bg-emerald-500/10"
                        : log.kind === "error"
                        ? "border-red-500/30 bg-red-500/10"
                        : "border-slate-500/20 bg-slate-500/5"
                    }`}
                  >
                    <span className="opacity-75 font-mono mr-1.5">{log.time}</span>
                    <span>{log.text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Interactive Minimap */}
      {!presentMode && (
        <div
          onMouseDown={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const worldX = (e.clientX - rect.left) / minimap.scale + minimap.minX;
            const worldY = (e.clientY - rect.top) / minimap.scale + minimap.minY;
            setPan({ x: Math.round(window.innerWidth / 2 - worldX * zoom), y: Math.round(window.innerHeight / 2 - worldY * zoom) });
          }}
          className={`fixed bottom-4 z-20 rounded-xl border shadow-lg backdrop-blur-md overflow-hidden cursor-pointer transition-all ${panelClass}`}
          style={{ left: minimapLeft, width: minimap.W, height: minimap.H }}
          title="Click minimap to jump"
        >
          {allVisibleBoxes.map((o) => (
            <div
              key={o.id}
              style={{
                left: (o.x - minimap.minX) * minimap.scale,
                top: (o.y - minimap.minY) * minimap.scale,
                width: Math.max(3, o.w * minimap.scale),
                height: Math.max(2, o.h * minimap.scale),
                backgroundColor: o.color && o.color !== "transparent" ? o.color : COLORS[o.type],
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
      )}

      {/* Bottom-Right Zoom & Export Bar */}
      {!presentMode && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className={`fixed bottom-4 right-4 z-20 flex items-center gap-1.5 backdrop-blur-md px-2.5 py-1.5 rounded-2xl shadow-lg border text-xs font-medium ${panelClass}`}
        >
          <button onClick={() => setZoom((z) => Math.max(0.25, z - 0.1))} className="p-1 rounded-lg hover:bg-indigo-500/15"><ZoomOut size={14} /></button>
          <span className="w-10 text-center text-[11px]">{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom((z) => Math.min(3, z + 0.1))} className="p-1 rounded-lg hover:bg-indigo-500/15"><ZoomIn size={14} /></button>
          <button onClick={zoomToFit} className="p-1 rounded-lg hover:bg-indigo-500/15" title="Zoom to fit (0)"><Maximize2 size={13} /></button>
          <div className="h-4 w-px bg-slate-500/20 mx-0.5" />
          <div className="relative">
            <button onClick={() => setExportOpen((v) => !v)} className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-indigo-500/15 text-[11px]">
              <Download size={13} /> Export
            </button>
            {exportOpen && (
              <div className={`absolute right-0 bottom-10 w-40 rounded-xl shadow-2xl border p-1.5 flex flex-col gap-0.5 z-50 ${panelClass}`}>
                <button onClick={exportBoardPng} className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-indigo-600 hover:text-white">Export as PNG</button>
                <button onClick={exportBoardSvg} className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-indigo-600 hover:text-white">Export as SVG</button>
                <button onClick={exportBoardPdf} className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-indigo-600 hover:text-white">Export as PDF</button>
                <div className="h-px bg-slate-500/20 my-0.5" />
                <button onClick={() => { exportBoardJson(); setExportOpen(false); }} className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-indigo-600 hover:text-white">Export as JSON</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Infinite Canvas World Layer */}
      <div className="absolute top-0 left-0 origin-top-left pointer-events-none" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
        {/* Layer 1: Frames */}
        <div className="pointer-events-auto">{visibleFrames.map(renderNode)}</div>

        {/* Layer 2: Dynamic SVG Connectors + Freehand Strokes + Live Preview + Alignment Guides */}
        <svg className="absolute top-0 left-0 overflow-visible pointer-events-none" width={1} height={1}>
          <defs>
            <marker id="mirro-arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto">
              <path d="M0,0 L0,6 L9,3 z" fill={darkMode ? "#94a3b8" : "#475569"} />
            </marker>
            <marker id="mirro-arrow-sel" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto">
              <path d="M0,0 L0,6 L9,3 z" fill="#6366F1" />
            </marker>
          </defs>
          {visibleConnectors.map((c) => {
            const isSel = selectedIds.includes(c.id);
            const col = isSel ? "#6366F1" : c.strokeColor || (darkMode ? "#94a3b8" : "#475569");
            const sw = isSel ? Math.max(3, c.strokeWidth || 2.5) : c.strokeWidth || 2.5;
            const dash = c.strokeStyle === "dashed" ? "7 5" : undefined;

            let d = "";
            let mx = 0;
            let my = 0;
            if (c.fromId && c.toId) {
              const a = nodesById.get(c.fromId);
              const b = nodesById.get(c.toId);
              if (!a || !b || a.hidden || b.hidden) return null;
              const start = getEdgeAnchor(a, b.x + b.w / 2, b.y + b.h / 2);
              const end = getEdgeAnchor(b, a.x + a.w / 2, a.y + a.h / 2);
              mx = (start.x + end.x) / 2;
              my = (start.y + end.y) / 2;
              d = buildConnectorPath(start.x, start.y, end.x, end.y);
            } else {
              const y = c.y + (c.h || 4) / 2;
              mx = c.x + Math.max(12, c.w) / 2;
              my = y;
              d = `M ${c.x} ${y} L ${c.x + Math.max(12, c.w)} ${y}`;
            }

            const labelText = (c.label || c.text || "").trim();

            return (
              <g key={c.id}>
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={16}
                  className="pointer-events-auto cursor-pointer"
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    if (tool === "eraser" && canEdit && !c.locked) {
                      deleteIds([c.id]);
                      return;
                    }
                    setSelectedIds([c.id]);
                    setEditingId(null);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (!canEdit) return;
                    setEditingConnectorId(c.id);
                    setConnectorLabelDraft(labelText);
                  }}
                  onContextMenu={(e) => openContextMenu(e, c.id)}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={col}
                  strokeWidth={sw}
                  strokeDasharray={dash}
                  markerEnd={isSel ? "url(#mirro-arrow-sel)" : "url(#mirro-arrow)"}
                />
                {labelText && (
                  <g
                    className="pointer-events-auto cursor-pointer"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (!canEdit) return;
                      setEditingConnectorId(c.id);
                      setConnectorLabelDraft(labelText);
                    }}
                  >
                    <rect
                      x={mx - 38}
                      y={my - 11}
                      width={76}
                      height={22}
                      rx={6}
                      fill={darkMode ? "#0F172A" : "#FFFFFF"}
                      stroke={col}
                      strokeWidth={1}
                    />
                    <text
                      x={mx}
                      y={my + 1}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize={11}
                      fill={darkMode ? "#E2E8F0" : "#0F172A"}
                    >
                      {labelText}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {visibleStrokes.map((s) => {
            if (!s.points?.length) return null;
            const isSel = selectedIds.includes(s.id);
            const opacity = typeof s.opacity === "number" ? s.opacity : s.isHighlighter ? HIGHLIGHTER_OPACITY : 1;
            return (
              <path
                key={s.id}
                d={pointsToSvgPath(s.points)}
                fill="none"
                stroke={isSel ? "#6366F1" : s.strokeColor || (s.isHighlighter ? HIGHLIGHTER_COLOR : "#0F172A")}
                strokeWidth={resolveStrokeWidth(s)}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={opacity}
                className="pointer-events-auto cursor-pointer"
                onMouseDown={(e) => {
                  e.stopPropagation();
                  if (tool === "eraser" && canEdit) {
                    dragRef.current = { mode: "erase", startX: e.clientX, startY: e.clientY };
                    eraseAtWorldPoint(toWorld(e.clientX, e.clientY), s.id);
                    return;
                  }
                  setSelectedIds([s.id]);
                }}
              />
            );
          })}

          {draftStroke && (
            <path
              d={pointsToSvgPath(draftStroke.points)}
              fill="none"
              stroke={draftStroke.color}
              strokeWidth={draftStroke.width}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={draftStroke.isHighlighter ? HIGHLIGHTER_OPACITY : 1}
            />
          )}

          {arrowPreview && (
            <path
              d={buildConnectorPath(arrowPreview.x1, arrowPreview.y1, arrowPreview.x2, arrowPreview.y2)}
              fill="none"
              stroke="#6366F1"
              strokeWidth={2.5}
              strokeDasharray="6 4"
              markerEnd="url(#mirro-arrow-sel)"
            />
          )}

          {guides.map((g, i) =>
            g.axis === "x" ? (
              <line key={i} x1={g.pos} y1={g.from} x2={g.pos} y2={g.to} stroke="#EC4899" strokeWidth={1.25 / zoom} strokeDasharray={`${4 / zoom} ${3 / zoom}`} />
            ) : (
              <line key={i} x1={g.from} y1={g.pos} x2={g.to} y2={g.pos} stroke="#EC4899" strokeWidth={1.25 / zoom} strokeDasharray={`${4 / zoom} ${3 / zoom}`} />
            )
          )}
        </svg>

        {/* Layer 3: Shapes, Stickies, Text, Images */}
        <div className="pointer-events-auto">{visibleNodes.map(renderNode)}</div>

        {/* Marquee Multi-Select Box */}
        {marquee && (
          <div
            style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
            className="absolute border-2 border-indigo-500 bg-indigo-500/12 rounded-[2px] pointer-events-none z-40"
          />
        )}

        {/* Anchored Comment Pins */}
        <div className="pointer-events-auto">
          {comments.map((pin) => (
            <div key={pin.id} style={{ left: pin.x, top: pin.y }} className="absolute z-30" onMouseDown={(e) => e.stopPropagation()}>
              <button
                onClick={() => {
                  const nextId = openCommentId === pin.id ? null : pin.id;
                  setOpenCommentId(nextId);
                  setCommentError(null);
                  setCommentDirty(false);
                  if (nextId) setCommentDraftText(pin.text);
                }}
                className={`w-7 h-7 rounded-full rounded-bl-none flex items-center justify-center text-white shadow-md ring-2 ring-white hover:scale-110 transition ${
                  pin.resolved ? "opacity-75" : ""
                }`}
                style={{ backgroundColor: pin.resolved ? "#10B981" : pin.color }}
                title={`${pin.resolved ? "[Resolved] " : ""}Comment by ${pin.author}`}
              >
                {pin.resolved ? <Check size={13} /> : <MessageSquare size={13} />}
              </button>
              {openCommentId === pin.id && (
                <div className={`mt-1 w-64 rounded-xl shadow-xl border p-2.5 flex flex-col gap-2 ${panelClass}`}>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold opacity-80">
                    <span className="truncate">{pin.author}</span>
                    {canComment && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          disabled={commentBusy}
                          onClick={() => toggleResolveComment(pin)}
                          className="flex items-center gap-1 text-emerald-500 hover:underline disabled:opacity-50"
                        >
                          <Check size={12} /> {pin.resolved ? "Reopen" : "Resolve"}
                        </button>
                        <button
                          disabled={commentBusy}
                          onClick={() => deleteCommentPin(pin)}
                          className="p-0.5 text-red-500 hover:bg-red-500/15 rounded disabled:opacity-50"
                          title="Delete comment"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                  <textarea
                    autoFocus={canComment}
                    readOnly={!canComment}
                    value={canEdit || !canComment ? pin.text : commentDraftText}
                    onChange={(e) => {
                      if (canEdit) {
                        const yc = docRef.current?.getMap<CommentPin>("comments");
                        const cur = yc?.get(pin.id);
                        if (cur && yc) docRef.current?.transact(() => yc.set(pin.id, { ...cur, text: e.target.value }));
                      } else if (canComment) {
                        setCommentDraftText(e.target.value);
                        setCommentDirty(true);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (!canEdit && canComment && (e.ctrlKey || e.metaKey) && e.key === "Enter") {
                        e.preventDefault();
                        void saveCommentText(pin);
                      }
                    }}
                    placeholder={canComment ? "Write a comment (try @owner)..." : "Read-only"}
                    rows={3}
                    className={`w-full text-xs border rounded-lg p-1.5 outline-none focus:ring-2 focus:ring-indigo-500 resize-none ${
                      pin.resolved ? "line-through opacity-70" : ""
                    } ${darkMode ? "bg-slate-800 border-slate-600" : "bg-slate-50 border-slate-200"}`}
                  />
                  {commentError && <div className="text-[10px] text-red-500">{commentError}</div>}
                  {!canEdit && canComment && (
                    <div className="flex justify-end">
                      <button
                        disabled={commentBusy || !commentDraftText.trim() || commentDraftText.trim() === pin.text.trim()}
                        onClick={() => void saveCommentText(pin)}
                        className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold disabled:opacity-40"
                      >
                        {commentBusy ? "Saving..." : "Save"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}

          {/* Draft Comment Composer */}
          {draftComment && (
            <div style={{ left: draftComment.x, top: draftComment.y }} className="absolute z-40" onMouseDown={(e) => e.stopPropagation()}>
              <div
                className="w-7 h-7 rounded-full rounded-bl-none flex items-center justify-center text-white shadow-md ring-2 ring-white"
                style={{ backgroundColor: meRef.current.color }}
              >
                <MessageSquare size={13} />
              </div>
              <div className={`mt-1 w-64 rounded-xl shadow-xl border p-2.5 flex flex-col gap-2 ${panelClass}`}>
                <div className="flex items-center justify-between text-[11px] font-semibold opacity-80">
                  <span>New comment ({meRef.current.name})</span>
                  <button
                    onClick={() => { setDraftComment(null); setCommentError(null); }}
                    className="opacity-60 hover:opacity-100"
                    title="Cancel"
                  >
                    <X size={13} />
                  </button>
                </div>
                <textarea
                  autoFocus
                  value={draftComment.text}
                  onChange={(e) => setDraftComment((prev) => (prev ? { ...prev, text: e.target.value } : null))}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault();
                      void submitDraftComment();
                    }
                  }}
                  placeholder="Write a comment (try @owner)..."
                  rows={3}
                  className={`w-full text-xs border rounded-lg p-1.5 outline-none focus:ring-2 focus:ring-indigo-500 resize-none ${darkMode ? "bg-slate-800 border-slate-600" : "bg-slate-50 border-slate-200"}`}
                />
                {commentError && <div className="text-[10px] text-red-500">{commentError}</div>}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] opacity-50">Ctrl+Enter to post</span>
                  <button
                    disabled={commentBusy || !draftComment.text.trim()}
                    onClick={() => void submitDraftComment()}
                    className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold disabled:opacity-40"
                  >
                    {commentBusy ? "Posting..." : "Post"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Live Remote Cursors */}
        {activePeers.map((c) => (
          <div key={c.userId} style={{ left: c.x, top: c.y }} className="absolute z-40 pointer-events-none transition-all duration-75">
            <MousePointer2 size={18} fill={c.color} color="#FFFFFF" className="-ml-0.5 -mt-0.5 drop-shadow" />
            <span className="ml-3 -mt-1 inline-block px-1.5 py-0.5 rounded-full text-[10px] font-semibold text-white whitespace-nowrap shadow" style={{ backgroundColor: c.color }}>
              {c.name}
            </span>
          </div>
        ))}
      </div>

      {shareOpen && (
        <ShareModal
          boardId={boardId}
          token={token}
          role={role}
          darkMode={darkMode}
          onClose={() => setShareOpen(false)}
        />
      )}
    </div>
  );
}