import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import http from "http";
import cors from "cors";
import { WebSocketServer, WebSocket } from "ws";
import * as Y from "yjs";
import jwt from "jsonwebtoken";
import { v4 as uuidv4 } from "uuid";
import { clusterStickies, textToDiagram, summarizeBoard, BoardObject } from "./ai";

const PORT = Number(process.env.PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret";
const ENABLE_EVAL_HOOKS = process.env.ENABLE_EVAL_HOOKS === "true";
const LLM_ENABLED = Boolean(
  process.env.LLM_API_URL && process.env.LLM_API_KEY && process.env.LLM_MODEL
);

type Role = "owner" | "editor" | "commenter" | "viewer";
type ObjectType = "sticky" | "rect" | "ellipse" | "text" | "connector" | "frame";

interface AuthPayload {
  userId: string;
  boardId: string;
  role: Role;
  name: string;
}

interface VersionSnapshot {
  id: string;
  label: string;
  createdAt: number;
  objectCount: number;
  update: Uint8Array;
}

interface BoardRoom {
  doc: Y.Doc;
  clients: Set<WebSocket>;
  members: Map<string, Role>;
}

const rooms = new Map<string, BoardRoom>();
const boardVersions = new Map<string, VersionSnapshot[]>();
const boardUpdateCounts = new Map<string, number>();

function toVersionMeta(s: VersionSnapshot) {
  return {
    id: s.id,
    label: s.label,
    createdAt: s.createdAt,
    objectCount: s.objectCount,
  };
}

function createSnapshot(boardId: string, doc: Y.Doc, label = "Auto-save"): VersionSnapshot {
  const list = boardVersions.get(boardId) || [];
  const objCount = doc.getMap("objects").size;
  const snapshot: VersionSnapshot = {
    id: uuidv4(),
    label,
    createdAt: Date.now(),
    objectCount: objCount,
    update: Y.encodeStateAsUpdate(doc),
  };
  list.unshift(snapshot);
  boardVersions.set(boardId, list.slice(0, 30));
  boardUpdateCounts.set(boardId, 0);
  return snapshot;
}

function getOrCreateRoom(boardId: string): BoardRoom {
  let room = rooms.get(boardId);
  if (!room) {
    const doc = new Y.Doc();
    doc.getMap("objects");
    doc.getMap("comments");
    doc.getMap("meta");
    const clients = new Set<WebSocket>();
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      for (const ws of clients) {
        if (ws !== origin && ws.readyState === WebSocket.OPEN) {
          ws.send(Buffer.from(update));
        }
      }

      if (origin !== "restore-version") {
        const count = (boardUpdateCounts.get(boardId) || 0) + 1;
        boardUpdateCounts.set(boardId, count);
        if (count >= 20) {
          createSnapshot(boardId, doc, `Auto-save (${count} updates)`);
        }
      }
    });
    room = { doc, clients, members: new Map() };
    rooms.set(boardId, room);
  }
  return room;
}

function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
}

function requireAuth(allowedRoles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      res.status(401).json({ error: "Missing Bearer token" });
      return;
    }
    try {
      const token = header.slice(7);
      const decoded = jwt.verify(token, JWT_SECRET) as AuthPayload;
      const paramBoardId = req.params.board_id ? String(req.params.board_id) : undefined;
      if (paramBoardId && decoded.boardId !== paramBoardId) {
        res.status(403).json({ error: "Token does not match board" });
        return;
      }
      if (!allowedRoles.includes(decoded.role)) {
        res.status(403).json({ error: `Role '${decoded.role}' not permitted` });
        return;
      }
      (req as Request & { auth?: AuthPayload }).auth = decoded;
      next();
    } catch {
      res.status(401).json({ error: "Invalid token" });
    }
  };
}

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ?.split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const app = express();
app.use(cors(allowedOrigins?.length ? { origin: allowedOrigins } : undefined));
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    boards: rooms.size,
    evalHooks: ENABLE_EVAL_HOOKS,
    llmEnabled: LLM_ENABLED,
  });
});

// --- EVAL HOOK 1: POST /api/eval/session ---
if (ENABLE_EVAL_HOOKS) {
  app.post("/api/eval/session", (_req, res) => {
    const board_id = uuidv4();
    const room = getOrCreateRoom(board_id);

    const roles: Role[] = ["owner", "editor", "commenter", "viewer"];
    const tokens: Record<string, string> = {};

    for (const role of roles) {
      const userId = `${role}-${uuidv4().slice(0, 8)}`;
      room.members.set(userId, role);
      tokens[`${role}_token`] = signToken({
        userId,
        boardId: board_id,
        role,
        name: role.toUpperCase(),
      });
    }

    createSnapshot(board_id, room.doc, "Initial board created");

    res.status(201).json({
      board_id,
      owner_token: tokens.owner_token,
      editor_token: tokens.editor_token,
      commenter_token: tokens.commenter_token,
      viewer_token: tokens.viewer_token,
    });
  });
}

// --- BOARD METADATA (synced board title) ---
app.get(
  "/api/boards/:board_id/meta",
  requireAuth(["owner", "editor", "commenter", "viewer"]),
  (req, res) => {
    const room = getOrCreateRoom(String(req.params.board_id));
    const yMeta = room.doc.getMap<unknown>("meta");
    res.json({
      title: typeof yMeta.get("title") === "string" ? yMeta.get("title") : "Untitled Board",
    });
  }
);

app.patch(
  "/api/boards/:board_id/meta",
  requireAuth(["owner", "editor"]),
  (req, res) => {
    const title = String(req.body?.title || "").trim().slice(0, 120);
    if (!title) {
      res.status(400).json({ error: "Title is required" });
      return;
    }
    const room = getOrCreateRoom(String(req.params.board_id));
    room.doc.transact(() => {
      room.doc.getMap<unknown>("meta").set("title", title);
    }, "rest-api");
    res.json({ title });
  }
);

// --- EVAL HOOK 2: GET /api/boards/:board_id/objects ---
app.get(
  "/api/boards/:board_id/objects",
  requireAuth(["owner", "editor", "commenter", "viewer"]),
  (req, res) => {
    const room = getOrCreateRoom(String(req.params.board_id));
    const yObjects = room.doc.getMap<Record<string, unknown>>("objects");
    res.json({ objects: Array.from(yObjects.values()) });
  }
);

// --- EVAL HOOK 3: POST /api/boards/:board_id/objects ---
app.post(
  "/api/boards/:board_id/objects",
  requireAuth(["owner", "editor"]),
  (req, res) => {
    const room = getOrCreateRoom(String(req.params.board_id));
    const yObjects = room.doc.getMap<Record<string, unknown>>("objects");

    const { type, x = 0, y = 0, w = 160, h = 100, text = "", ...rest } = req.body || {};
    const validTypes: ObjectType[] = ["sticky", "rect", "ellipse", "text", "connector", "frame"];
    if (!validTypes.includes(type)) {
      res.status(400).json({ error: "Invalid object type" });
      return;
    }

    const id = uuidv4();
    const obj = {
      ...rest,
      id,
      type,
      x: Number(x),
      y: Number(y),
      w: Number(w),
      h: Number(h),
      text: String(text),
      updatedAt: Date.now(),
    };

    room.doc.transact(() => {
      yObjects.set(id, obj);
    }, "rest-api");

    res.status(201).json({ id });
  }
);

// --- EVAL HOOK 4: PATCH /api/boards/:board_id/objects/:id ---
app.patch(
  "/api/boards/:board_id/objects/:id",
  requireAuth(["owner", "editor"]),
  (req, res) => {
    const objId = String(req.params.id);
    const room = getOrCreateRoom(String(req.params.board_id));
    const yObjects = room.doc.getMap<Record<string, unknown>>("objects");
    const existing = yObjects.get(objId);

    if (!existing) {
      res.status(404).json({ error: "Object not found" });
      return;
    }

    const updated = {
      ...existing,
      ...(req.body || {}),
      id: existing.id,
      updatedAt: Date.now(),
    };

    room.doc.transact(() => {
      yObjects.set(objId, updated);
    }, "rest-api");

    res.json({ id: existing.id });
  }
);

// --- COMMENTS (RBAC: commenter can create/resolve/edit-own; viewer is read-only) ---
app.get(
  "/api/boards/:board_id/comments",
  requireAuth(["owner", "editor", "commenter", "viewer"]),
  (req, res) => {
    const room = getOrCreateRoom(String(req.params.board_id));
    const yComments = room.doc.getMap<Record<string, unknown>>("comments");
    res.json({ comments: Array.from(yComments.values()) });
  }
);

app.post(
  "/api/boards/:board_id/comments",
  requireAuth(["owner", "editor", "commenter"]),
  (req, res) => {
    const auth = (req as Request & { auth: AuthPayload }).auth;
    const text = String(req.body?.text || "").trim();
    if (!text) {
      res.status(400).json({ error: "Comment text is required" });
      return;
    }

    const room = getOrCreateRoom(String(req.params.board_id));
    const yComments = room.doc.getMap<Record<string, unknown>>("comments");
    const comment: Record<string, unknown> = {
      id: uuidv4(),
      x: Number(req.body?.x ?? 120),
      y: Number(req.body?.y ?? 120),
      text: text.slice(0, 1000),
      author:
        typeof req.body?.author === "string" && req.body.author.trim()
          ? req.body.author.trim().slice(0, 60)
          : auth.name,
      authorId: auth.userId,
      color: typeof req.body?.color === "string" ? req.body.color : "#2563EB",
      resolved: false,
      createdAt: Date.now(),
    };

    room.doc.transact(() => {
      yComments.set(String(comment.id), comment);
    }, "comment-api");

    res.status(201).json(comment);
  }
);

app.patch(
  "/api/boards/:board_id/comments/:comment_id",
  requireAuth(["owner", "editor", "commenter"]),
  (req, res) => {
    const auth = (req as Request & { auth: AuthPayload }).auth;
    const commentId = String(req.params.comment_id);
    const room = getOrCreateRoom(String(req.params.board_id));
    const yComments = room.doc.getMap<Record<string, unknown>>("comments");
    const existing = yComments.get(commentId);

    if (!existing) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }

    const isPrivileged = auth.role === "owner" || auth.role === "editor";
    const isAuthor = Boolean(existing.authorId && existing.authorId === auth.userId);
    if (typeof req.body?.text === "string" && !isPrivileged && !isAuthor) {
      res.status(403).json({ error: "Commenters can only edit their own comments" });
      return;
    }

    const updated: Record<string, unknown> = {
      ...existing,
      id: existing.id,
      updatedAt: Date.now(),
    };
    if (typeof req.body?.text === "string" && req.body.text.trim()) {
      updated.text = req.body.text.trim().slice(0, 1000);
    }
    if (typeof req.body?.resolved === "boolean") {
      updated.resolved = req.body.resolved;
    }

    room.doc.transact(() => {
      yComments.set(commentId, updated);
    }, "comment-api");

    res.json(updated);
  }
);

app.delete(
  "/api/boards/:board_id/comments/:comment_id",
  requireAuth(["owner", "editor", "commenter"]),
  (req, res) => {
    const auth = (req as Request & { auth: AuthPayload }).auth;
    const commentId = String(req.params.comment_id);
    const room = getOrCreateRoom(String(req.params.board_id));
    const yComments = room.doc.getMap<Record<string, unknown>>("comments");
    const existing = yComments.get(commentId);

    if (!existing) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }

    const isPrivileged = auth.role === "owner" || auth.role === "editor";
    const isAuthor = Boolean(existing.authorId && existing.authorId === auth.userId);
    if (!isPrivileged && !isAuthor) {
      res.status(403).json({ error: "Commenters can only delete their own comments" });
      return;
    }

    room.doc.transact(() => {
      yComments.delete(commentId);
    }, "comment-api");

    res.json({ deleted: true, id: commentId });
  }
);

// --- VERSION HISTORY ---
app.get(
  "/api/boards/:board_id/versions",
  requireAuth(["owner", "editor", "commenter", "viewer"]),
  (req, res) => {
    const boardId = String(req.params.board_id);
    const list = (boardVersions.get(boardId) || []).map(toVersionMeta);
    res.json({ versions: list });
  }
);

app.post(
  "/api/boards/:board_id/versions",
  requireAuth(["owner", "editor"]),
  (req, res) => {
    const boardId = String(req.params.board_id);
    const room = getOrCreateRoom(boardId);
    const label = String(req.body?.label || `Checkpoint (${new Date().toLocaleTimeString()})`);
    const snap = createSnapshot(boardId, room.doc, label);
    res.status(201).json(toVersionMeta(snap));
  }
);

app.post(
  "/api/boards/:board_id/versions/:version_id/restore",
  requireAuth(["owner", "editor"]),
  (req, res) => {
    const boardId = String(req.params.board_id);
    const versionId = String(req.params.version_id);
    const list = boardVersions.get(boardId) || [];
    const target = list.find((v) => v.id === versionId);

    if (!target) {
      res.status(404).json({ error: "Version not found" });
      return;
    }

    const room = getOrCreateRoom(boardId);
    createSnapshot(boardId, room.doc, "Before restore");

    const restoredDoc = new Y.Doc();
    Y.applyUpdate(restoredDoc, target.update);

    room.doc.transact(() => {
      const yObj = room.doc.getMap<Record<string, unknown>>("objects");
      const yCom = room.doc.getMap<Record<string, unknown>>("comments");
      const yMeta = room.doc.getMap<unknown>("meta");
      yObj.clear();
      yCom.clear();
      yMeta.clear();
      restoredDoc.getMap<Record<string, unknown>>("objects").forEach((val, key) => yObj.set(key, val));
      restoredDoc.getMap<Record<string, unknown>>("comments").forEach((val, key) => yCom.set(key, val));
      restoredDoc.getMap<unknown>("meta").forEach((val, key) => yMeta.set(key, val));
    }, "restore-version");

    restoredDoc.destroy();
    res.json({ restored: true, versionId });
  }
);

app.delete(
  "/api/boards/:board_id/versions/:version_id",
  requireAuth(["owner", "editor"]),
  (req, res) => {
    const boardId = String(req.params.board_id);
    const versionId = String(req.params.version_id);
    const next = (boardVersions.get(boardId) || []).filter((v) => v.id !== versionId);
    boardVersions.set(boardId, next);
    res.json({ deleted: true, versionId, remaining: next.length });
  }
);

app.delete(
  "/api/boards/:board_id/versions",
  requireAuth(["owner", "editor"]),
  (req, res) => {
    const boardId = String(req.params.board_id);
    boardVersions.set(boardId, []);
    boardUpdateCounts.set(boardId, 0);
    res.json({ cleared: true });
  }
);

// --- ASYNC AI FACILITATOR (single undoable CRDT transaction) ---
interface AiJob {
  id: string;
  boardId: string;
  task: "cluster" | "diagram" | "summary";
  status: "queued" | "running" | "done" | "error";
  progress: number;
  message: string;
  mode?: "llm" | "rule";
}

const aiJobs = new Map<string, AiJob>();

app.post(
  "/api/boards/:board_id/ai",
  requireAuth(["owner", "editor"]),
  (req, res) => {
    const boardId = String(req.params.board_id);
    const { task, prompt = "" } = (req.body || {}) as {
      task: "cluster" | "diagram" | "summary";
      prompt?: string;
    };

    if (!["cluster", "diagram", "summary"].includes(task)) {
      res.status(400).json({ error: "Invalid AI task" });
      return;
    }

    if (aiJobs.size >= 500) {
      const oldestKey = aiJobs.keys().next().value;
      if (oldestKey) aiJobs.delete(oldestKey);
    }

    const jobId = uuidv4();
    const job: AiJob = {
      id: jobId,
      boardId,
      task,
      status: "queued",
      progress: 10,
      message: "Queued AI facilitator...",
    };
    aiJobs.set(jobId, job);

    setTimeout(() => {
      job.status = "running";
      job.progress = 45;
      job.message = `Running ${task}...`;

      setTimeout(async () => {
        try {
          const room = getOrCreateRoom(boardId);
          const yObjects = room.doc.getMap<Record<string, unknown>>("objects");
          const yComments = room.doc.getMap<Record<string, unknown>>("comments");
          const currentObjects = Array.from(yObjects.values()) as unknown as BoardObject[];

          const result =
            task === "cluster"
              ? await clusterStickies(currentObjects)
              : task === "diagram"
                ? await textToDiagram(String(prompt), currentObjects)
                : await summarizeBoard(currentObjects, yComments.size);

          job.mode = result.mode;

          if (result.upsert.length === 0 && result.deleteIds.length === 0) {
            job.status = "done";
            job.progress = 100;
            job.message = result.summary;
            return;
          }

          createSnapshot(boardId, room.doc, `Before AI: ${task}`);

          room.doc.transact(() => {
            for (const delId of result.deleteIds) {
              yObjects.delete(delId);
            }
            for (const obj of result.upsert) {
              yObjects.set(obj.id, obj as unknown as Record<string, unknown>);
            }
          }, "ai-facilitator");

          job.status = "done";
          job.progress = 100;
          job.message = result.summary;
        } catch (err) {
          job.status = "error";
          job.progress = 100;
          job.message = err instanceof Error ? err.message : "AI task failed";
        }
      }, 350);
    }, 200);

    res.status(202).json({ jobId, status: job.status });
  }
);

app.get(
  "/api/boards/:board_id/ai/:job_id",
  requireAuth(["owner", "editor", "commenter", "viewer"]),
  (req, res) => {
    const job = aiJobs.get(String(req.params.job_id));
    if (!job || job.boardId !== String(req.params.board_id)) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    res.json(job);
  }
);

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });
const aliveClients = new WeakMap<WebSocket, boolean>();

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (aliveClients.get(ws) === false) {
      ws.terminate();
      continue;
    }
    aliveClients.set(ws, false);
    ws.ping();
  }
}, 25_000);

wss.on("close", () => clearInterval(heartbeat));

wss.on("connection", (ws, req) => {
  const url = new URL(req.url || "", `http://localhost:${PORT}`);
  const token = url.searchParams.get("token");
  const boardId = url.searchParams.get("boardId");

  if (!token || !boardId) {
    ws.close(1008, "Missing token or boardId");
    return;
  }

  let auth: AuthPayload;
  try {
    auth = jwt.verify(token, JWT_SECRET) as AuthPayload;
    if (auth.boardId !== boardId) throw new Error("Board mismatch");
  } catch {
    ws.close(1008, "Unauthorized");
    return;
  }

  aliveClients.set(ws, true);
  ws.on("pong", () => {
    aliveClients.set(ws, true);
  });

  const room = getOrCreateRoom(boardId);
  room.clients.add(ws);

  const initialState = Y.encodeStateAsUpdate(room.doc);
  ws.send(Buffer.from(initialState));

  ws.on("message", (data: Buffer, isBinary: boolean) => {
    if (!isBinary) {
      const msg = data.toString();
      for (const client of room.clients) {
        if (client !== ws && client.readyState === WebSocket.OPEN) {
          client.send(msg);
        }
      }
      return;
    }

    // Only owner and editor can mutate binary Yjs CRDT state directly;
    // commenters mutate comments via REST (/api/boards/:board_id/comments)
    if (auth.role !== "owner" && auth.role !== "editor") return;
    Y.applyUpdate(room.doc, new Uint8Array(data), ws);
  });

  ws.on("close", () => {
    room.clients.delete(ws);
  });
});

server.listen(PORT, () => {
  console.log(
    `Mirro server running on http://localhost:${PORT} (eval hooks: ${ENABLE_EVAL_HOOKS}, llm: ${LLM_ENABLED})`
  );
  if (JWT_SECRET === "dev-secret") {
    console.warn("WARNING: Using default JWT_SECRET. Set a strong JWT_SECRET in production.");
  }
  if (!ENABLE_EVAL_HOOKS) {
    console.warn("NOTE: ENABLE_EVAL_HOOKS is false — POST /api/eval/session is disabled.");
  }
});