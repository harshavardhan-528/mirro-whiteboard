import { v4 as uuidv4 } from "uuid";

export type ShapeKind = "box" | "diamond" | "pill" | "card" | "badge";
export type AiMode = "architecture" | "sequence" | "retro" | "risk" | "actions";
export type AiScope = "board" | "selected";
export type LayoutPreset = "auto" | "horizontal" | "swimlanes" | "radial";

export interface AiOptions {
  mode?: AiMode;
  scope?: AiScope;
  layout?: LayoutPreset;
  selectedIds?: string[];
}

export interface BoardObject {
  id: string;
  type: "sticky" | "rect" | "ellipse" | "text" | "connector" | "frame" | "stroke" | "image";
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
  fontFamily?: "sans" | "serif" | "mono" | "hand";
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  align?: "left" | "center" | "right";
  textColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "none";
  borderRadius?: number;
  opacity?: number;
  rotation?: number;
  fromId?: string;
  toId?: string;
  label?: string;
  aiTag?: "cluster-frame" | "summary";
  updatedAt?: number;
}

export type AiTaskType = "cluster" | "diagram" | "summary" | "critique";

export interface CritiquePinSpec {
  x: number;
  y: number;
  text: string;
  color?: string;
}

export interface AiTaskResult {
  upsert: BoardObject[];
  deleteIds: string[];
  commentPins?: CritiquePinSpec[];
  mode: "llm" | "rule";
  summary: string;
  highlights?: string[];
  actionItems?: string[];
}

interface ThemeRule {
  label: string;
  stickyColor: string;
  frameColor: string;
  keywords: string[];
}

const THEME_RULES: ThemeRule[] = [
  {
    label: "Backend & API",
    stickyColor: "#BFDBFE",
    frameColor: "#EFF6FF",
    keywords: [
      "api", "apis", "server", "backend", "db", "database", "sql", "postgres",
      "mysql", "auth", "jwt", "rbac", "oauth", "redis", "cache", "scale",
      "scaling", "crdt", "yjs", "sync", "websocket", "websockets", "ws",
      "queue", "worker", "render", "deploy", "endpoint", "latency",
    ],
  },
  {
    label: "Frontend & UX",
    stickyColor: "#FBCFE8",
    frameColor: "#FDF2F8",
    keywords: [
      "ui", "ux", "design", "canvas", "button", "toolbar", "ribbon", "sidebar",
      "zoom", "pan", "theme", "dark", "color", "layout", "font", "mobile",
      "responsive", "vercel", "react", "css", "accessibility", "export",
    ],
  },
  {
    label: "Bugs & Risks",
    stickyColor: "#FECACA",
    frameColor: "#FEF2F2",
    keywords: [
      "bug", "bugs", "fix", "error", "errors", "slow", "issue", "issues",
      "crash", "risk", "risks", "block", "blocked", "blocker", "fail",
      "failing", "broken", "security", "leak", "outage", "timeout",
    ],
  },
  {
    label: "Testing & Ops",
    stickyColor: "#DDD6FE",
    frameColor: "#F5F3FF",
    keywords: [
      "test", "tests", "testing", "ci", "cd", "eval", "monitor", "logging",
      "logs", "backup", "snapshot", "version", "history", "docs", "readme",
      "script", "verify",
    ],
  },
  {
    label: "Ideas & Growth",
    stickyColor: "#BBF7D0",
    frameColor: "#ECFDF5",
    keywords: [
      "idea", "ideas", "growth", "user", "users", "launch", "ai", "llm",
      "feature", "features", "template", "templates", "roadmap", "metric",
      "metrics", "onboarding", "feedback", "demo", "pitch", "collab",
      "collaboration", "pricing",
    ],
  },
];

const FALLBACK_PALETTE = [
  { stickyColor: "#BFDBFE", frameColor: "#EFF6FF" },
  { stickyColor: "#BBF7D0", frameColor: "#ECFDF5" },
  { stickyColor: "#FBCFE8", frameColor: "#FDF2F8" },
  { stickyColor: "#DDD6FE", frameColor: "#F5F3FF" },
  { stickyColor: "#FED7AA", frameColor: "#FFF7ED" },
  { stickyColor: "#FEF08A", frameColor: "#FEFCE8" },
];

const MODE_EDGE_LABELS: Record<AiMode, string> = {
  architecture: "RPC / HTTPS",
  sequence: "step",
  retro: "leads to",
  risk: "exposes",
  actions: "unblocks",
};

const DIAGRAM_TEMPLATES: {
  keywords: string[];
  steps: { label: string; kind?: ShapeKind }[];
}[] = [
  {
    keywords: ["oauth", "login", "auth", "signin", "sign in", "sso", "jwt"],
    steps: [
      { label: "User", kind: "pill" },
      { label: "Login UI", kind: "card" },
      { label: "Auth Service", kind: "card" },
      { label: "Valid Credentials?", kind: "diamond" },
      { label: "Issue JWT", kind: "card" },
      { label: "Access Granted", kind: "pill" },
    ],
  },
  {
    keywords: ["ci", "cd", "pipeline", "deploy", "release", "build"],
    steps: [
      { label: "Git Push", kind: "pill" },
      { label: "Build & Lint", kind: "card" },
      { label: "Run Tests", kind: "card" },
      { label: "Tests Pass?", kind: "diamond" },
      { label: "Deploy Live", kind: "card" },
      { label: "Monitor Health", kind: "pill" },
    ],
  },
  {
    keywords: ["checkout", "payment", "order", "cart", "ecommerce", "e-commerce", "shop"],
    steps: [
      { label: "Browse Catalog", kind: "pill" },
      { label: "Add to Cart", kind: "card" },
      { label: "Checkout", kind: "card" },
      { label: "Payment Valid?", kind: "diamond" },
      { label: "Confirm Order", kind: "pill" },
    ],
  },
  {
    keywords: ["onboarding", "signup", "sign up", "funnel", "registration"],
    steps: [
      { label: "Landing Page", kind: "pill" },
      { label: "Sign Up", kind: "card" },
      { label: "Verify Email", kind: "card" },
      { label: "Setup Workspace", kind: "card" },
      { label: "First Board", kind: "pill" },
    ],
  },
  {
    keywords: ["ai", "rag", "ml", "llm", "agent", "prompt", "embedding"],
    steps: [
      { label: "User Prompt", kind: "pill" },
      { label: "Load Context", kind: "card" },
      { label: "AI Processor", kind: "card" },
      { label: "Valid JSON?", kind: "diamond" },
      { label: "Commit CRDT", kind: "pill" },
    ],
  },
];

const ACTION_REGEX =
  /\b(todo|fix|add|build|deploy|need|should|must|review|update|test|blocked|investigate|refactor|ship|implement|remove|clean|verify)\b/i;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesKeyword(text: string, keyword: string): boolean {
  return new RegExp(`\\b${escapeRegex(keyword)}\\b`, "i").test(text);
}

function parsePromptMeta(prompt: string, explicit?: AiOptions): {
  cleanPrompt: string;
  mode: AiMode;
  scope: AiScope;
  layout: LayoutPreset;
  selectedIds: string[];
} {
  let mode: AiMode = explicit?.mode ?? "architecture";
  let scope: AiScope = explicit?.scope ?? "board";
  let layout: LayoutPreset = explicit?.layout ?? "auto";
  let selectedIds: string[] = explicit?.selectedIds ?? [];

  const match = prompt.match(/^\[([^\]]+)\]\s*(.*)$/);
  if (!match) {
    return { cleanPrompt: prompt.trim(), mode, scope, layout, selectedIds };
  }

  const metaParts = match[1].split(";").map((p) => p.trim());
  for (const part of metaParts) {
    const [k, v] = part.split("=").map((s) => s.trim());
    if (k === "mode" && (v === "architecture" || v === "sequence" || v === "retro" || v === "risk" || v === "actions")) {
      mode = explicit?.mode ?? v;
    } else if (k === "scope" && (v === "board" || v === "selected")) {
      scope = explicit?.scope ?? v;
    } else if (k === "layout" && (v === "auto" || v === "horizontal" || v === "swimlanes" || v === "radial")) {
      layout = explicit?.layout ?? v;
    } else if (k === "selectedIds" && v && selectedIds.length === 0) {
      selectedIds = v.split(",").filter(Boolean);
    }
  }

  return { cleanPrompt: (match[2] || prompt).trim(), mode, scope, layout, selectedIds };
}

function isSummarySticky(o: BoardObject): boolean {
  return (
    o.aiTag === "summary" ||
    (o.type === "sticky" && (o.text || "").trim().startsWith("📋 BOARD SUMMARY"))
  );
}

function getBounds(objects: BoardObject[]) {
  const boxes = objects.filter((o) => o.type !== "connector" && o.type !== "stroke" && !o.hidden);
  if (boxes.length === 0) return null;
  return {
    minX: Math.min(...boxes.map((o) => o.x)),
    minY: Math.min(...boxes.map((o) => o.y)),
    maxX: Math.max(...boxes.map((o) => o.x + o.w)),
    maxY: Math.max(...boxes.map((o) => o.y + o.h)),
  };
}

function extractJson(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) return fenced[1].trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start !== -1 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

async function callOptionalLlmJson<T>(systemPrompt: string, userPrompt: string): Promise<T | null> {
  const apiUrl = process.env.LLM_API_URL?.trim();
  const apiKey = process.env.LLM_API_KEY?.trim();
  const model = process.env.LLM_MODEL?.trim();
  if (!apiUrl || !apiKey || !model) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data?.choices?.[0]?.message?.content;
    if (!content) return null;
    return JSON.parse(extractJson(content)) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function clusterStickies(
  objects: BoardObject[],
  options?: AiOptions
): Promise<AiTaskResult> {
  const selectedSet =
    options?.scope === "selected" && options.selectedIds?.length
      ? new Set(options.selectedIds)
      : null;

  const stickies = objects.filter(
    (o) =>
      o.type === "sticky" &&
      !isSummarySticky(o) &&
      !o.hidden &&
      (!selectedSet || selectedSet.has(o.id))
  );
  if (stickies.length === 0) {
    return {
      upsert: [],
      deleteIds: [],
      mode: "rule",
      summary: selectedSet ? "No selected sticky notes found to cluster." : "No sticky notes found to cluster.",
    };
  }

  const knownLabels = new Set([...THEME_RULES.map((r) => r.label), "General Notes"]);
  const oldClusterFrameIds = new Set(
    objects
      .filter(
        (o) =>
          o.type === "frame" &&
          (o.aiTag === "cluster-frame" || knownLabels.has((o.text || "").trim()))
      )
      .map((o) => o.id)
  );

  let mode: "llm" | "rule" = "rule";
  let groups: Array<{ label: string; stickyColor: string; frameColor: string; items: BoardObject[] }> = [];

  const llmResp = await callOptionalLlmJson<{ groups?: Array<{ label?: string; ids?: string[] }> }>(
    'You group whiteboard sticky notes into 2-5 concise thematic clusters. Respond strictly with JSON: {"groups":[{"label":"Theme Name","ids":["id1"]}]}',
    JSON.stringify({
      mode: options?.mode ?? "architecture",
      notes: stickies.map((s) => ({ id: s.id, text: (s.text || "").slice(0, 200) })),
    })
  );

  if (Array.isArray(llmResp?.groups) && llmResp.groups.length > 0) {
    const byId = new Map(stickies.map((s) => [s.id, s]));
    const assigned = new Set<string>();
    llmResp.groups.forEach((g, idx) => {
      const label = (g.label || "").trim();
      if (!label || !Array.isArray(g.ids)) return;
      const items: BoardObject[] = [];
      for (const id of g.ids) {
        if (!assigned.has(id) && byId.has(id)) {
          assigned.add(id);
          items.push(byId.get(id)!);
        }
      }
      if (items.length > 0) {
        const pal = FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length];
        groups.push({ label, ...pal, items });
      }
    });
    const leftover = stickies.filter((s) => !assigned.has(s.id));
    if (leftover.length > 0) {
      groups.push({ label: "General Notes", stickyColor: "#FDE68A", frameColor: "#F8FAFC", items: leftover });
    }
    if (groups.length > 0) mode = "llm";
  }

  if (groups.length === 0) {
    const buckets = new Map<string, { stickyColor: string; frameColor: string; items: BoardObject[] }>();
    for (const s of stickies) {
      const text = s.text || "";
      const match = THEME_RULES.find((r) => r.keywords.some((k) => matchesKeyword(text, k)));
      const label = match ? match.label : "General Notes";
      const stickyColor = match ? match.stickyColor : "#FDE68A";
      const frameColor = match ? match.frameColor : "#F8FAFC";
      if (!buckets.has(label)) buckets.set(label, { stickyColor, frameColor, items: [] });
      buckets.get(label)!.items.push(s);
    }
    groups = Array.from(buckets.entries()).map(([label, g]) => ({ label, ...g }));
  }

  const otherObjects = objects.filter(
    (o) => o.type !== "connector" && o.type !== "sticky" && !oldClusterFrameIds.has(o.id) && !o.hidden
  );
  const otherBounds = getBounds(otherObjects);
  const baseStartX = 80;
  const baseStartY = otherBounds ? otherBounds.maxY + 80 : 80;

  const upsert: BoardObject[] = [];
  const layout = options?.layout ?? "auto";
  const maxColsPerRow = layout === "horizontal" ? Math.max(1, groups.length) : 3;
  const frameW = 440;
  const frameGapX = 48;
  const frameGapY = 60;
  const padX = 30;
  const headerH = 62;
  const stickyW = 180;
  const stickyH = 155;
  const stickyGap = 20;
  const colsInside = 2;

  let curY = baseStartY;
  for (let rowStart = 0; rowStart < groups.length; rowStart += maxColsPerRow) {
    const rowGroups = groups.slice(rowStart, rowStart + maxColsPerRow);
    let rowMaxH = 0;
    rowGroups.forEach((group, colIdx) => {
      const rowsInside = Math.max(1, Math.ceil(group.items.length / colsInside));
      const frameH = headerH + rowsInside * stickyH + (rowsInside - 1) * stickyGap + 30;
      rowMaxH = Math.max(rowMaxH, frameH);
      const frameX = baseStartX + colIdx * (frameW + frameGapX);

      upsert.push({
        id: uuidv4(),
        type: "frame",
        x: frameX,
        y: curY,
        w: frameW,
        h: frameH,
        text: group.label,
        color: group.frameColor,
        strokeColor: "#94A3B8",
        strokeStyle: "dashed",
        strokeWidth: 2,
        bold: true,
        align: "left",
        zIndex: 0,
        aiTag: "cluster-frame",
        updatedAt: Date.now(),
      });

      group.items.forEach((item, idx) => {
        const r = Math.floor(idx / colsInside);
        const c = idx % colsInside;
        upsert.push({
          ...item,
          x: frameX + padX + c * (stickyW + stickyGap),
          y: curY + headerH + r * (stickyH + stickyGap),
          w: stickyW,
          h: stickyH,
          color: group.stickyColor,
          align: "left",
          zIndex: 2,
          updatedAt: Date.now(),
        });
      });
    });
    curY += rowMaxH + frameGapY;
  }

  return {
    upsert,
    deleteIds: Array.from(oldClusterFrameIds),
    mode,
    summary: `Clustered ${stickies.length} sticky notes into ${groups.length} themes (${mode})`,
  };
}

interface DiagramSpecNode {
  label: string;
  kind?: ShapeKind;
}

interface DiagramSpecEdge {
  from: number;
  to: number;
  label?: string;
}

function layoutDiagram(
  specNodes: DiagramSpecNode[],
  specEdges: DiagramSpecEdge[],
  startX: number,
  startY: number,
  layout: LayoutPreset = "auto",
  edgeDefaultLabel = ""
): BoardObject[] {
  const cols = 4;
  const cellW = 240;
  const cellH = 165;
  const nodePalette = ["#DBEAFE", "#DDD6FE", "#FEF08A", "#FBCFE8", "#BBF7D0", "#FED7AA"];
  const created: BoardObject[] = [];
  const placedNodes: BoardObject[] = [];

  specNodes.forEach((n, i) => {
    const isDecision = n.kind === "diamond" || n.label.trim().endsWith("?");
    const kind: ShapeKind = isDecision ? "diamond" : n.kind || "card";
    const w = kind === "diamond" ? 164 : kind === "pill" ? 164 : 186;
    const h = kind === "diamond" ? 132 : kind === "pill" ? 64 : 88;

    let x = startX;
    let y = startY;
    if (layout === "horizontal") {
      x = startX + i * (w + 68);
      y = startY + 24;
    } else if (layout === "swimlanes") {
      const lane = i % 3;
      const laneCol = Math.floor(i / 3);
      x = startX + laneCol * (w + 76);
      y = startY + lane * 185;
    } else if (layout === "radial") {
      const cx = startX + 440;
      const cy = startY + 240;
      const radius = Math.max(170, specNodes.length * 42);
      const angle = (2 * Math.PI * i) / Math.max(1, specNodes.length);
      x = Math.round(cx + Math.cos(angle) * radius - w / 2);
      y = Math.round(cy + Math.sin(angle) * radius - h / 2);
    } else {
      const row = Math.floor(i / cols);
      const colInRow = i % cols;
      const col = row % 2 === 0 ? colInRow : cols - 1 - colInRow;
      x = startX + col * cellW + Math.round((cellW - w) / 2);
      y = startY + row * cellH + Math.round((cellH - h) / 2);
    }

    const color =
      i === 0
        ? "#BBF7D0"
        : i === specNodes.length - 1
          ? "#DBEAFE"
          : isDecision
            ? "#FEF08A"
            : nodePalette[i % nodePalette.length];

    const node: BoardObject = {
      id: uuidv4(),
      type: "rect",
      shapeKind: kind,
      x,
      y,
      w,
      h,
      text: n.label.trim(),
      color,
      bold: true,
      align: "center",
      zIndex: 2,
      updatedAt: Date.now(),
    };
    placedNodes.push(node);
    created.push(node);
  });

  for (const edge of specEdges) {
    const a = placedNodes[edge.from];
    const b = placedNodes[edge.to];
    if (!a || !b || a.id === b.id) continue;
    const ax = a.x + a.w / 2;
    const ay = a.y + a.h / 2;
    const bx = b.x + b.w / 2;
    const by = b.y + b.h / 2;
    created.push({
      id: uuidv4(),
      type: "connector",
      x: Math.min(ax, bx),
      y: Math.min(ay, by),
      w: Math.max(8, Math.abs(bx - ax)),
      h: Math.max(4, Math.abs(by - ay)),
      text: (edge.label || edgeDefaultLabel).trim(),
      label: (edge.label || edgeDefaultLabel).trim(),
      fromId: a.id,
      toId: b.id,
      strokeColor: "#475569",
      strokeWidth: 2.5,
      strokeStyle: "solid",
      zIndex: 1,
      updatedAt: Date.now(),
    });
  }

  return created;
}

export async function textToDiagram(
  prompt: string,
  existingObjects: BoardObject[] = [],
  options?: AiOptions
): Promise<AiTaskResult> {
  const parsedMeta = parsePromptMeta(prompt, options);
  const clean = parsedMeta.cleanPrompt || "Client -> API Gateway -> Database";
  const scopedExisting =
    parsedMeta.scope === "selected" && parsedMeta.selectedIds.length
      ? existingObjects.filter((o) => parsedMeta.selectedIds.includes(o.id))
      : existingObjects;
  const bounds = getBounds(scopedExisting.length > 0 ? scopedExisting : existingObjects);
  const startX = 100;
  const startY = bounds ? bounds.maxY + 90 : 180;
  const edgeLabel = MODE_EDGE_LABELS[parsedMeta.mode];

  const rawSteps = clean
    .split(/\s*(?:->|→|=>|,|;|\||\n|\bthen\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawSteps.length >= 2) {
    const nodes: DiagramSpecNode[] = rawSteps.slice(0, 12).map((label, idx) => ({
      label,
      kind: label.endsWith("?")
        ? "diamond"
        : idx === 0 || idx === Math.min(rawSteps.length, 12) - 1
          ? "pill"
          : "card",
    }));
    const edges: DiagramSpecEdge[] = nodes.slice(0, -1).map((_, i) => ({ from: i, to: i + 1 }));
    const created = layoutDiagram(nodes, edges, startX, startY, parsedMeta.layout, edgeLabel);
    return {
      upsert: created,
      deleteIds: [],
      mode: "rule",
      summary: `Generated ${nodes.length}-step ${parsedMeta.mode} diagram (${edges.length} connectors)`,
    };
  }

  const llmSpec = await callOptionalLlmJson<{
    nodes?: Array<{ label?: string; kind?: ShapeKind }>;
    edges?: Array<{ from?: number; to?: number; label?: string }>;
  }>(
    'Generate a clear process or architecture flowchart as strict JSON: {"nodes":[{"label":"Short Label","kind":"pill|card|diamond"}],"edges":[{"from":0,"to":1,"label":""}]}. Keep 3-8 concise nodes with 0-based edge indices.',
    JSON.stringify({ mode: parsedMeta.mode, prompt: clean })
  );

  if (Array.isArray(llmSpec?.nodes) && llmSpec.nodes.length >= 2 && llmSpec.nodes.length <= 12) {
    const validNodes: DiagramSpecNode[] = llmSpec.nodes
      .map((n) => ({
        label: String(n.label || "").trim().slice(0, 48),
        kind: n.kind === "pill" || n.kind === "diamond" || n.kind === "card" ? n.kind : "card",
      }))
      .filter((n) => n.label.length > 0);
    if (validNodes.length >= 2) {
      const validEdges: DiagramSpecEdge[] = Array.isArray(llmSpec.edges)
        ? llmSpec.edges
            .filter(
              (e) =>
                typeof e.from === "number" &&
                typeof e.to === "number" &&
                e.from >= 0 &&
                e.to >= 0 &&
                e.from < validNodes.length &&
                e.to < validNodes.length &&
                e.from !== e.to
            )
            .map((e) => ({
              from: e.from as number,
              to: e.to as number,
              label: typeof e.label === "string" ? e.label.slice(0, 24) : edgeLabel,
            }))
        : [];
      const edges = validEdges.length > 0 ? validEdges : validNodes.slice(0, -1).map((_, i) => ({ from: i, to: i + 1 }));
      const created = layoutDiagram(validNodes, edges, startX, startY, parsedMeta.layout, edgeLabel);
      return {
        upsert: created,
        deleteIds: [],
        mode: "llm",
        summary: `Generated ${validNodes.length}-node AI ${parsedMeta.mode} diagram (${edges.length} connectors)`,
      };
    }
  }

  const template = DIAGRAM_TEMPLATES.find((t) => t.keywords.some((k) => matchesKeyword(clean, k)));
  const fallbackNodes: DiagramSpecNode[] = template
    ? template.steps
    : [
        { label: "Client (Browser)", kind: "pill" },
        { label: "API Gateway", kind: "card" },
        { label: "Core Service", kind: "card" },
        { label: "Redis Cache", kind: "card" },
        { label: "Primary Database", kind: "pill" },
      ];
  const fallbackEdges: DiagramSpecEdge[] = fallbackNodes.slice(0, -1).map((_, i) => ({ from: i, to: i + 1 }));
  const created = layoutDiagram(fallbackNodes, fallbackEdges, startX, startY, parsedMeta.layout, edgeLabel);
  return {
    upsert: created,
    deleteIds: [],
    mode: "rule",
    summary: `Generated ${fallbackNodes.length}-step ${parsedMeta.mode} diagram (${fallbackEdges.length} connectors)`,
  };
}

export async function summarizeBoard(
  objects: BoardObject[],
  commentCount = 0,
  options?: AiOptions
): Promise<AiTaskResult> {
  const selectedSet =
    options?.scope === "selected" && options.selectedIds?.length
      ? new Set(options.selectedIds)
      : null;

  const previousSummaryIds = objects.filter(isSummarySticky).map((o) => o.id);
  const contentObjects = objects.filter(
    (o) => !isSummarySticky(o) && !o.hidden && (!selectedSet || selectedSet.has(o.id))
  );

  const counts: Record<string, number> = {};
  const uniqueNotes: string[] = [];
  const seenNotes = new Set<string>();

  for (const o of contentObjects) {
    counts[o.type] = (counts[o.type] || 0) + 1;
    const txt = (o.text || "").trim().replace(/\s+/g, " ");
    if (txt && (o.type === "sticky" || o.type === "text" || o.type === "rect")) {
      const key = txt.toLowerCase();
      if (!seenNotes.has(key)) {
        seenNotes.add(key);
        uniqueNotes.push(txt);
      }
    }
  }

  const countParts = Object.entries(counts).map(([k, v]) => `${v} ${k}`);
  if (commentCount > 0) countParts.push(`${commentCount} comments`);
  const countsLine = countParts.length ? countParts.join(", ") : "empty";

  let mode: "llm" | "rule" = "rule";
  let highlights: string[] = [];
  let actionItems: string[] = [];

  if (uniqueNotes.length > 0) {
    const llmSummary = await callOptionalLlmJson<{ highlights?: string[]; actionItems?: string[] }>(
      'Summarize whiteboard notes into strict JSON: {"highlights":["short bullet"],"actionItems":["concrete next step"]}. Max 5 highlights and 4 action items.',
      JSON.stringify({ mode: options?.mode ?? "architecture", stats: countsLine, notes: uniqueNotes.slice(0, 25) })
    );
    if (Array.isArray(llmSummary?.highlights) && llmSummary.highlights.length > 0) {
      highlights = llmSummary.highlights.slice(0, 6).map((s) => `• ${String(s).trim()}`);
      actionItems = Array.isArray(llmSummary.actionItems)
        ? llmSummary.actionItems.slice(0, 5).map((s) => `☐ ${String(s).trim()}`)
        : [];
      mode = "llm";
    }
  }

  if (highlights.length === 0) {
    highlights = uniqueNotes.slice(0, 8).map((n) => `• ${n}`);
    if (uniqueNotes.length > 8) highlights.push(`• ...and ${uniqueNotes.length - 8} more notes`);
    if (highlights.length === 0) highlights.push("• Add sticky notes to generate highlights.");

    const detectedActions = uniqueNotes
      .filter((n) => ACTION_REGEX.test(n))
      .slice(0, 4)
      .map((n) => `☐ ${n}`);
    actionItems =
      detectedActions.length > 0
        ? detectedActions
        : ["☐ Group related items into themes", "☐ Assign owners to top priorities"];
  }

  const lines = [
    "📋 BOARD SUMMARY",
    `Scope: ${selectedSet ? "Selected" : "Board"} (${contentObjects.length} objects · ${countsLine})`,
    "",
    "Key Notes:",
    ...highlights,
    "",
    "Action Items:",
    ...actionItems,
  ];

  const bounds = getBounds(contentObjects);
  const x = bounds ? bounds.maxX + 60 : 100;
  const y = bounds ? bounds.minY : 100;
  const h = Math.min(540, Math.max(260, 96 + lines.length * 22));

  const summarySticky: BoardObject = {
    id: uuidv4(),
    type: "sticky",
    x,
    y,
    w: 350,
    h,
    text: lines.join("\n"),
    color: "#E0E7FF",
    textColor: "#1E1B4B",
    fontSize: "sm",
    align: "left",
    zIndex: 3,
    aiTag: "summary",
    updatedAt: Date.now(),
  };

  return {
    upsert: [summarySticky],
    deleteIds: previousSummaryIds,
    mode,
    summary: `Summary generated (${contentObjects.length} objects analyzed, ${mode})`,
    highlights,
    actionItems,
  };
}

export async function critiqueBoard(
  objects: BoardObject[],
  commentCount = 0
): Promise<AiTaskResult> {
  const visible = objects.filter((o) => !o.hidden);
  const nodes = visible.filter(
    (o) => o.type !== "connector" && o.type !== "stroke" && o.type !== "frame"
  );
  const connectors = visible.filter((o) => o.type === "connector");
  const connectedIds = new Set<string>();
  for (const c of connectors) {
    if (c.fromId) connectedIds.add(c.fromId);
    if (c.toId) connectedIds.add(c.toId);
  }

  const pins: CritiquePinSpec[] = [];

  if (nodes.length === 0) {
    return {
      upsert: [],
      deleteIds: [],
      commentPins: [
        {
          x: 180,
          y: 180,
          text: "Board is empty: add core components or sticky notes before running critique.",
          color: "#D97706",
        },
      ],
      mode: "rule",
      summary: "Critique found 1 issue (empty board)",
    };
  }

  for (const n of nodes.slice(0, 25)) {
    const label = (n.text || "").trim();
    if (!label) {
      pins.push({ x: n.x + n.w, y: n.y, text: "Missing label on this node.", color: "#DC2626" });
    } else if (nodes.length > 1 && !connectedIds.has(n.id) && n.type !== "sticky") {
      pins.push({
        x: n.x + n.w,
        y: n.y,
        text: `Disconnected node "${label.slice(0, 40)}" — clarify data/control flow.`,
        color: "#D97706",
      });
    }
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  for (const c of connectors) {
    if ((c.fromId && !nodeIds.has(c.fromId)) || (c.toId && !nodeIds.has(c.toId))) {
      pins.push({
        x: c.x + 20,
        y: c.y,
        text: "Connector points to a missing or deleted node.",
        color: "#DC2626",
      });
    }
  }

  const llmCritique = await callOptionalLlmJson<{
    issues?: Array<{ targetId?: string; text?: string; severity?: "warn" | "risk" }>;
  }>(
    'Review a whiteboard architecture/flow and return strict JSON: {"issues":[{"targetId":"optional-id","text":"concise critique <=140 chars","severity":"warn|risk"}]}. Max 4 issues.',
    JSON.stringify({
      commentCount,
      nodes: nodes.slice(0, 20).map((n) => ({ id: n.id, type: n.type, text: (n.text || "").slice(0, 80) })),
      edges: connectors.slice(0, 20).map((c) => ({ from: c.fromId, to: c.toId, label: c.label || c.text || "" })),
    })
  );

  let mode: "llm" | "rule" = "rule";
  if (Array.isArray(llmCritique?.issues) && llmCritique.issues.length > 0) {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const issue of llmCritique.issues.slice(0, 4)) {
      const text = String(issue.text || "").trim().slice(0, 300);
      if (!text) continue;
      const target = issue.targetId ? byId.get(issue.targetId) : undefined;
      pins.push({
        x: target ? target.x + target.w : 140,
        y: target ? target.y : 140 + pins.length * 48,
        text: `[AI Critique] ${text}`,
        color: issue.severity === "risk" ? "#DC2626" : "#7C3AED",
      });
    }
    if (pins.length > 0) mode = "llm";
  }

  const cappedPins = pins.slice(0, 8);
  return {
    upsert: [],
    deleteIds: [],
    commentPins: cappedPins,
    mode,
    summary: `Critique generated ${cappedPins.length} comment pin(s) (${mode})`,
  };
}