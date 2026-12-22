import crypto from "crypto";
import jwt from "jsonwebtoken";

export type Role = "owner" | "editor" | "commenter" | "viewer";
export type ShareableRole = Exclude<Role, "owner">;

export const ROLE_RANK: Record<Role, number> = {
  viewer: 1,
  commenter: 2,
  editor: 3,
  owner: 4,
};

export interface UserTokenPayload {
  kind: "user";
  userId: string;
  email: string;
  name: string;
}

export interface BoardTokenPayload {
  kind?: "board";
  userId: string;
  boardId: string;
  role: Role;
  name: string;
  shareId?: string;
}

export type TokenPayload = UserTokenPayload | BoardTokenPayload;

export interface RequestAuth {
  kind: "user" | "board";
  userId: string;
  boardId: string;
  role: Role;
  name: string;
  shareId?: string;
}

const VALID_ROLES: Role[] = ["owner", "editor", "commenter", "viewer"];
const SHAREABLE_ROLES: ShareableRole[] = ["editor", "commenter", "viewer"];

export function isValidRole(value: unknown): value is Role {
  return typeof value === "string" && VALID_ROLES.includes(value as Role);
}

export function isShareableRole(value: unknown): value is ShareableRole {
  return typeof value === "string" && SHAREABLE_ROLES.includes(value as ShareableRole);
}

function scryptAsync(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await scryptAsync(password, salt);
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex || !/^[0-9a-f]+$/i.test(keyHex)) return false;

  const expected = Buffer.from(keyHex, "hex");
  const derived = await scryptAsync(password, salt);
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateShareToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function signUserToken(
  payload: Omit<UserTokenPayload, "kind">,
  secret: string
): string {
  const full: UserTokenPayload = { kind: "user", ...payload };
  return jwt.sign(full, secret, { expiresIn: "7d" });
}

export function signBoardToken(
  payload: Omit<BoardTokenPayload, "kind">,
  secret: string
): string {
  const full: BoardTokenPayload = { kind: "board", ...payload };
  return jwt.sign(full, secret, { expiresIn: "7d" });
}

export function verifyToken(token: string, secret: string): TokenPayload | null {
  try {
    const decoded = jwt.verify(token, secret);
    if (!decoded || typeof decoded !== "object") return null;
    return decoded as TokenPayload;
  } catch {
    return null;
  }
}

export function isUserTokenPayload(payload: TokenPayload): payload is UserTokenPayload {
  return payload.kind === "user" && typeof (payload as UserTokenPayload).userId === "string";
}

export function isBoardTokenPayload(payload: TokenPayload): payload is BoardTokenPayload {
  if (payload.kind === "user") return false;
  return (
    typeof payload.boardId === "string" &&
    typeof payload.userId === "string" &&
    isValidRole(payload.role)
  );
}