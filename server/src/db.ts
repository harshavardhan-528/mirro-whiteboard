import { Pool } from "pg";
import { ROLE_RANK, type Role, type ShareableRole } from "./auth";

export type StorageMode = "postgres" | "memory";

export interface VersionMeta {
  id: string;
  label: string;
  createdAt: number;
  objectCount: number;
}

export interface VersionSnapshot extends VersionMeta {
  update: Uint8Array;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  createdAt: number;
}

export interface UserRecord extends PublicUser {
  passwordHash: string;
}

export interface LoadedBoard {
  id: string;
  title: string;
  ownerId: string | null;
  objectCount: number;
  state: Uint8Array | null;
  createdAt: number;
  updatedAt: number;
}

export interface BoardSummary {
  id: string;
  title: string;
  role: Role;
  ownerId: string | null;
  objectCount: number;
  memberCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface BoardMemberInfo {
  userId: string;
  name: string;
  email: string;
  role: Role;
  joinedAt: number;
}

export interface BoardShareRecord {
  id: string;
  boardId: string;
  token: string;
  role: ShareableRole;
  label: string;
  createdBy: string | null;
  createdAt: number;
  revokedAt: number | null;
}

export class DuplicateEmailError extends Error {
  constructor() {
    super("Email is already registered");
    this.name = "DuplicateEmailError";
  }
}

let pool: Pool | null = null;
let mode: StorageMode = "memory";

const memoryUsers = new Map<string, UserRecord>();
const memoryUsersByEmail = new Map<string, string>();
const memoryBoards = new Map<string, LoadedBoard>();
const memoryMembers = new Map<string, Map<string, { role: Role; joinedAt: number }>>();
const memoryShares = new Map<string, BoardShareRecord>();
const memoryVersions = new Map<string, VersionSnapshot[]>();

function shouldUseSsl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
      return parsed.searchParams.get("sslmode") === "require";
    }
    return parsed.searchParams.get("sslmode") !== "disable";
  } catch {
    return true;
  }
}

function toUint8Array(buf: Buffer): Uint8Array {
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    createdAt: user.createdAt,
  };
}

export function getStorageMode(): StorageMode {
  return mode;
}

export async function initDb(): Promise<StorageMode> {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    mode = "memory";
    pool = null;
    return mode;
  }

  const nextPool = new Pool({
    connectionString,
    ssl: shouldUseSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
    max: 10,
  });

  await nextPool.query("SELECT 1");

  await nextPool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS boards (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Untitled Board',
      owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      object_count INT NOT NULL DEFAULT 0,
      yjs_state BYTEA,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );

    ALTER TABLE boards
      ADD COLUMN IF NOT EXISTS owner_id TEXT REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE boards
      ADD COLUMN IF NOT EXISTS object_count INT NOT NULL DEFAULT 0;

    CREATE TABLE IF NOT EXISTS board_members (
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'commenter', 'viewer')),
      joined_at BIGINT NOT NULL,
      PRIMARY KEY (board_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_board_members_user
      ON board_members (user_id);

    CREATE TABLE IF NOT EXISTS board_shares (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      token TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('editor', 'commenter', 'viewer')),
      label TEXT NOT NULL DEFAULT '',
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at BIGINT NOT NULL,
      revoked_at BIGINT
    );

    CREATE INDEX IF NOT EXISTS idx_board_shares_board
      ON board_shares (board_id);

    CREATE TABLE IF NOT EXISTS board_versions (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      object_count INT NOT NULL,
      yjs_update BYTEA NOT NULL,
      created_at BIGINT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_board_versions_board_created
      ON board_versions (board_id, created_at DESC);
  `);

  pool = nextPool;
  mode = "postgres";
  return mode;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export async function countBoards(): Promise<number> {
  if (!pool) return memoryBoards.size;
  const { rows } = await pool.query<{ count: string }>("SELECT COUNT(*) AS count FROM boards");
  return Number(rows[0]?.count || 0);
}

export async function countUsers(): Promise<number> {
  if (!pool) return memoryUsers.size;
  const { rows } = await pool.query<{ count: string }>("SELECT COUNT(*) AS count FROM users");
  return Number(rows[0]?.count || 0);
}

// --- USERS ---
export async function createUser(input: {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
}): Promise<PublicUser> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim().slice(0, 80);
  const createdAt = Date.now();

  if (!pool) {
    if (memoryUsersByEmail.has(email)) throw new DuplicateEmailError();
    const record: UserRecord = {
      id: input.id,
      email,
      name,
      passwordHash: input.passwordHash,
      createdAt,
    };
    memoryUsers.set(record.id, record);
    memoryUsersByEmail.set(email, record.id);
    return toPublicUser(record);
  }

  try {
    await pool.query(
      `INSERT INTO users (id, email, name, password_hash, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [input.id, email, name, input.passwordHash, createdAt]
    );
  } catch (err) {
    const pgCode = (err as { code?: string })?.code;
    if (pgCode === "23505") throw new DuplicateEmailError();
    throw err;
  }

  return { id: input.id, email, name, createdAt };
}

export async function getUserByEmail(email: string): Promise<UserRecord | null> {
  const normalized = email.trim().toLowerCase();
  if (!pool) {
    const id = memoryUsersByEmail.get(normalized);
    if (!id) return null;
    const u = memoryUsers.get(id);
    return u ? { ...u } : null;
  }

  const { rows } = await pool.query<{
    id: string;
    email: string;
    name: string;
    password_hash: string;
    created_at: string;
  }>("SELECT id, email, name, password_hash, created_at FROM users WHERE email = $1", [normalized]);

  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    passwordHash: row.password_hash,
    createdAt: Number(row.created_at),
  };
}

export async function getUserById(userId: string): Promise<PublicUser | null> {
  if (!pool) {
    const u = memoryUsers.get(userId);
    return u ? toPublicUser(u) : null;
  }

  const { rows } = await pool.query<{
    id: string;
    email: string;
    name: string;
    created_at: string;
  }>("SELECT id, email, name, created_at FROM users WHERE id = $1", [userId]);

  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    createdAt: Number(row.created_at),
  };
}

// --- BOARDS ---
export async function createBoard(input: {
  id: string;
  title: string;
  ownerId: string | null;
}): Promise<BoardSummary> {
  const cleanTitle = input.title.trim().slice(0, 120) || "Untitled Board";
  const now = Date.now();

  if (!pool) {
    const board: LoadedBoard = {
      id: input.id,
      title: cleanTitle,
      ownerId: input.ownerId,
      objectCount: 0,
      state: null,
      createdAt: now,
      updatedAt: now,
    };
    memoryBoards.set(board.id, board);
    if (input.ownerId) {
      const m = new Map<string, { role: Role; joinedAt: number }>();
      m.set(input.ownerId, { role: "owner", joinedAt: now });
      memoryMembers.set(board.id, m);
    }
    return {
      id: board.id,
      title: board.title,
      role: "owner",
      ownerId: board.ownerId,
      objectCount: 0,
      memberCount: input.ownerId ? 1 : 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO boards (id, title, owner_id, object_count, created_at, updated_at)
       VALUES ($1, $2, $3, 0, $4, $4)`,
      [input.id, cleanTitle, input.ownerId, now]
    );
    if (input.ownerId) {
      await client.query(
        `INSERT INTO board_members (board_id, user_id, role, joined_at)
         VALUES ($1, $2, 'owner', $3)`,
        [input.id, input.ownerId, now]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  return {
    id: input.id,
    title: cleanTitle,
    role: "owner",
    ownerId: input.ownerId,
    objectCount: 0,
    memberCount: input.ownerId ? 1 : 0,
    createdAt: now,
    updatedAt: now,
  };
}

export async function loadBoard(boardId: string): Promise<LoadedBoard | null> {
  if (!pool) {
    const b = memoryBoards.get(boardId);
    if (!b) return null;
    return {
      ...b,
      state: b.state ? new Uint8Array(b.state) : null,
    };
  }

  const { rows } = await pool.query<{
    id: string;
    title: string;
    owner_id: string | null;
    object_count: number;
    yjs_state: Buffer | null;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT id, title, owner_id, object_count, yjs_state, created_at, updated_at
     FROM boards WHERE id = $1`,
    [boardId]
  );

  const row = rows[0];
  if (!row) return null;

  return {
    id: row.id,
    title: row.title,
    ownerId: row.owner_id,
    objectCount: Number(row.object_count || 0),
    state: row.yjs_state ? toUint8Array(row.yjs_state) : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function saveBoardState(
  boardId: string,
  title: string,
  state: Uint8Array,
  objectCount = 0
): Promise<void> {
  const now = Date.now();
  const cleanTitle = title.trim().slice(0, 120) || "Untitled Board";

  if (!pool) {
    const existing = memoryBoards.get(boardId);
    memoryBoards.set(boardId, {
      id: boardId,
      title: cleanTitle,
      ownerId: existing?.ownerId ?? null,
      objectCount,
      state: new Uint8Array(state),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    return;
  }

  await pool.query(
    `INSERT INTO boards (id, title, object_count, yjs_state, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $5)
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title,
       object_count = EXCLUDED.object_count,
       yjs_state = EXCLUDED.yjs_state,
       updated_at = EXCLUDED.updated_at`,
    [boardId, cleanTitle, objectCount, Buffer.from(state), now]
  );
}

export async function listBoardsForUser(userId: string): Promise<BoardSummary[]> {
  if (!pool) {
    const results: BoardSummary[] = [];
    for (const [boardId, members] of memoryMembers.entries()) {
      const m = members.get(userId);
      if (!m) continue;
      const b = memoryBoards.get(boardId);
      if (!b) continue;
      results.push({
        id: b.id,
        title: b.title,
        role: m.role,
        ownerId: b.ownerId,
        objectCount: b.objectCount,
        memberCount: members.size,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
      });
    }
    return results.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  const { rows } = await pool.query<{
    id: string;
    title: string;
    role: Role;
    owner_id: string | null;
    object_count: number;
    member_count: string;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT
       b.id,
       b.title,
       m.role,
       b.owner_id,
       b.object_count,
       b.created_at,
       b.updated_at,
       (SELECT COUNT(*) FROM board_members bm WHERE bm.board_id = b.id) AS member_count
     FROM board_members m
     JOIN boards b ON b.id = m.board_id
     WHERE m.user_id = $1
     ORDER BY b.updated_at DESC`,
    [userId]
  );

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    role: r.role,
    ownerId: r.owner_id,
    objectCount: Number(r.object_count || 0),
    memberCount: Number(r.member_count || 0),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
}

export async function deleteBoard(boardId: string): Promise<boolean> {
  if (!pool) {
    const existed = memoryBoards.delete(boardId);
    memoryVersions.delete(boardId);
    memoryMembers.delete(boardId);
    for (const [id, share] of memoryShares.entries()) {
      if (share.boardId === boardId) memoryShares.delete(id);
    }
    return existed;
  }

  const res = await pool.query("DELETE FROM boards WHERE id = $1", [boardId]);
  return (res.rowCount ?? 0) > 0;
}

// --- MEMBERS ---
export async function getBoardMemberRole(boardId: string, userId: string): Promise<Role | null> {
  if (!pool) {
    return memoryMembers.get(boardId)?.get(userId)?.role ?? null;
  }

  const { rows } = await pool.query<{ role: Role }>(
    "SELECT role FROM board_members WHERE board_id = $1 AND user_id = $2",
    [boardId, userId]
  );
  return rows[0]?.role ?? null;
}

export async function addOrUpgradeBoardMember(
  boardId: string,
  userId: string,
  role: Role
): Promise<Role> {
  const now = Date.now();
  if (!pool) {
    let members = memoryMembers.get(boardId);
    if (!members) {
      members = new Map();
      memoryMembers.set(boardId, members);
    }
    const existing = members.get(userId);
    if (existing && ROLE_RANK[existing.role] >= ROLE_RANK[role]) {
      return existing.role;
    }
    members.set(userId, { role, joinedAt: existing?.joinedAt ?? now });
    return role;
  }

  const existing = await getBoardMemberRole(boardId, userId);
  if (existing && ROLE_RANK[existing] >= ROLE_RANK[role]) {
    return existing;
  }

  await pool.query(
    `INSERT INTO board_members (board_id, user_id, role, joined_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (board_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [boardId, userId, role, now]
  );
  return role;
}

export async function listBoardMembers(boardId: string): Promise<BoardMemberInfo[]> {
  if (!pool) {
    const members = memoryMembers.get(boardId);
    if (!members) return [];
    const results: BoardMemberInfo[] = [];
    for (const [userId, info] of members.entries()) {
      const user = memoryUsers.get(userId);
      if (!user) continue;
      results.push({
        userId: user.id,
        name: user.name,
        email: user.email,
        role: info.role,
        joinedAt: info.joinedAt,
      });
    }
    return results.sort((a, b) => ROLE_RANK[b.role] - ROLE_RANK[a.role] || a.joinedAt - b.joinedAt);
  }

  const { rows } = await pool.query<{
    user_id: string;
    name: string;
    email: string;
    role: Role;
    joined_at: string;
  }>(
    `SELECT u.id AS user_id, u.name, u.email, m.role, m.joined_at
     FROM board_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.board_id = $1
     ORDER BY m.joined_at ASC`,
    [boardId]
  );

  return rows
    .map((r) => ({
      userId: r.user_id,
      name: r.name,
      email: r.email,
      role: r.role,
      joinedAt: Number(r.joined_at),
    }))
    .sort((a, b) => ROLE_RANK[b.role] - ROLE_RANK[a.role] || a.joinedAt - b.joinedAt);
}

export async function updateBoardMemberRole(
  boardId: string,
  userId: string,
  role: ShareableRole
): Promise<boolean> {
  if (!pool) {
    const members = memoryMembers.get(boardId);
    const cur = members?.get(userId);
    if (!cur) return false;
    members!.set(userId, { ...cur, role });
    return true;
  }

  const res = await pool.query(
    "UPDATE board_members SET role = $3 WHERE board_id = $1 AND user_id = $2",
    [boardId, userId, role]
  );
  return (res.rowCount ?? 0) > 0;
}

export async function removeBoardMember(boardId: string, userId: string): Promise<boolean> {
  if (!pool) {
    return memoryMembers.get(boardId)?.delete(userId) ?? false;
  }

  const res = await pool.query(
    "DELETE FROM board_members WHERE board_id = $1 AND user_id = $2",
    [boardId, userId]
  );
  return (res.rowCount ?? 0) > 0;
}

// --- SHARE LINKS ---
export async function createBoardShare(input: {
  id: string;
  boardId: string;
  token: string;
  role: ShareableRole;
  label: string;
  createdBy: string | null;
}): Promise<BoardShareRecord> {
  const createdAt = Date.now();
  const label = input.label.trim().slice(0, 80);

  if (!pool) {
    const record: BoardShareRecord = {
      id: input.id,
      boardId: input.boardId,
      token: input.token,
      role: input.role,
      label,
      createdBy: input.createdBy,
      createdAt,
      revokedAt: null,
    };
    memoryShares.set(record.id, record);
    return { ...record };
  }

  await pool.query(
    `INSERT INTO board_shares (id, board_id, token, role, label, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [input.id, input.boardId, input.token, input.role, label, input.createdBy, createdAt]
  );

  return {
    id: input.id,
    boardId: input.boardId,
    token: input.token,
    role: input.role,
    label,
    createdBy: input.createdBy,
    createdAt,
    revokedAt: null,
  };
}

export async function listBoardShares(boardId: string): Promise<BoardShareRecord[]> {
  if (!pool) {
    return Array.from(memoryShares.values())
      .filter((s) => s.boardId === boardId && s.revokedAt === null)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((s) => ({ ...s }));
  }

  const { rows } = await pool.query<{
    id: string;
    board_id: string;
    token: string;
    role: ShareableRole;
    label: string;
    created_by: string | null;
    created_at: string;
    revoked_at: string | null;
  }>(
    `SELECT id, board_id, token, role, label, created_by, created_at, revoked_at
     FROM board_shares
     WHERE board_id = $1 AND revoked_at IS NULL
     ORDER BY created_at DESC`,
    [boardId]
  );

  return rows.map((r) => ({
    id: r.id,
    boardId: r.board_id,
    token: r.token,
    role: r.role,
    label: r.label,
    createdBy: r.created_by,
    createdAt: Number(r.created_at),
    revokedAt: r.revoked_at ? Number(r.revoked_at) : null,
  }));
}

export async function getShareByToken(
  token: string
): Promise<{ share: BoardShareRecord; boardTitle: string } | null> {
  if (!pool) {
    const share = Array.from(memoryShares.values()).find(
      (s) => s.token === token && s.revokedAt === null
    );
    if (!share) return null;
    const board = memoryBoards.get(share.boardId);
    if (!board) return null;
    return { share: { ...share }, boardTitle: board.title };
  }

  const { rows } = await pool.query<{
    id: string;
    board_id: string;
    token: string;
    role: ShareableRole;
    label: string;
    created_by: string | null;
    created_at: string;
    revoked_at: string | null;
    board_title: string;
  }>(
    `SELECT
       s.id, s.board_id, s.token, s.role, s.label, s.created_by, s.created_at, s.revoked_at,
       b.title AS board_title
     FROM board_shares s
     JOIN boards b ON b.id = s.board_id
     WHERE s.token = $1 AND s.revoked_at IS NULL`,
    [token]
  );

  const r = rows[0];
  if (!r) return null;
  return {
    share: {
      id: r.id,
      boardId: r.board_id,
      token: r.token,
      role: r.role,
      label: r.label,
      createdBy: r.created_by,
      createdAt: Number(r.created_at),
      revokedAt: r.revoked_at ? Number(r.revoked_at) : null,
    },
    boardTitle: r.board_title,
  };
}

export async function isShareActive(boardId: string, shareId: string): Promise<boolean> {
  if (!pool) {
    const s = memoryShares.get(shareId);
    return Boolean(s && s.boardId === boardId && s.revokedAt === null);
  }

  const { rows } = await pool.query<{ ok: number }>(
    `SELECT 1 AS ok FROM board_shares
     WHERE id = $1 AND board_id = $2 AND revoked_at IS NULL`,
    [shareId, boardId]
  );
  return rows.length > 0;
}

export async function revokeBoardShare(boardId: string, shareId: string): Promise<boolean> {
  const now = Date.now();
  if (!pool) {
    const s = memoryShares.get(shareId);
    if (!s || s.boardId !== boardId || s.revokedAt !== null) return false;
    memoryShares.set(shareId, { ...s, revokedAt: now });
    return true;
  }

  const res = await pool.query(
    `UPDATE board_shares SET revoked_at = $3
     WHERE id = $1 AND board_id = $2 AND revoked_at IS NULL`,
    [shareId, boardId, now]
  );
  return (res.rowCount ?? 0) > 0;
}

// --- VERSIONS ---
export async function listVersions(boardId: string): Promise<VersionMeta[]> {
  if (!pool) {
    return (memoryVersions.get(boardId) || []).map((v) => ({
      id: v.id,
      label: v.label,
      createdAt: v.createdAt,
      objectCount: v.objectCount,
    }));
  }

  const { rows } = await pool.query<{
    id: string;
    label: string;
    object_count: number;
    created_at: string;
  }>(
    `SELECT id, label, object_count, created_at
     FROM board_versions
     WHERE board_id = $1
     ORDER BY created_at DESC, id DESC`,
    [boardId]
  );

  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    objectCount: Number(r.object_count),
    createdAt: Number(r.created_at),
  }));
}

export async function getVersionById(
  boardId: string,
  versionId: string
): Promise<VersionSnapshot | null> {
  if (!pool) {
    const found = (memoryVersions.get(boardId) || []).find((v) => v.id === versionId);
    return found ? { ...found, update: new Uint8Array(found.update) } : null;
  }

  const { rows } = await pool.query<{
    id: string;
    label: string;
    object_count: number;
    yjs_update: Buffer;
    created_at: string;
  }>(
    `SELECT id, label, object_count, yjs_update, created_at
     FROM board_versions
     WHERE board_id = $1 AND id = $2`,
    [boardId, versionId]
  );

  const row = rows[0];
  if (!row) return null;

  return {
    id: row.id,
    label: row.label,
    objectCount: Number(row.object_count),
    createdAt: Number(row.created_at),
    update: toUint8Array(row.yjs_update),
  };
}

export async function saveVersion(
  boardId: string,
  snapshot: VersionSnapshot,
  maxKeep = 30
): Promise<void> {
  if (!pool) {
    const list = memoryVersions.get(boardId) || [];
    list.unshift({ ...snapshot, update: new Uint8Array(snapshot.update) });
    memoryVersions.set(boardId, list.slice(0, maxKeep));
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO boards (id, title, object_count, created_at, updated_at)
       VALUES ($1, 'Untitled Board', $2, $3, $3)
       ON CONFLICT (id) DO NOTHING`,
      [boardId, snapshot.objectCount, snapshot.createdAt]
    );
    await client.query(
      `INSERT INTO board_versions (id, board_id, label, object_count, yjs_update, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        snapshot.id,
        boardId,
        snapshot.label,
        snapshot.objectCount,
        Buffer.from(snapshot.update),
        snapshot.createdAt,
      ]
    );
    await client.query(
      `DELETE FROM board_versions
       WHERE board_id = $1
         AND id NOT IN (
           SELECT id FROM board_versions
           WHERE board_id = $1
           ORDER BY created_at DESC, id DESC
           LIMIT $2
         )`,
      [boardId, maxKeep]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteVersion(boardId: string, versionId: string): Promise<number> {
  if (!pool) {
    const next = (memoryVersions.get(boardId) || []).filter((v) => v.id !== versionId);
    memoryVersions.set(boardId, next);
    return next.length;
  }

  await pool.query("DELETE FROM board_versions WHERE board_id = $1 AND id = $2", [
    boardId,
    versionId,
  ]);
  const { rows } = await pool.query<{ count: string }>(
    "SELECT COUNT(*) AS count FROM board_versions WHERE board_id = $1",
    [boardId]
  );
  return Number(rows[0]?.count || 0);
}

export async function clearVersions(boardId: string): Promise<void> {
  if (!pool) {
    memoryVersions.set(boardId, []);
    return;
  }
  await pool.query("DELETE FROM board_versions WHERE board_id = $1", [boardId]);
}