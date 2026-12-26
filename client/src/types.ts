export type Role = "owner" | "editor" | "commenter" | "viewer";
export type Tool = "select" | "hand" | "arrow" | "comment" | "pen" | "highlighter" | "eraser";
export type ObjectType = "sticky" | "rect" | "ellipse" | "text" | "frame" | "connector" | "stroke" | "image";
export type ShapeKind = "box" | "diamond" | "pill" | "card" | "badge";
export type FontFamilyKey = "sans" | "serif" | "mono" | "hand";
export type StrokeStyle = "solid" | "dashed" | "none";
export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export type Side = "top" | "right" | "bottom" | "left";
export type SidebarTab = "elements" | "text" | "templates" | "layers" | null;

export interface Point2D {
  x: number;
  y: number;
}

export interface BoardObject {
  id: string;
  type: ObjectType;
  shapeKind?: ShapeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color?: string;
  zIndex?: number;
  locked?: boolean;
  hidden?: boolean;
  fontSize?: "sm" | "md" | "lg";
  fontSizePx?: number;
  fontFamily?: FontFamilyKey;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  align?: "left" | "center" | "right";
  textColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: StrokeStyle;
  borderRadius?: number;
  opacity?: number;
  rotation?: number;
  fromId?: string;
  toId?: string;
  points?: Point2D[];
  isHighlighter?: boolean;
  imageUrl?: string;
  groupId?: string;
  label?: string;
}

export interface CommentPin {
  id: string;
  x: number;
  y: number;
  text: string;
  author: string;
  authorId?: string;
  color: string;
  resolved: boolean;
  createdAt: number;
}

export interface VersionMeta {
  id: string;
  label: string;
  createdAt: number;
  objectCount: number;
}

export interface MentionNotification {
  id: string;
  commentId: string;
  author: string;
  text: string;
  time: string;
  read: boolean;
}

export interface RemoteCursor {
  userId: string;
  name: string;
  color: string;
  x: number;
  y: number;
  lastSeen: number;
}

export interface AiJobStatus {
  id: string;
  task: "cluster" | "diagram" | "summary" | "critique";
  status: "queued" | "running" | "done" | "error";
  progress: number;
  message: string;
}

export interface AiLogEntry {
  id: string;
  time: string;
  text: string;
  kind: "info" | "done" | "error";
}

export interface AlignGuide {
  axis: "x" | "y";
  pos: number;
  from: number;
  to: number;
}

export const COLORS: Record<ObjectType, string> = {
  sticky: "#FEF08A",
  rect: "#BFDBFE",
  ellipse: "#BBF7D0",
  text: "transparent",
  frame: "#F1F5F9",
  connector: "#475569",
  stroke: "transparent",
  image: "transparent",
};

export const SWATCHES = [
  "#FEF08A",
  "#BFDBFE",
  "#BBF7D0",
  "#FBCFE8",
  "#DDD6FE",
  "#FED7AA",
  "#FFFFFF",
  "#F1F5F9",
  "#1E293B",
  "transparent",
];

export const TEXT_SWATCHES = [
  "#0F172A",
  "#334155",
  "#FFFFFF",
  "#2563EB",
  "#7C3AED",
  "#DB2777",
  "#059669",
  "#DC2626",
];

export const CURSOR_PALETTE = [
  "#2563EB",
  "#DB2777",
  "#059669",
  "#D97706",
  "#7C3AED",
  "#DC2626",
];

export const FONT_FAMILIES: Record<FontFamilyKey, { label: string; css: string }> = {
  sans: { label: "Sans", css: "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif" },
  serif: { label: "Serif", css: "Georgia, Cambria, ui-serif, serif" },
  mono: { label: "Mono", css: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace" },
  hand: { label: "Handwritten", css: "'Caveat', 'Segoe Print', 'Bradley Hand', cursive" },
};

export function resolveFontSize(obj: BoardObject): number {
  if (typeof obj.fontSizePx === "number" && Number.isFinite(obj.fontSizePx)) {
    return Math.min(72, Math.max(10, Math.round(obj.fontSizePx)));
  }
  if (obj.fontSize === "lg") return 18;
  if (obj.fontSize === "sm") return 12;
  return obj.type === "frame" ? 12 : 14;
}

export function resolveFontFamilyCss(obj: BoardObject): string {
  return FONT_FAMILIES[obj.fontFamily || "sans"].css;
}

export function resolveRadius(obj: BoardObject): number {
  if (typeof obj.borderRadius === "number") return obj.borderRadius;
  if (obj.type === "ellipse" || obj.shapeKind === "pill" || obj.shapeKind === "badge") return 9999;
  if (obj.type === "sticky") return 8;
  if (obj.shapeKind === "card") return 16;
  return 10;
}

export function resolveStrokeWidth(obj: BoardObject): number {
  if (obj.strokeStyle === "none") return 0;
  if (typeof obj.strokeWidth === "number") return obj.strokeWidth;
  if (obj.type === "text" || obj.type === "image") return 0;
  if (obj.type === "stroke") return obj.isHighlighter ? 18 : 3;
  if (obj.type === "frame") return 2;
  return 1.5;
}

export function resolveStrokeStyle(obj: BoardObject): StrokeStyle {
  if (obj.strokeStyle) return obj.strokeStyle;
  if (obj.type === "text" || obj.type === "image") return "none";
  if (obj.type === "frame") return "dashed";
  return "solid";
}

export function resolveTextColor(obj: BoardObject, darkMode: boolean): string {
  if (obj.textColor) return obj.textColor;
  if (obj.type === "text" && (!obj.color || obj.color === "transparent")) {
    return darkMode ? "#F1F5F9" : "#0F172A";
  }
  if (obj.color === "#1E293B" || obj.color === "#0F172A") return "#F8FAFC";
  return obj.type === "frame" ? "#475569" : "#0F172A";
}

export function getRoleFromToken(jwtToken: string): Role {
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

export function getEdgeAnchor(obj: BoardObject, targetX: number, targetY: number) {
  const cx = obj.x + obj.w / 2;
  const cy = obj.y + obj.h / 2;
  const dx = targetX - cx;
  const dy = targetY - cy;
  if (Math.abs(dx) * obj.h > Math.abs(dy) * obj.w) {
    return dx >= 0 ? { x: obj.x + obj.w, y: cy } : { x: obj.x, y: cy };
  }
  return dy >= 0 ? { x: cx, y: obj.y + obj.h } : { x: cx, y: obj.y };
}

export function getSideAnchor(obj: BoardObject, side: Side) {
  const cx = obj.x + obj.w / 2;
  const cy = obj.y + obj.h / 2;
  if (side === "top") return { x: cx, y: obj.y };
  if (side === "bottom") return { x: cx, y: obj.y + obj.h };
  if (side === "left") return { x: obj.x, y: cy };
  return { x: obj.x + obj.w, y: cy };
}

export function pointsToSvgPath(points: Point2D[]): string {
  if (!points.length) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y} L ${points[0].x + 0.1} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i].x + points[i + 1].x) / 2;
    const my = (points[i].y + points[i + 1].y) / 2;
    d += ` Q ${points[i].x} ${points[i].y} ${mx} ${my}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

export function distanceToSegment(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function computeAlignGuides(
  box: { x: number; y: number; w: number; h: number },
  others: BoardObject[],
  threshold: number
): { dx: number; dy: number; guides: AlignGuide[] } {
  const bX = [box.x, box.x + box.w / 2, box.x + box.w];
  const bY = [box.y, box.y + box.h / 2, box.y + box.h];

  let bestDx: number | null = null;
  let bestDistX = threshold;
  let matchX: { pos: number; other: BoardObject } | null = null;

  let bestDy: number | null = null;
  let bestDistY = threshold;
  let matchY: { pos: number; other: BoardObject } | null = null;

  for (const o of others) {
    const oX = [o.x, o.x + o.w / 2, o.x + o.w];
    const oY = [o.y, o.y + o.h / 2, o.y + o.h];

    for (const bx of bX) {
      for (const ox of oX) {
        const d = ox - bx;
        if (Math.abs(d) < bestDistX) {
          bestDistX = Math.abs(d);
          bestDx = d;
          matchX = { pos: ox, other: o };
        }
      }
    }

    for (const by of bY) {
      for (const oy of oY) {
        const d = oy - by;
        if (Math.abs(d) < bestDistY) {
          bestDistY = Math.abs(d);
          bestDy = d;
          matchY = { pos: oy, other: o };
        }
      }
    }
  }

  const guides: AlignGuide[] = [];
  if (matchX && bestDx !== null) {
    guides.push({
      axis: "x",
      pos: matchX.pos,
      from: Math.min(box.y, matchX.other.y) - 24,
      to: Math.max(box.y + box.h, matchX.other.y + matchX.other.h) + 24,
    });
  }
  if (matchY && bestDy !== null) {
    const mx = matchX as { pos: number; other: BoardObject } | null;
    guides.push({
      axis: "y",
      pos: matchY.pos,
      from: Math.min(box.x, mx ? mx.other.x : box.x) - 24,
      to: Math.max(box.x + box.w, mx ? mx.other.x + mx.other.w : box.x + box.w) + 24,
    });
  }

  return { dx: bestDx ?? 0, dy: bestDy ?? 0, guides };
}

export function buildTemplateItems(kind: "architecture" | "retro" | "roadmap" | "flowchart"): {
  title: string;
  items: BoardObject[];
} {
  if (kind === "architecture") {
    const n1: BoardObject = { id: crypto.randomUUID(), type: "rect", shapeKind: "card", x: 100, y: 220, w: 170, h: 90, text: "Web / Mobile\nClient", color: "#BFDBFE", bold: true, align: "center", zIndex: 2 };
    const n2: BoardObject = { id: crypto.randomUUID(), type: "rect", shapeKind: "card", x: 350, y: 220, w: 170, h: 90, text: "API Gateway\n& Auth", color: "#DDD6FE", bold: true, align: "center", zIndex: 2 };
    const n3: BoardObject = { id: crypto.randomUUID(), type: "rect", shapeKind: "card", x: 600, y: 120, w: 170, h: 90, text: "Core Service\n(Node / Java)", color: "#FEF08A", bold: true, align: "center", zIndex: 2 };
    const n4: BoardObject = { id: crypto.randomUUID(), type: "rect", shapeKind: "card", x: 600, y: 320, w: 170, h: 90, text: "AI Worker\nQueue", color: "#FBCFE8", bold: true, align: "center", zIndex: 2 };
    const n5: BoardObject = { id: crypto.randomUUID(), type: "rect", shapeKind: "card", x: 860, y: 220, w: 170, h: 90, text: "Redis + Primary\nDatabase", color: "#BBF7D0", bold: true, align: "center", zIndex: 2 };
    return {
      title: "Microservices Architecture",
      items: [
        n1, n2, n3, n4, n5,
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: n1.id, toId: n2.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: n2.id, toId: n3.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: n2.id, toId: n4.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: n3.id, toId: n5.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: n4.id, toId: n5.id, zIndex: 1 },
      ],
    };
  }
  if (kind === "retro") {
    return {
      title: "Sprint Retrospective",
      items: [
        { id: crypto.randomUUID(), type: "frame", x: 80, y: 120, w: 280, h: 400, text: "WENT WELL", color: "#ECFDF5", zIndex: 0 },
        { id: crypto.randomUUID(), type: "frame", x: 400, y: 120, w: 280, h: 400, text: "TO IMPROVE", color: "#FEF3C7", zIndex: 0 },
        { id: crypto.randomUUID(), type: "frame", x: 720, y: 120, w: 280, h: 400, text: "ACTION ITEMS", color: "#EFF6FF", zIndex: 0 },
        { id: crypto.randomUUID(), type: "sticky", x: 110, y: 180, w: 220, h: 110, text: "Zero-downtime release!", color: "#BBF7D0", align: "left", zIndex: 2 },
        { id: crypto.randomUUID(), type: "sticky", x: 430, y: 180, w: 220, h: 110, text: "Need faster CI checks", color: "#FEF08A", align: "left", zIndex: 2 },
        { id: crypto.randomUUID(), type: "sticky", x: 750, y: 180, w: 220, h: 110, text: "Add automated eval script", color: "#BFDBFE", align: "left", zIndex: 2 },
      ],
    };
  }
  if (kind === "flowchart") {
    const start: BoardObject = { id: crypto.randomUUID(), type: "rect", shapeKind: "pill", x: 100, y: 220, w: 140, h: 64, text: "Start", color: "#BBF7D0", bold: true, align: "center", zIndex: 2 };
    const step: BoardObject = { id: crypto.randomUUID(), type: "rect", x: 300, y: 212, w: 160, h: 80, text: "Validate Request", color: "#BFDBFE", bold: true, align: "center", zIndex: 2 };
    const dec: BoardObject = { id: crypto.randomUUID(), type: "rect", shapeKind: "diamond", x: 520, y: 180, w: 150, h: 144, text: "Valid?", color: "#FEF08A", bold: true, align: "center", zIndex: 2 };
    const ok: BoardObject = { id: crypto.randomUUID(), type: "rect", shapeKind: "card", x: 740, y: 120, w: 160, h: 72, text: "Commit CRDT", color: "#DDD6FE", bold: true, align: "center", zIndex: 2 };
    const err: BoardObject = { id: crypto.randomUUID(), type: "rect", shapeKind: "card", x: 740, y: 310, w: 160, h: 72, text: "Return 403", color: "#FBCFE8", bold: true, align: "center", zIndex: 2 };
    return {
      title: "Decision Flowchart",
      items: [
        start, step, dec, ok, err,
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: start.id, toId: step.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: step.id, toId: dec.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: dec.id, toId: ok.id, zIndex: 1 },
        { id: crypto.randomUUID(), type: "connector", x: 0, y: 0, w: 10, h: 10, text: "", fromId: dec.id, toId: err.id, zIndex: 1 },
      ],
    };
  }
  return {
    title: "Q1 Product Roadmap",
    items: [
      { id: crypto.randomUUID(), type: "frame", x: 80, y: 140, w: 300, h: 320, text: "NOW (M1)", color: "#EFF6FF", zIndex: 0 },
      { id: crypto.randomUUID(), type: "frame", x: 420, y: 140, w: 300, h: 320, text: "NEXT (M2)", color: "#F5F3FF", zIndex: 0 },
      { id: crypto.randomUUID(), type: "frame", x: 760, y: 140, w: 300, h: 320, text: "LATER (M3)", color: "#F1F5F9", zIndex: 0 },
      { id: crypto.randomUUID(), type: "rect", shapeKind: "card", x: 110, y: 200, w: 240, h: 80, text: "Real-Time CRDT Sync", color: "#BFDBFE", bold: true, zIndex: 2 },
      { id: crypto.randomUUID(), type: "rect", shapeKind: "card", x: 450, y: 200, w: 240, h: 80, text: "AI Facilitator Studio", color: "#DDD6FE", bold: true, zIndex: 2 },
      { id: crypto.randomUUID(), type: "rect", shapeKind: "card", x: 790, y: 200, w: 240, h: 80, text: "Enterprise SSO & Audit", color: "#FED7AA", bold: true, zIndex: 2 },
    ],
  };
}

function escapeXml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function buildBoardSvg(objects: BoardObject[], darkMode: boolean) {
  const visible = objects.filter((o) => !o.hidden);
  const boxes = visible.filter((o) => o.type !== "connector" && o.type !== "stroke");
  const strokes = visible.filter((o) => o.type === "stroke");
  const nodesById = new Map<string, BoardObject>();
  boxes.forEach((o) => nodesById.set(o.id, o));

  const sortedNodes = [...boxes].sort((a, b) => {
    if (a.type === "frame" && b.type !== "frame") return -1;
    if (a.type !== "frame" && b.type === "frame") return 1;
    return (a.zIndex || 0) - (b.zIndex || 0);
  });

  const strokeBounds = strokes.flatMap((s) => s.points || []);
  const pad = 60;
  const allX = [...boxes.flatMap((o) => [o.x, o.x + o.w]), ...strokeBounds.map((p) => p.x)];
  const allY = [...boxes.flatMap((o) => [o.y, o.y + o.h]), ...strokeBounds.map((p) => p.y)];
  const minX = allX.length ? Math.min(...allX) - pad : 0;
  const minY = allY.length ? Math.min(...allY) - pad : 0;
  const maxX = allX.length ? Math.max(...allX) + pad : 800;
  const maxY = allY.length ? Math.max(...allY) + pad : 600;
  const width = Math.max(400, Math.round(maxX - minX));
  const height = Math.max(300, Math.round(maxY - minY));
  const bg = darkMode ? "#020617" : "#F8FAFC";
  const defaultConn = darkMode ? "#94A3B8" : "#475569";

  const lines: string[] = [];
  lines.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}">`);
  lines.push(`<defs><marker id="arr" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="${defaultConn}"/></marker></defs>`);
  lines.push(`<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${bg}" />`);

  visible
    .filter((o) => o.type === "connector")
    .forEach((c) => {
      const col = c.strokeColor || defaultConn;
      const sw = c.strokeWidth || 2.5;
      const dash = c.strokeStyle === "dashed" ? ` stroke-dasharray="7 5"` : "";
      if (c.fromId && c.toId) {
        const a = nodesById.get(c.fromId);
        const b = nodesById.get(c.toId);
        if (!a || !b) return;
        const start = getEdgeAnchor(a, b.x + b.w / 2, b.y + b.h / 2);
        const end = getEdgeAnchor(b, a.x + a.w / 2, a.y + a.h / 2);
        const mx = (start.x + end.x) / 2;
        const my = (start.y + end.y) / 2;
        lines.push(`<path d="M ${start.x} ${start.y} C ${mx} ${start.y}, ${mx} ${end.y}, ${end.x} ${end.y}" fill="none" stroke="${col}" stroke-width="${sw}"${dash} marker-end="url(#arr)" />`);
        const label = (c.label || c.text || "").trim();
        if (label) {
          lines.push(`<rect x="${mx - 36}" y="${my - 10}" width="72" height="20" rx="6" fill="${bg}" stroke="${col}" stroke-width="1" />`);
          lines.push(`<text x="${mx}" y="${my + 1}" text-anchor="middle" dominant-baseline="middle" font-size="11" font-family="Inter, sans-serif" fill="${defaultConn}">${escapeXml(label)}</text>`);
        }
      } else {
        lines.push(`<line x1="${c.x}" y1="${c.y + (c.h || 4) / 2}" x2="${c.x + Math.max(12, c.w)}" y2="${c.y + (c.h || 4) / 2}" stroke="${col}" stroke-width="${sw}"${dash} marker-end="url(#arr)" />`);
      }
    });

  sortedNodes.forEach((o) => {
    const fill = o.color || COLORS[o.type];
    const strokeW = resolveStrokeWidth(o);
    const strokeS = resolveStrokeStyle(o);
    const strokeCol = o.strokeColor || (o.type === "frame" ? "#94A3B8" : "#64748B");
    const dash = strokeS === "dashed" ? ` stroke-dasharray="6 4"` : "";
    const op = typeof o.opacity === "number" ? o.opacity : 1;
    const cx = o.x + o.w / 2;
    const cy = o.y + o.h / 2;
    const rot = o.rotation ? ` transform="rotate(${o.rotation} ${cx} ${cy})"` : "";
    const r = Math.min(resolveRadius(o), Math.min(o.w, o.h) / 2);

    lines.push(`<g opacity="${op}"${rot}>`);
    if (o.type === "image" && o.imageUrl) {
      lines.push(`<image href="${escapeXml(o.imageUrl)}" x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" preserveAspectRatio="xMidYMid meet" />`);
    } else if (o.type === "ellipse") {
      lines.push(`<ellipse cx="${cx}" cy="${cy}" rx="${o.w / 2}" ry="${o.h / 2}" fill="${fill}" stroke="${strokeCol}" stroke-width="${strokeW}"${dash} />`);
    } else if (o.shapeKind === "diamond") {
      lines.push(`<polygon points="${cx},${o.y} ${o.x + o.w},${cy} ${cx},${o.y + o.h} ${o.x},${cy}" fill="${fill}" stroke="${strokeCol}" stroke-width="${strokeW}"${dash} />`);
    } else {
      lines.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="${r}" fill="${fill}" stroke="${strokeCol}" stroke-width="${strokeW}"${dash} />`);
    }

    if (o.type !== "image") {
      const fontSize = resolveFontSize(o);
      const fontFamily = resolveFontFamilyCss(o);
      const fontWeight = o.bold ? "700" : "500";
      const fontStyle = o.italic ? "italic" : "normal";
      const deco = [o.underline ? "underline" : "", o.strikethrough ? "line-through" : ""].filter(Boolean).join(" ");
      const textCol = resolveTextColor(o, darkMode);
      const textLines = (o.text || "").split("\n");
      const startY = o.type === "frame" ? o.y + 22 : cy - ((textLines.length - 1) * (fontSize + 5)) / 2;
      const align = o.type === "frame" ? "left" : o.align || "center";
      const xPos = align === "left" ? o.x + 14 : align === "right" ? o.x + o.w - 14 : cx;
      const anchor = align === "left" ? "start" : align === "right" ? "end" : "middle";

      textLines.forEach((line, idx) => {
        lines.push(
          `<text x="${xPos}" y="${startY + idx * (fontSize + 5)}" text-anchor="${anchor}" dominant-baseline="middle" font-family="${escapeXml(fontFamily)}" font-size="${fontSize}" font-weight="${fontWeight}" font-style="${fontStyle}"${deco ? ` text-decoration="${deco}"` : ""} fill="${textCol}">${escapeXml(line)}</text>`
        );
      });
    }
    lines.push(`</g>`);
  });

  strokes.forEach((s) => {
    if (!s.points?.length) return;
    const d = pointsToSvgPath(s.points);
    const col = s.strokeColor || (s.isHighlighter ? "#FACC15" : defaultConn);
    const sw = resolveStrokeWidth(s);
    const op = s.isHighlighter ? 0.35 : (typeof s.opacity === "number" ? s.opacity : 1);
    lines.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}" />`);
  });

  lines.push(`</svg>`);
  return { svg: lines.join("\n"), width, height };
}

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function createVoiceStickyListener(
  onTranscript: (sticky: BoardObject) => void,
  opts?: { x?: number; y?: number; color?: string; lang?: string }
): { supported: boolean; start: () => void; stop: () => void } {
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
  if (!Ctor) {
    return { supported: false, start: () => {}, stop: () => {} };
  }

  const rec = new Ctor();
  rec.lang = opts?.lang || "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 1;

  rec.onresult = (ev) => {
    const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
    if (!transcript) return;
    onTranscript({
      id: crypto.randomUUID(),
      type: "sticky",
      x: opts?.x ?? 160,
      y: opts?.y ?? 160,
      w: 200,
      h: 140,
      text: transcript,
      color: opts?.color ?? COLORS.sticky,
      align: "left",
      zIndex: 2,
    });
  };

  return {
    supported: true,
    start: () => rec.start(),
    stop: () => rec.stop(),
  };
}