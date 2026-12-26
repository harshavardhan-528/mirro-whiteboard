import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import http from "http";
import cors from "cors";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import * as Y from "yjs";
import { v4 as uuidv4 } from "uuid";
import {
  clusterStickies,
  textToDiagram,
  summarizeBoard,
  critiqueBoard,
  BoardObject,
  AiTaskType,
} from "./ai";
import { BoardRedisBus } from "./redisBus";
import {
  type RequestAuth,
  type Role,
  generateShareToken,
  hashPassword,
  isBoardTokenPayload,
  isShareableRole,
  isUserTokenPayload,
  signBoardToken,
  signUserToken,
  verifyPassword,
  verifyToken,
} from "./auth";
import {
  DuplicateEmailError,
  type PublicUser,
  type VersionMeta,
  type VersionSnapshot,
  addOrUpgradeBoardMember,
  clearVersions,
  closeDb,
  countBoards,
  countUsers,
  createBoard,
  createBoardShare,
  createUser,
  deleteBoard,
  deleteVersion,
  getBoardMemberRole,
  getShareByToken,
  getStorageMode,
  getUserByEmail,
  getUserById,
  getVersionById,
  initDb,
  isShareActive,
  listBoardMembers,
  listBoardShares,
  listBoardsForUser,
  listVersions,
  loadBoard,
  removeBoardMember,
  revokeBoardShare,
  saveBoardState,
  saveVersion,
  updateBoardMemberRole,
} from "./db";

const PORT = Number(process.env.PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret";
const ENABLE_EVAL_HOOKS = process.env.ENABLE_EVAL_HOOKS === "true";
const LLM_ENABLED = Boolean(
  process.env.LLM_API_URL && process.env.LLM_API_KEY && process.env.LLM_MODEL
);
const SAVE_DEBOUNCE_MS = 400;

type ObjectType = "sticky" | "rect" | "ellipse" | "text" | "connector" | "frame";

interface WsClientMeta {
  userId: string;
  role: Role;
  shareId?: string;
}

interface BoardRoom {
  doc: Y.Doc;
  clients: Set<WebSocket>;
  clientMeta: WeakMap<WebSocket, WsClientMeta>;
  members: Map<string, Role>;
  unsubscribeBus?: () => void;
}

type AuthedUserRequest = Request & { user: PublicUser };
type AuthedBoardRequest = Request & { auth: RequestAuth };

const INSTANCE_ID = uuidv4();
const redisBus = new BoardRedisBus(INSTANCE_ID);
let redisEnabled = false;

const rooms = new Map<string, BoardRoom>();
const roomLoading = new Map<string, Promise<BoardRoom>>();
const boardUpdateCounts = new Map<string, number>();
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const saveQueues = new Map<string, Promise<void>>();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function toVersionMeta(s: VersionSnapshot): VersionMeta {
  return {
    id: s.id,
    label: s.label,
    createdAt: s.createdAt,
    objectCount: s.objectCount,
  };
}

function readBoardTitle(doc: Y.Doc): string {
  const raw = doc.getMap<unknown>("meta").get("title");
  return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 120) : "Untitled Board";
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

function disconnectClients(
  boardId: string,
  predicate: (meta: WsClientMeta) => boolean,
  code: number,
  reason: string
): void {
  const room = rooms.get(boardId);
  if (!room) return;
  for (const ws of Array.from(room.clients)) {
    const meta = room.clientMeta.get(ws);
    if (meta && predicate(meta) && ws.readyState === WebSocket.OPEN) {
      ws.close(code, reason);
    }
  }
}

function flushBoardSave(boardId: string): Promise<void> {
  const timer = saveTimers.get(boardId);
  if (timer) {
    clearTimeout(timer);
    saveTimers.delete(boardId);
  }
  const room = rooms.get(boardId);
  if (!room) return Promise.resolve();

  const prev = saveQueues.get(boardId) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      if (!rooms.has(boardId)) return;
      const state = Y.encodeStateAsUpdate(room.doc);
      const objectCount = room.doc.getMap("objects").size;
      await saveBoardState(boardId, readBoardTitle(room.doc), state, objectCount);
    });

  const cleanup = () => {
    if (saveQueues.get(boardId) === next) saveQueues.delete(boardId);
  };
  saveQueues.set(boardId, next);
  next.then(cleanup, cleanup);
  return next;
}

function scheduleBoardSave(boardId: string): void {
  const existing = saveTimers.get(boardId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    saveTimers.delete(boardId);
    void flushBoardSave(boardId).catch((err) => {
      console.error(`[db] failed to persist board ${boardId}:`, err);
    });
  }, SAVE_DEBOUNCE_MS);
  saveTimers.set(boardId, timer);
}

async function flushAllPendingSaves(): Promise<void> {
  const boardIds = new Set<string>([...saveTimers.keys(), ...saveQueues.keys()]);
  await Promise.allSettled(Array.from(boardIds, (id) => flushBoardSave(id)));
}

async function createSnapshot(
  boardId: string,
  doc: Y.Doc,
  label = "Auto-save"
): Promise<VersionSnapshot> {
  await flushBoardSave(boardId);
  const snapshot: VersionSnapshot = {
    id: uuidv4(),
    label,
    createdAt: Date.now(),
    objectCount: doc.getMap("objects").size,
    update: Y.encodeStateAsUpdate(doc),
  };
  await saveVersion(boardId, snapshot, 30);
  boardUpdateCounts.set(boardId, 0);
  return snapshot;
}

async function getOrCreateRoom(boardId: string): Promise<BoardRoom> {
  const existing = rooms.get(boardId);
  if (existing) return existing;

  const inflight = roomLoading.get(boardId);
  if (inflight) return inflight;

  const promise = (async () => {
    const doc = new Y.Doc();
    doc.getMap("objects");
    doc.getMap("comments");
    doc.getMap("meta");

    const saved = await loadBoard(boardId);
    if (saved?.state && saved.state.byteLength > 0) {
      Y.applyUpdate(doc, saved.state, "db-load");
    }
    if (saved?.title && typeof doc.getMap("meta").get("title") !== "string") {
      doc.transact(() => {
        doc.getMap<unknown>("meta").set("title", saved.title);
      }, "db-load");
    }

    const clients = new Set<WebSocket>();
    const clientMeta = new WeakMap<WebSocket, WsClientMeta>();

    doc.on("update", (update: Uint8Array, origin: unknown) => {
      for (const ws of clients) {
        if (ws !== origin && ws.readyState === WebSocket.OPEN) {
          ws.send(Buffer.from(update));
        }
      }

      if (origin === "db-load") return;

      if (origin !== "redis-pubsub" && redisEnabled) {
        void redisBus.publish(boardId, "yjs-update", update).catch((err) => {
          console.error(`[redis] publish yjs-update failed for ${boardId}:`, err);
        });
      }

      scheduleBoardSave(boardId);

      if (origin !== "restore-version") {
        const count = (boardUpdateCounts.get(boardId) || 0) + 1;
        boardUpdateCounts.set(boardId, count);
        if (count >= 20) {
          boardUpdateCounts.set(boardId, 0);
          void createSnapshot(boardId, doc, "Auto-save (20 updates)").catch((err) => {
            console.error(`[db] auto-snapshot failed for ${boardId}:`, err);
          });
        }
      }
    });

    const room: BoardRoom = { doc, clients, clientMeta, members: new Map() };

    if (redisEnabled) {
      room.unsubscribeBus = await redisBus.subscribeBoard(boardId, (msg) => {
        const buf = Buffer.from(msg.payloadBase64, "base64");
        if (msg.kind === "yjs-update") {
          Y.applyUpdate(doc, new Uint8Array(buf), "redis-pubsub");
          return;
        }
        if (msg.kind === "cursor") {
          const text = buf.toString("utf8");
          for (const ws of clients) {
            if (ws.readyState === WebSocket.OPEN) ws.send(text);
          }
          return;
        }
        if (msg.kind === "comment-sync" || msg.kind === "board-meta") {
          const signal = JSON.stringify({ type: msg.kind, boardId });
          for (const ws of clients) {
            if (ws.readyState === WebSocket.OPEN) ws.send(signal);
          }
        }
      });
    }

    rooms.set(boardId, room);
    return room;
  })();

  roomLoading.set(boardId, promise);
  try {
    return await promise;
  } finally {
    roomLoading.delete(boardId);
  }
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token || null;
}

async function resolveOptionalUser(req: Request): Promise<PublicUser | null> {
  const token = extractBearer(req);
  if (!token) return null;
  const decoded = verifyToken(token, JWT_SECRET);
  if (!decoded || !isUserTokenPayload(decoded)) return null;
  return getUserById(decoded.userId);
}

async function resolveBoardAuth(
  token: string,
  boardId: string
): Promise<{ ok: true; auth: RequestAuth } | { ok: false; status: number; error: string }> {
  const decoded = verifyToken(token, JWT_SECRET);
  if (!decoded) {
    return { ok: false, status: 401, error: "Invalid token" };
  }

  if (isUserTokenPayload(decoded)) {
    const user = await getUserById(decoded.userId);
    if (!user) return { ok: false, status: 401, error: "User not found" };
    const role = await getBoardMemberRole(boardId, user.id);
    if (!role) return { ok: false, status: 403, error: "Access denied for this board" };
    return {
      ok: true,
      auth: {
        kind: "user",
        userId: user.id,
        boardId,
        role,
        name: user.name,
      },
    };
  }

  if (isBoardTokenPayload(decoded)) {
    if (decoded.boardId !== boardId) {
      return { ok: false, status: 403, error: "Token does not match board" };
    }
    if (decoded.shareId) {
      const active = await isShareActive(boardId, decoded.shareId);
      if (!active) return { ok: false, status: 403, error: "Share link has been revoked" };
    }
    return {
      ok: true,
      auth: {
        kind: "board",
        userId: decoded.userId,
        boardId: decoded.boardId,
        role: decoded.role,
        name: decoded.name,
        shareId: decoded.shareId,
      },
    };
  }

  return { ok: false, status: 401, error: "Invalid token payload" };
}

function requireUserAuth() {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: "Missing Bearer token" });
      return;
    }
    const decoded = verifyToken(token, JWT_SECRET);
    if (!decoded || !isUserTokenPayload(decoded)) {
      res.status(401).json({ error: "Account login required" });
      return;
    }
    const user = await getUserById(decoded.userId);
    if (!user) {
      res.status(401).json({ error: "User account not found" });
      return;
    }
    (req as AuthedUserRequest).user = user;
    next();
  };
}

function requireAuth(allowedRoles: Role[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: "Missing Bearer token" });
      return;
    }
    const boardId = String(req.params.board_id || "");
    if (!boardId) {
      res.status(400).json({ error: "Missing board ID" });
      return;
    }
    const resolved = await resolveBoardAuth(token, boardId);
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }
    if (!allowedRoles.includes(resolved.auth.role)) {
      res.status(403).json({ error: `Role '${resolved.auth.role}' not permitted` });
      return;
    }
    (req as AuthedBoardRequest).auth = resolved.auth;
    next();
  };
}

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ?.split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const app = express();
app.use(cors(allowedOrigins?.length ? { origin: allowedOrigins } : undefined));
app.use(express.json());

app.get("/health", async (_req, res) => {
  const [boards, users] = await Promise.all([countBoards(), countUsers()]);
  res.json({
    status: "ok",
    storage: getStorageMode(),
    redisPubSub: redisEnabled,
    boards,
    users,
    activeRooms: rooms.size,
    evalHooks: ENABLE_EVAL_HOOKS,
    llmEnabled: LLM_ENABLED,
  });
});

// --- AUTH (register, login, profile) ---
app.post("/api/auth/register", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const name = String(req.body?.name || "").trim().slice(0, 80);

  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: "Please enter a valid email address" });
    return;
  }
  if (!name) {
    res.status(400).json({ error: "Name is required" });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" });
    return;
  }

  const passwordHash = await hashPassword(password);
  try {
    const user = await createUser({
      id: uuidv4(),
      email,
      name,
      passwordHash,
    });
    const token = signUserToken(
      { userId: user.id, email: user.email, name: user.name },
      JWT_SECRET
    );
    res.status(201).json({ token, user });
  } catch (err) {
    if (err instanceof DuplicateEmailError) {
      res.status(409).json({ error: err.message });
      return;
    }
    throw err;
  }
});

app.post("/api/auth/login", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");

  if (!email || !password) {
    res.status(400).json({ error: "Email and password are required" });
    return;
  }

  const user = await getUserByEmail(email);
  if (!user) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const token = signUserToken(
    { userId: user.id, email: user.email, name: user.name },
    JWT_SECRET
  );
  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt,
    },
  });
});

app.get("/api/auth/me", requireUserAuth(), (req, res) => {
  const user = (req as AuthedUserRequest).user;
  res.json({ user });
});

// --- MULTI-BOARD DASHBOARD ---
app.get("/api/boards", requireUserAuth(), async (req, res) => {
  const user = (req as AuthedUserRequest).user;
  const boards = await listBoardsForUser(user.id);
  res.json({ boards });
});

app.post("/api/boards", requireUserAuth(), async (req, res) => {
  const user = (req as AuthedUserRequest).user;
  const title = String(req.body?.title || "Untitled Board").trim().slice(0, 120) || "Untitled Board";
  const boardId = uuidv4();

  const board = await createBoard({ id: boardId, title, ownerId: user.id });
  const room = await getOrCreateRoom(boardId);
  room.doc.transact(() => {
    room.doc.getMap<unknown>("meta").set("title", board.title);
  }, "rest-api");
  await createSnapshot(boardId, room.doc, "Initial board created");

  res.status(201).json({ board });
});

app.patch(
  "/api/boards/:board_id",
  requireAuth(["owner", "editor"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);
    const title = String(req.body?.title || "").trim().slice(0, 120);
    if (!title) {
      res.status(400).json({ error: "Title is required" });
      return;
    }
    const room = await getOrCreateRoom(boardId);
    room.doc.transact(() => {
      room.doc.getMap<unknown>("meta").set("title", title);
    }, "rest-api");
    await flushBoardSave(boardId);
    if (redisEnabled) void redisBus.publish(boardId, "board-meta", title).catch(() => {});
    res.json({ id: boardId, title });
  }
);

app.delete(
  "/api/boards/:board_id",
  requireAuth(["owner"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);

    const timer = saveTimers.get(boardId);
    if (timer) {
      clearTimeout(timer);
      saveTimers.delete(boardId);
    }

    disconnectClients(boardId, () => true, 4004, "Board deleted");
    const removedRoom = rooms.get(boardId);
    removedRoom?.unsubscribeBus?.();
    rooms.delete(boardId);
    boardUpdateCounts.delete(boardId);

    const pendingSave = saveQueues.get(boardId);
    if (pendingSave) {
      await pendingSave.catch(() => {});
    }
    removedRoom?.doc.destroy();

    const deleted = await deleteBoard(boardId);
    if (!deleted) {
      res.status(404).json({ error: "Board not found" });
      return;
    }
    res.json({ deleted: true, id: boardId });
  }
);

// --- MEMBERS ---
app.get(
  "/api/boards/:board_id/members",
  requireAuth(["owner", "editor", "commenter", "viewer"]),
  async (req, res) => {
    const members = await listBoardMembers(String(req.params.board_id));
    res.json({ members });
  }
);

app.patch(
  "/api/boards/:board_id/members/:user_id",
  requireAuth(["owner"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);
    const targetUserId = String(req.params.user_id);
    const nextRole = req.body?.role;

    if (!isShareableRole(nextRole)) {
      res.status(400).json({ error: "Role must be editor, commenter, or viewer" });
      return;
    }

    const currentRole = await getBoardMemberRole(boardId, targetUserId);
    if (!currentRole) {
      res.status(404).json({ error: "Member not found" });
      return;
    }
    if (currentRole === "owner") {
      res.status(400).json({ error: "Cannot change the board owner's role" });
      return;
    }

    await updateBoardMemberRole(boardId, targetUserId, nextRole);
    disconnectClients(boardId, (m) => m.userId === targetUserId, 4003, "Role updated");
    res.json({ userId: targetUserId, role: nextRole });
  }
);

app.delete(
  "/api/boards/:board_id/members/:user_id",
  requireAuth(["owner", "editor", "commenter", "viewer"]),
  async (req, res) => {
    const auth = (req as AuthedBoardRequest).auth;
    const boardId = String(req.params.board_id);
    const targetUserId = String(req.params.user_id);

    const isSelf = auth.kind === "user" && auth.userId === targetUserId;
    if (auth.role !== "owner" && !isSelf) {
      res.status(403).json({ error: "Only the board owner can remove other members" });
      return;
    }

    const currentRole = await getBoardMemberRole(boardId, targetUserId);
    if (!currentRole) {
      res.status(404).json({ error: "Member not found" });
      return;
    }
    if (currentRole === "owner") {
      res.status(400).json({ error: "The board owner cannot be removed" });
      return;
    }

    await removeBoardMember(boardId, targetUserId);
    disconnectClients(boardId, (m) => m.userId === targetUserId, 4003, "Removed from board");
    res.json({ removed: true, userId: targetUserId });
  }
);

// --- REVOCABLE SHARE LINKS ---
app.get(
  "/api/boards/:board_id/shares",
  requireAuth(["owner"]),
  async (req, res) => {
    const shares = await listBoardShares(String(req.params.board_id));
    res.json({ shares });
  }
);

app.post(
  "/api/boards/:board_id/shares",
  requireAuth(["owner"]),
  async (req, res) => {
    const auth = (req as AuthedBoardRequest).auth;
    const boardId = String(req.params.board_id);
    const role = req.body?.role;
    const label = String(req.body?.label || "").trim().slice(0, 80);

    if (!isShareableRole(role)) {
      res.status(400).json({ error: "Share role must be editor, commenter, or viewer" });
      return;
    }

    await flushBoardSave(boardId);
    const existingBoard = await loadBoard(boardId);
    if (!existingBoard) {
      res.status(404).json({ error: "Board not found" });
      return;
    }

    const share = await createBoardShare({
      id: uuidv4(),
      boardId,
      token: generateShareToken(),
      role,
      label: label || `${role.charAt(0).toUpperCase() + role.slice(1)} link`,
      createdBy: auth.kind === "user" ? auth.userId : null,
    });

    res.status(201).json({ share });
  }
);

app.delete(
  "/api/boards/:board_id/shares/:share_id",
  requireAuth(["owner"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);
    const shareId = String(req.params.share_id);

    const revoked = await revokeBoardShare(boardId, shareId);
    if (!revoked) {
      res.status(404).json({ error: "Active share link not found" });
      return;
    }
    disconnectClients(boardId, (m) => m.shareId === shareId, 4003, "Share link revoked");
    res.json({ revoked: true, id: shareId });
  }
);

app.post("/api/shares/:share_token/redeem", async (req, res) => {
  const shareToken = String(req.params.share_token || "").trim();
  const found = await getShareByToken(shareToken);
  if (!found) {
    res.status(404).json({ error: "Share link is invalid or revoked" });
    return;
  }

  const { share, boardTitle } = found;
  const user = await resolveOptionalUser(req);
  if (user) {
    const effectiveRole = await addOrUpgradeBoardMember(share.boardId, user.id, share.role);
    res.json({
      boardId: share.boardId,
      title: boardTitle,
      role: effectiveRole,
      joinedAsMember: true,
    });
    return;
  }

  const guestName = `Guest-${Math.floor(100 + Math.random() * 900)}`;
  const guestId = `guest-${uuidv4().slice(0, 8)}`;
  const boardToken = signBoardToken(
    {
      userId: guestId,
      boardId: share.boardId,
      role: share.role,
      name: guestName,
      shareId: share.id,
    },
    JWT_SECRET
  );

  res.json({
    boardId: share.boardId,
    title: boardTitle,
    role: share.role,
    token: boardToken,
    joinedAsMember: false,
  });
});

// --- EVAL HOOK 1: POST /api/eval/session ---
if (ENABLE_EVAL_HOOKS) {
  app.post("/api/eval/session", async (_req, res) => {
    const board_id = uuidv4();
    const room = await getOrCreateRoom(board_id);

    const roles: Role[] = ["owner", "editor", "commenter", "viewer"];
    const tokens: Record<string, string> = {};

    for (const role of roles) {
      const userId = `${role}-${uuidv4().slice(0, 8)}`;
      room.members.set(userId, role);
      tokens[`${role}_token`] = signBoardToken(
        {
          userId,
          boardId: board_id,
          role,
          name: role.toUpperCase(),
        },
        JWT_SECRET
      );
    }

    await createSnapshot(board_id, room.doc, "Initial board created");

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
  async (req, res) => {
    const room = await getOrCreateRoom(String(req.params.board_id));
    res.json({ title: readBoardTitle(room.doc) });
  }
);

app.patch(
  "/api/boards/:board_id/meta",
  requireAuth(["owner", "editor"]),
  async (req, res) => {
    const title = String(req.body?.title || "").trim().slice(0, 120);
    if (!title) {
      res.status(400).json({ error: "Title is required" });
      return;
    }
    const boardId = String(req.params.board_id);
    const room = await getOrCreateRoom(boardId);
    room.doc.transact(() => {
      room.doc.getMap<unknown>("meta").set("title", title);
    }, "rest-api");
    await flushBoardSave(boardId);
    if (redisEnabled) void redisBus.publish(boardId, "board-meta", title).catch(() => {});
    res.json({ title });
  }
);

// --- EVAL HOOK 2: GET /api/boards/:board_id/objects ---
app.get(
  "/api/boards/:board_id/objects",
  requireAuth(["owner", "editor", "commenter", "viewer"]),
  async (req, res) => {
    const room = await getOrCreateRoom(String(req.params.board_id));
    const yObjects = room.doc.getMap<Record<string, unknown>>("objects");
    res.json({ objects: Array.from(yObjects.values()) });
  }
);

// --- EVAL HOOK 3: POST /api/boards/:board_id/objects ---
app.post(
  "/api/boards/:board_id/objects",
  requireAuth(["owner", "editor"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);
    const room = await getOrCreateRoom(boardId);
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
    await flushBoardSave(boardId);

    res.status(201).json({ id });
  }
);

// --- EVAL HOOK 4: PATCH /api/boards/:board_id/objects/:id ---
app.patch(
  "/api/boards/:board_id/objects/:id",
  requireAuth(["owner", "editor"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);
    const objId = String(req.params.id);
    const room = await getOrCreateRoom(boardId);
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
    await flushBoardSave(boardId);

    res.json({ id: existing.id });
  }
);

// --- COMMENTS (RBAC: commenter can create/resolve/edit-own; viewer is read-only) ---
app.get(
  "/api/boards/:board_id/comments",
  requireAuth(["owner", "editor", "commenter", "viewer"]),
  async (req, res) => {
    const room = await getOrCreateRoom(String(req.params.board_id));
    const yComments = room.doc.getMap<Record<string, unknown>>("comments");
    res.json({ comments: Array.from(yComments.values()) });
  }
);

app.post(
  "/api/boards/:board_id/comments",
  requireAuth(["owner", "editor", "commenter"]),
  async (req, res) => {
    const auth = (req as AuthedBoardRequest).auth;
    const text = String(req.body?.text || "").trim();
    if (!text) {
      res.status(400).json({ error: "Comment text is required" });
      return;
    }

    const boardId = String(req.params.board_id);
    const room = await getOrCreateRoom(boardId);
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
    await flushBoardSave(boardId);
    if (redisEnabled) void redisBus.publish(boardId, "comment-sync", "sync").catch(() => {});

    res.status(201).json(comment);
  }
);

app.patch(
  "/api/boards/:board_id/comments/:comment_id",
  requireAuth(["owner", "editor", "commenter"]),
  async (req, res) => {
    const auth = (req as AuthedBoardRequest).auth;
    const boardId = String(req.params.board_id);
    const commentId = String(req.params.comment_id);
    const room = await getOrCreateRoom(boardId);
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
    await flushBoardSave(boardId);
    if (redisEnabled) void redisBus.publish(boardId, "comment-sync", "sync").catch(() => {});

    res.json(updated);
  }
);

app.delete(
  "/api/boards/:board_id/comments/:comment_id",
  requireAuth(["owner", "editor", "commenter"]),
  async (req, res) => {
    const auth = (req as AuthedBoardRequest).auth;
    const boardId = String(req.params.board_id);
    const commentId = String(req.params.comment_id);
    const room = await getOrCreateRoom(boardId);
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
    await flushBoardSave(boardId);
    if (redisEnabled) void redisBus.publish(boardId, "comment-sync", "sync").catch(() => {});

    res.json({ deleted: true, id: commentId });
  }
);

// --- VERSION HISTORY ---
app.get(
  "/api/boards/:board_id/versions",
  requireAuth(["owner", "editor", "commenter", "viewer"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);
    const versions = await listVersions(boardId);
    res.json({ versions });
  }
);

app.post(
  "/api/boards/:board_id/versions",
  requireAuth(["owner", "editor"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);
    const room = await getOrCreateRoom(boardId);
    const label = String(req.body?.label || `Checkpoint (${new Date().toLocaleTimeString()})`);
    const snap = await createSnapshot(boardId, room.doc, label);
    res.status(201).json(toVersionMeta(snap));
  }
);

app.post(
  "/api/boards/:board_id/versions/:version_id/restore",
  requireAuth(["owner", "editor"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);
    const versionId = String(req.params.version_id);
    const target = await getVersionById(boardId, versionId);

    if (!target) {
      res.status(404).json({ error: "Version not found" });
      return;
    }

    const room = await getOrCreateRoom(boardId);
    await createSnapshot(boardId, room.doc, "Before restore");

    const restoredDoc = new Y.Doc();
    Y.applyUpdate(restoredDoc, target.update);

    room.doc.transact(() => {
      const yObj = room.doc.getMap<Record<string, unknown>>("objects");
      const yCom = room.doc.getMap<Record<string, unknown>>("comments");
      const yMeta = room.doc.getMap<unknown>("meta");
      yObj.clear();
      yCom.clear();
      yMeta.clear();
      restoredDoc
        .getMap<Record<string, unknown>>("objects")
        .forEach((val, key) => yObj.set(key, val));
      restoredDoc
        .getMap<Record<string, unknown>>("comments")
        .forEach((val, key) => yCom.set(key, val));
      restoredDoc.getMap<unknown>("meta").forEach((val, key) => yMeta.set(key, val));
    }, "restore-version");

    restoredDoc.destroy();
    await flushBoardSave(boardId);
    res.json({ restored: true, versionId });
  }
);

app.delete(
  "/api/boards/:board_id/versions/:version_id",
  requireAuth(["owner", "editor"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);
    const versionId = String(req.params.version_id);
    const remaining = await deleteVersion(boardId, versionId);
    res.json({ deleted: true, versionId, remaining });
  }
);

app.delete(
  "/api/boards/:board_id/versions",
  requireAuth(["owner", "editor"]),
  async (req, res) => {
    const boardId = String(req.params.board_id);
    await clearVersions(boardId);
    boardUpdateCounts.set(boardId, 0);
    res.json({ cleared: true });
  }
);

// --- ASYNC AI FACILITATOR (single undoable CRDT transaction + critique pins) ---
interface AiJob {
  id: string;
  boardId: string;
  task: AiTaskType;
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
      task: AiTaskType;
      prompt?: string;
    };

    if (!["cluster", "diagram", "summary", "critique"].includes(task)) {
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
          const room = await getOrCreateRoom(boardId);
          const yObjects = room.doc.getMap<Record<string, unknown>>("objects");
          const yComments = room.doc.getMap<Record<string, unknown>>("comments");
          const currentObjects = Array.from(yObjects.values()) as unknown as BoardObject[];

          const result =
            task === "cluster"
              ? await clusterStickies(currentObjects)
              : task === "diagram"
                ? await textToDiagram(String(prompt), currentObjects)
                : task === "critique"
                  ? await critiqueBoard(currentObjects, yComments.size)
                  : await summarizeBoard(currentObjects, yComments.size);

          job.mode = result.mode;

          if (result.commentPins?.length) {
            const now = Date.now();
            room.doc.transact(() => {
              for (const pin of result.commentPins!) {
                const id = uuidv4();
                yComments.set(id, {
                  id,
                  x: Number(pin.x),
                  y: Number(pin.y),
                  text: pin.text.slice(0, 1000),
                  author: "AI Critic",
                  authorId: "ai-critic",
                  color: pin.color || "#7C3AED",
                  resolved: false,
                  createdAt: now,
                });
              }
            }, "ai-critique");
            await flushBoardSave(boardId);
            if (redisEnabled) {
              void redisBus.publish(boardId, "comment-sync", "sync").catch(() => {});
            }
          }

          if (result.upsert.length === 0 && result.deleteIds.length === 0) {
            job.status = "done";
            job.progress = 100;
            job.message = result.summary;
            return;
          }

          await createSnapshot(boardId, room.doc, `Before AI: ${task}`);

          room.doc.transact(() => {
            for (const delId of result.deleteIds) {
              yObjects.delete(delId);
            }
            for (const obj of result.upsert) {
              yObjects.set(obj.id, obj as unknown as Record<string, unknown>);
            }
          }, "ai-facilitator");
          await flushBoardSave(boardId);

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

// Express 5 JSON error handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (
    err instanceof SyntaxError &&
    typeof (err as { status?: number }).status === "number" &&
    (err as { status?: number }).status === 400
  ) {
    res.status(400).json({ error: "Invalid JSON body" });
    return;
  }
  console.error("[server] Unhandled error:", err);
  if (res.headersSent) return;
  res.status(500).json({ error: "Internal server error" });
});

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

  let activeAuth: RequestAuth | null = null;
  let room: BoardRoom | null = null;
  let closed = false;
  const pendingMessages: Array<{ data: Buffer; isBinary: boolean }> = [];

  aliveClients.set(ws, true);
  ws.on("pong", () => {
    aliveClients.set(ws, true);
  });

  const handleMessage = (
    activeRoom: BoardRoom,
    auth: RequestAuth,
    buf: Buffer,
    isBinary: boolean
  ) => {
    if (!isBinary) {
      const msg = buf.toString();
      for (const client of activeRoom.clients) {
        if (client !== ws && client.readyState === WebSocket.OPEN) {
          client.send(msg);
        }
      }
      if (redisEnabled) {
        void redisBus.publish(boardId, "cursor", msg).catch((err) => {
          console.error(`[redis] publish cursor failed for ${boardId}:`, err);
        });
      }
      return;
    }

    // Only owner and editor can mutate binary Yjs CRDT state directly;
    // commenters mutate comments via REST (/api/boards/:board_id/comments)
    if (auth.role !== "owner" && auth.role !== "editor") return;
    Y.applyUpdate(activeRoom.doc, new Uint8Array(buf), ws);
  };

  ws.on("message", (data: RawData, isBinary: boolean) => {
    const buf = toBuffer(data);
    if (!room || !activeAuth) {
      pendingMessages.push({ data: buf, isBinary });
      return;
    }
    handleMessage(room, activeAuth, buf, isBinary);
  });

  ws.on("close", () => {
    closed = true;
    room?.clients.delete(ws);
  });

  void resolveBoardAuth(token, boardId)
    .then(async (resolved) => {
      if (closed || ws.readyState !== WebSocket.OPEN) return;
      if (!resolved.ok) {
        ws.close(1008, resolved.error);
        return;
      }

      const loadedRoom = await getOrCreateRoom(boardId);
      if (closed || ws.readyState !== WebSocket.OPEN) return;

      activeAuth = resolved.auth;
      room = loadedRoom;
      loadedRoom.clientMeta.set(ws, {
        userId: resolved.auth.userId,
        role: resolved.auth.role,
        shareId: resolved.auth.shareId,
      });
      loadedRoom.clients.add(ws);

      const initialState = Y.encodeStateAsUpdate(loadedRoom.doc);
      ws.send(Buffer.from(initialState));

      while (pendingMessages.length > 0) {
        const queued = pendingMessages.shift()!;
        handleMessage(loadedRoom, resolved.auth, queued.data, queued.isBinary);
      }
    })
    .catch((err) => {
      console.error(`[ws] failed to load board ${boardId}:`, err);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, "Failed to load board");
      }
    });
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] Received ${signal}, flushing pending board saves...`);
  clearInterval(heartbeat);
  await flushAllPendingSaves().catch((err) => {
    console.error("[db] flush error during shutdown:", err);
  });
  for (const room of rooms.values()) {
    room.unsubscribeBus?.();
  }
  for (const ws of wss.clients) {
    ws.close(1001, "Server shutting down");
  }
  wss.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await redisBus.close().catch((err) => console.error("[redis] close error:", err));
  await closeDb().catch((err) => console.error("[db] close error:", err));
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

async function startServer(): Promise<void> {
  const mode = await initDb();
  try {
    redisEnabled = await redisBus.connect(process.env.REDIS_URL);
  } catch (err) {
    console.warn("[redis] failed to connect, falling back to in-memory fanout:", err);
    redisEnabled = false;
  }

  server.listen(PORT, () => {
    console.log(
      `Mirro server running on http://localhost:${PORT} (storage: ${mode}, redisPubSub: ${redisEnabled}, eval hooks: ${ENABLE_EVAL_HOOKS}, llm: ${LLM_ENABLED})`
    );
    if (JWT_SECRET === "dev-secret") {
      console.warn("WARNING: Using default JWT_SECRET. Set a strong JWT_SECRET in production.");
    }
    if (!ENABLE_EVAL_HOOKS) {
      console.warn("NOTE: ENABLE_EVAL_HOOKS is false — POST /api/eval/session is disabled.");
    }
  });
}

startServer().catch((err) => {
  console.error("[server] Fatal startup error:", err);
  process.exit(1);
});