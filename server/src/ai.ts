import { v4 as uuidv4 } from "uuid";

export interface BoardObject {
  id: string;
  type: "sticky" | "rect" | "ellipse" | "text" | "connector" | "frame";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color?: string;
  from?: string;
  to?: string;
  updatedAt?: number;
}

export type AiTaskType = "cluster" | "diagram" | "summary";

const THEME_RULES: { label: string; color: string; keywords: string[] }[] = [
  { label: "Backend & API", color: "#BFDBFE", keywords: ["api", "server", "db", "database", "auth", "redis", "scale", "crdt", "sync", "websocket"] },
  { label: "Frontend & UX", color: "#FBCFE8", keywords: ["ui", "ux", "design", "canvas", "button", "zoom", "pan", "theme", "color", "layout"] },
  { label: "Bugs & Risks", color: "#FECACA", keywords: ["bug", "fix", "error", "slow", "issue", "crash", "risk", "block", "fail"] },
  { label: "Ideas & Growth", color: "#BBF7D0", keywords: ["idea", "growth", "user", "launch", "ai", "feature", "export", "template"] },
];

export function clusterStickies(objects: BoardObject[]): BoardObject[] {
  const stickies = objects.filter((o) => o.type === "sticky");
  if (stickies.length === 0) return [];

  const buckets = new Map<string, { color: string; items: BoardObject[] }>();

  for (const s of stickies) {
    const lower = (s.text || "").toLowerCase();
    const match = THEME_RULES.find((r) => r.keywords.some((k) => lower.includes(k)));
    const label = match ? match.label : "General Notes";
    const color = match ? match.color : "#FDE68A";
    if (!buckets.has(label)) buckets.set(label, { color, items: [] });
    buckets.get(label)!.items.push(s);
  }

  const updates: BoardObject[] = [];
  let colIndex = 0;

  for (const [label, group] of buckets.entries()) {
    const frameX = 80 + colIndex * 460;
    const frameY = 80;
    const cols = 2;
    const rows = Math.max(1, Math.ceil(group.items.length / cols));
    const frameW = 420;
    const frameH = 100 + rows * 200;

    updates.push({
      id: uuidv4(),
      type: "frame",
      x: frameX,
      y: frameY,
      w: frameW,
      h: frameH,
      text: label,
      color: "#F1F5F9",
      updatedAt: Date.now(),
    });

    group.items.forEach((item, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      updates.push({
        ...item,
        x: frameX + 20 + c * 195,
        y: frameY + 60 + r * 195,
        color: group.color,
        updatedAt: Date.now(),
      });
    });

    colIndex++;
  }

  return updates;
}

export function textToDiagram(prompt: string): BoardObject[] {
  const clean = prompt.trim() || "Client -> API Gateway -> Database";
  // Split on arrows, commas, or "then"
  const rawSteps = clean
    .split(/\s*(?:->|→|,|\bthen\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const steps =
    rawSteps.length >= 2
      ? rawSteps
      : [
          "Client (Browser)",
          "Load Balancer / Gateway",
          "App Service",
          "Cache (Redis)",
          "Primary Database",
        ];

  const created: BoardObject[] = [];
  const nodes: BoardObject[] = [];
  const startX = 120;
  const startY = 220;
  const gapX = 240;

  steps.forEach((label, i) => {
    const node: BoardObject = {
      id: uuidv4(),
      type: "rect",
      x: startX + i * gapX,
      y: startY,
      w: 180,
      h: 90,
      text: label,
      color: i === 0 ? "#DBEAFE" : i === steps.length - 1 ? "#DCFCE7" : "#FEF9C3",
      updatedAt: Date.now(),
    };
    nodes.push(node);
    created.push(node);
  });

  for (let i = 0; i < nodes.length - 1; i++) {
    created.push({
      id: uuidv4(),
      type: "connector",
      x: nodes[i].x + nodes[i].w,
      y: nodes[i].y + nodes[i].h / 2,
      w: nodes[i + 1].x - (nodes[i].x + nodes[i].w),
      h: 4,
      text: "",
      from: nodes[i].id,
      to: nodes[i + 1].id,
      color: "#475569",
      updatedAt: Date.now(),
    });
  }

  return created;
}

export function summarizeBoard(objects: BoardObject[]): BoardObject {
  const counts: Record<string, number> = {};
  const notes: string[] = [];

  for (const o of objects) {
    counts[o.type] = (counts[o.type] || 0) + 1;
    if (o.text?.trim() && (o.type === "sticky" || o.type === "text")) {
      notes.push(`• ${o.text.trim()}`);
    }
  }

  const summaryLines = [
    "📋 BOARD SUMMARY",
    `Objects: ${objects.length} total (${Object.entries(counts)
      .map(([k, v]) => `${v} ${k}`)
      .join(", ") || "empty"})`,
    "",
    "Key Notes:",
    ...(notes.slice(0, 6).length ? notes.slice(0, 6) : ["• Add sticky notes to generate highlights."]),
    "",
    "Action Items:",
    "☐ Group related items into themes",
    "☐ Assign owners to top priorities",
    "☐ Review architecture diagram",
  ];

  return {
    id: uuidv4(),
    type: "sticky",
    x: 100,
    y: 100,
    w: 320,
    h: 280,
    text: summaryLines.join("\n"),
    color: "#E0E7FF",
    updatedAt: Date.now(),
  };
}