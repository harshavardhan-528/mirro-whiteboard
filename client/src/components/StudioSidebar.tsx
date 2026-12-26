import { useRef } from "react";
import {
  MousePointer2,
  Hand,
  MoveRight,
  MessageSquare,
  Pencil,
  Highlighter,
  Eraser,
  Shapes,
  Type,
  LayoutTemplate,
  Layers,
  Undo2,
  Redo2,
  ChevronLeft,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  Trash2,
  ArrowUp,
  ArrowDown,
  ImagePlus,
  Sparkles,
} from "lucide-react";
import { type BoardObject, COLORS, type Role, type SidebarTab, type Tool } from "../types";

interface StudioSidebarProps {
  darkMode: boolean;
  role: Role;
  canEdit: boolean;
  canComment: boolean;
  tool: Tool;
  onSetTool: (t: Tool) => void;
  activeTab: SidebarTab;
  onSetTab: (tab: SidebarTab) => void;
  objects: BoardObject[];
  selectedIds: string[];
  onSelectLayer: (id: string, additive: boolean) => void;
  onToggleHidden: (id: string) => void;
  onToggleLock: (id: string) => void;
  onStepLayer: (id: string, dir: "up" | "down") => void;
  onDeleteLayer: (id: string) => void;
  onInsertObject: (preset: Partial<BoardObject>) => void;
  onApplyTemplate: (kind: "architecture" | "retro" | "roadmap" | "flowchart") => void;
  onUndo: () => void;
  onRedo: () => void;
  onRunAiCritique?: () => void;
  critiqueBusy?: boolean;
}

const STICKY_COLORS = ["#FEF08A", "#FBCFE8", "#BFDBFE", "#BBF7D0", "#DDD6FE", "#FED7AA"];
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;

export default function StudioSidebar({
  darkMode,
  role,
  canEdit,
  canComment,
  tool,
  onSetTool,
  activeTab,
  onSetTab,
  objects,
  selectedIds,
  onSelectLayer,
  onToggleHidden,
  onToggleLock,
  onStepLayer,
  onDeleteLayer,
  onInsertObject,
  onApplyTemplate,
  onUndo,
  onRedo,
  onRunAiCritique,
  critiqueBusy = false,
}: StudioSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const railCls = darkMode
    ? "bg-slate-900 border-slate-800 text-slate-300"
    : "bg-white border-slate-200 text-slate-600";
  const drawerCls = darkMode
    ? "bg-slate-900/98 border-slate-800 text-slate-100"
    : "bg-white/98 border-slate-200 text-slate-800";
  const cardCls = darkMode
    ? "bg-slate-800/80 border-slate-700 hover:border-indigo-500"
    : "bg-slate-50 border-slate-200 hover:border-indigo-500";

  const iconBtn = (active: boolean, disabled = false) =>
    `w-10 h-10 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9px] font-medium transition ${
      disabled
        ? "opacity-25 cursor-not-allowed"
        : active
        ? "bg-indigo-600 text-white shadow"
        : darkMode
        ? "hover:bg-slate-800 text-slate-300"
        : "hover:bg-slate-100 text-slate-600"
    }`;

  // Layers in reverse z-order (topmost first)
  const layerItems = [...objects]
    .filter((o) => o.type !== "connector")
    .sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));

  const handleImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !canEdit) return;
    if (file.size > MAX_IMAGE_BYTES) {
      alert("Image is larger than 1.5 MB. Please choose a smaller image for real-time sync.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      onInsertObject({
        type: "image",
        w: 320,
        h: 200,
        text: file.name,
        imageUrl: reader.result,
        color: "transparent",
        strokeStyle: "none",
      });
    };
    reader.readAsDataURL(file);
  };

  return (
    <div onMouseDown={(e) => e.stopPropagation()} className="fixed left-0 top-[92px] bottom-0 z-30 flex">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleImageFile}
      />

      {/* Slim Vertical Tool & Studio Rail */}
      <div className={`w-14 border-r flex flex-col items-center py-2.5 gap-1 ${railCls}`}>
        <button title="Select & Marquee (V)" onClick={() => onSetTool("select")} className={iconBtn(tool === "select")}>
          <MousePointer2 size={17} />
          <span>Select</span>
        </button>
        <button title="Pan Hand (H or Space)" onClick={() => onSetTool("hand")} className={iconBtn(tool === "hand")}>
          <Hand size={17} />
          <span>Pan</span>
        </button>
        <button
          title={canEdit ? "Connect Arrow (A)" : `Arrow (disabled for ${role})`}
          disabled={!canEdit}
          onClick={() => onSetTool("arrow")}
          className={iconBtn(tool === "arrow", !canEdit)}
        >
          <MoveRight size={17} />
          <span>Arrow</span>
        </button>
        <button
          title={canComment ? "Comment Pin (C)" : `Comment (disabled for ${role})`}
          disabled={!canComment}
          onClick={() => onSetTool("comment")}
          className={iconBtn(tool === "comment", !canComment)}
        >
          <MessageSquare size={16} />
          <span>Note</span>
        </button>
        <button
          title={canEdit ? "Freehand Pen (P)" : `Pen (disabled for ${role})`}
          disabled={!canEdit}
          onClick={() => onSetTool("pen")}
          className={iconBtn(tool === "pen", !canEdit)}
        >
          <Pencil size={16} />
          <span>Pen</span>
        </button>
        <button
          title={canEdit ? "Highlighter" : `Highlighter (disabled for ${role})`}
          disabled={!canEdit}
          onClick={() => onSetTool("highlighter")}
          className={iconBtn(tool === "highlighter", !canEdit)}
        >
          <Highlighter size={16} />
          <span>Mark</span>
        </button>
        <button
          title={canEdit ? "Eraser (E)" : `Eraser (disabled for ${role})`}
          disabled={!canEdit}
          onClick={() => onSetTool("eraser")}
          className={iconBtn(tool === "eraser", !canEdit)}
        >
          <Eraser size={16} />
          <span>Erase</span>
        </button>

        <div className={`w-8 h-px my-1 ${darkMode ? "bg-slate-800" : "bg-slate-200"}`} />

        <button
          title="Elements & Shapes"
          onClick={() => onSetTab(activeTab === "elements" ? null : "elements")}
          className={iconBtn(activeTab === "elements")}
        >
          <Shapes size={17} />
          <span>Shapes</span>
        </button>
        <button
          title="Text Presets"
          onClick={() => onSetTab(activeTab === "text" ? null : "text")}
          className={iconBtn(activeTab === "text")}
        >
          <Type size={17} />
          <span>Text</span>
        </button>
        <button
          title="Starter Templates"
          onClick={() => onSetTab(activeTab === "templates" ? null : "templates")}
          className={iconBtn(activeTab === "templates")}
        >
          <LayoutTemplate size={17} />
          <span>Design</span>
        </button>
        <button
          title="Layers Panel"
          onClick={() => onSetTab(activeTab === "layers" ? null : "layers")}
          className={iconBtn(activeTab === "layers")}
        >
          <Layers size={17} />
          <span>Layers</span>
        </button>
        {onRunAiCritique && (
          <button
            title={canEdit ? "AI Critique (drop comment pins)" : `AI Critique (disabled for ${role})`}
            disabled={!canEdit || critiqueBusy}
            onClick={onRunAiCritique}
            className={iconBtn(critiqueBusy, !canEdit || critiqueBusy)}
          >
            <Sparkles size={16} />
            <span>Critique</span>
          </button>
        )}

        <div className="flex-1" />
        <button title="Undo (Ctrl+Z)" disabled={!canEdit} onClick={onUndo} className={iconBtn(false, !canEdit)}>
          <Undo2 size={16} />
        </button>
        <button title="Redo (Ctrl+Shift+Z)" disabled={!canEdit} onClick={onRedo} className={iconBtn(false, !canEdit)}>
          <Redo2 size={16} />
        </button>
      </div>

      {/* Collapsible Canva-Style Studio Panel */}
      {activeTab && (
        <div className={`w-64 border-r shadow-xl flex flex-col overflow-hidden ${drawerCls}`}>
          <div className={`px-3.5 py-2.5 border-b flex items-center justify-between ${darkMode ? "border-slate-800" : "border-slate-200"}`}>
            <span className="text-xs font-bold capitalize tracking-wide">
              {activeTab === "templates" ? "Starter Templates" : activeTab}
            </span>
            <button onClick={() => onSetTab(null)} className="p-1 rounded hover:bg-slate-500/15" title="Collapse panel">
              <ChevronLeft size={15} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-3">
            {activeTab === "elements" && (
              <>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider opacity-55 mb-2">Media</div>
                  <button
                    disabled={!canEdit}
                    onClick={() => fileInputRef.current?.click()}
                    className={`w-full p-3 rounded-xl border flex items-center gap-3 transition disabled:opacity-40 ${cardCls}`}
                  >
                    <ImagePlus size={18} className="text-indigo-500 shrink-0" />
                    <div className="text-left">
                      <div className="text-xs font-semibold">Upload Image</div>
                      <div className="text-[10px] opacity-60">PNG, JPG, WebP (≤ 1.5 MB)</div>
                    </div>
                  </button>
                </div>

                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider opacity-55 mb-2">Sticky Notes</div>
                  <div className="grid grid-cols-3 gap-2">
                    {STICKY_COLORS.map((hex) => (
                      <button
                        key={hex}
                        disabled={!canEdit}
                        onClick={() =>
                          onInsertObject({
                            type: "sticky",
                            w: 180,
                            h: 160,
                            text: "New idea",
                            color: hex,
                            align: "left",
                            fontSizePx: 14,
                            borderRadius: 8,
                          })
                        }
                        style={{ backgroundColor: hex }}
                        className="h-14 rounded-lg shadow-sm border border-slate-400/30 hover:scale-105 transition disabled:opacity-40 flex items-end p-1.5 text-[10px] font-medium text-slate-700"
                      >
                        Note
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider opacity-55 mb-2">Shapes & Diagrams</div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      disabled={!canEdit}
                      onClick={() => onInsertObject({ type: "rect", shapeKind: "box", w: 170, h: 96, text: "Node", color: "#BFDBFE", bold: true })}
                      className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 transition disabled:opacity-40 ${cardCls}`}
                    >
                      <span className="w-12 h-7 rounded bg-blue-200 border border-blue-400/70" />
                      <span className="text-[10px] font-medium">Rectangle</span>
                    </button>
                    <button
                      disabled={!canEdit}
                      onClick={() => onInsertObject({ type: "rect", shapeKind: "card", w: 200, h: 110, text: "Card Title", color: "#FFFFFF", strokeColor: "#CBD5E1", strokeWidth: 1.5, borderRadius: 16, align: "left", bold: true })}
                      className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 transition disabled:opacity-40 ${cardCls}`}
                    >
                      <span className="w-12 h-7 rounded-xl bg-white border border-slate-300 shadow-sm" />
                      <span className="text-[10px] font-medium">UI Card</span>
                    </button>
                    <button
                      disabled={!canEdit}
                      onClick={() => onInsertObject({ type: "ellipse", w: 140, h: 100, text: "State", color: "#BBF7D0", bold: true })}
                      className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 transition disabled:opacity-40 ${cardCls}`}
                    >
                      <span className="w-11 h-7 rounded-full bg-green-200 border border-green-400/70" />
                      <span className="text-[10px] font-medium">Ellipse</span>
                    </button>
                    <button
                      disabled={!canEdit}
                      onClick={() => onInsertObject({ type: "rect", shapeKind: "diamond", w: 140, h: 120, text: "Check?", color: "#FEF08A", bold: true })}
                      className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 transition disabled:opacity-40 ${cardCls}`}
                    >
                      <svg width="42" height="30" viewBox="0 0 42 30">
                        <polygon points="21,2 40,15 21,28 2,15" fill="#FEF08A" stroke="#CA8A04" strokeWidth="1.5" />
                      </svg>
                      <span className="text-[10px] font-medium">Diamond</span>
                    </button>
                    <button
                      disabled={!canEdit}
                      onClick={() => onInsertObject({ type: "rect", shapeKind: "pill", w: 150, h: 56, text: "Start / End", color: "#DDD6FE", bold: true, borderRadius: 9999 })}
                      className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 transition disabled:opacity-40 ${cardCls}`}
                    >
                      <span className="w-12 h-6 rounded-full bg-violet-200 border border-violet-400/70" />
                      <span className="text-[10px] font-medium">Pill</span>
                    </button>
                    <button
                      disabled={!canEdit}
                      onClick={() => onInsertObject({ type: "rect", shapeKind: "badge", w: 110, h: 36, text: "NEW", color: "#1E293B", textColor: "#FFFFFF", bold: true, fontSizePx: 11, borderRadius: 9999, strokeStyle: "none" })}
                      className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 transition disabled:opacity-40 ${cardCls}`}
                    >
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-white text-[9px] font-bold">BADGE</span>
                      <span className="text-[10px] font-medium">Dark Badge</span>
                    </button>
                  </div>
                </div>

                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider opacity-55 mb-2">Containers</div>
                  <button
                    disabled={!canEdit}
                    onClick={() => onInsertObject({ type: "frame", w: 420, h: 300, text: "SECTION FRAME", color: "#F1F5F9", strokeStyle: "dashed", strokeWidth: 2, strokeColor: "#94A3B8", bold: true, fontSizePx: 12, align: "left", zIndex: 0 })}
                    className={`w-full p-3 rounded-xl border flex items-center gap-3 transition disabled:opacity-40 ${cardCls}`}
                  >
                    <span className="w-10 h-8 rounded border-2 border-dashed border-slate-400 shrink-0" />
                    <div className="text-left">
                      <div className="text-xs font-semibold">Section Frame</div>
                      <div className="text-[10px] opacity-60">Group notes & diagrams</div>
                    </div>
                  </button>
                </div>
              </>
            )}

            {activeTab === "text" && (
              <div className="flex flex-col gap-2">
                {[
                  { label: "Add a heading", style: "text-xl font-bold", preset: { type: "text" as const, w: 300, h: 60, text: "Heading", fontSizePx: 32, bold: true, align: "left" as const, color: "transparent", strokeStyle: "none" as const } },
                  { label: "Add a subheading", style: "text-sm font-semibold", preset: { type: "text" as const, w: 260, h: 48, text: "Subheading", fontSizePx: 20, bold: true, align: "left" as const, color: "transparent", strokeStyle: "none" as const } },
                  { label: "Add body text", style: "text-xs font-normal", preset: { type: "text" as const, w: 260, h: 68, text: "Double-click to write your paragraph or specification notes.", fontSizePx: 14, align: "left" as const, color: "transparent", strokeStyle: "none" as const } },
                  { label: "Handwritten note", style: "text-base italic", preset: { type: "text" as const, w: 220, h: 60, text: "Quick sketch note!", fontFamily: "hand" as const, fontSizePx: 22, align: "left" as const, color: "transparent", strokeStyle: "none" as const } },
                  { label: "Code snippet", style: "text-[11px] font-mono", preset: { type: "rect" as const, shapeKind: "card" as const, w: 250, h: 92, text: "GET /api/boards/:id\n200 OK { objects: [] }", fontFamily: "mono" as const, fontSizePx: 12, align: "left" as const, color: "#1E293B", textColor: "#BBF7D0", borderRadius: 10 } },
                ].map((t) => (
                  <button
                    key={t.label}
                    disabled={!canEdit}
                    onClick={() => onInsertObject(t.preset)}
                    className={`w-full text-left px-3.5 py-3 rounded-xl border transition disabled:opacity-40 ${cardCls} ${t.style}`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}

            {activeTab === "templates" && (
              <div className="flex flex-col gap-2.5">
                {onRunAiCritique && (
                  <button
                    disabled={!canEdit || critiqueBusy}
                    onClick={onRunAiCritique}
                    className={`w-full text-left p-3 rounded-xl border transition disabled:opacity-40 flex items-start gap-2.5 ${cardCls}`}
                  >
                    <Sparkles size={16} className="text-violet-500 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-xs mb-0.5">
                        {critiqueBusy ? "Running AI Critique..." : "AI Architecture Critique"}
                      </div>
                      <div className="text-[11px] opacity-65 leading-snug">
                        Detect disconnected nodes & drop comment pins
                      </div>
                    </div>
                  </button>
                )}
                {[
                  { id: "architecture" as const, title: "Microservices", desc: "Client, Gateway, Queue & DB with smart arrows", color: "#BFDBFE" },
                  { id: "flowchart" as const, title: "Decision Flowchart", desc: "Pill start, box step, diamond decision & branches", color: "#FEF08A" },
                  { id: "retro" as const, title: "Sprint Retro", desc: "3 labeled frames for Went Well / Improve / Actions", color: "#BBF7D0" },
                  { id: "roadmap" as const, title: "Product Roadmap", desc: "Now / Next / Later timeline cards", color: "#DDD6FE" },
                ].map((tpl) => (
                  <button
                    key={tpl.id}
                    disabled={!canEdit}
                    onClick={() => onApplyTemplate(tpl.id)}
                    className={`w-full text-left p-3 rounded-xl border transition disabled:opacity-40 flex items-start gap-2.5 ${cardCls}`}
                  >
                    <span className="w-3 h-10 rounded-full shrink-0 mt-0.5" style={{ backgroundColor: tpl.color }} />
                    <div>
                      <div className="font-semibold text-xs mb-0.5">{tpl.title}</div>
                      <div className="text-[11px] opacity-65 leading-snug">{tpl.desc}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {activeTab === "layers" && (
              <div className="flex flex-col gap-1">
                {layerItems.length === 0 ? (
                  <p className="text-[11px] opacity-60 text-center py-6">
                    No layers yet. Add a shape, text, or template.
                  </p>
                ) : (
                  layerItems.map((item) => {
                    const isSel = selectedIds.includes(item.id);
                    return (
                      <div
                        key={item.id}
                        onClick={(e) => onSelectLayer(item.id, e.shiftKey)}
                        className={`group flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-[11px] cursor-pointer transition ${
                          isSel
                            ? "border-indigo-500 bg-indigo-500/15"
                            : darkMode
                            ? "border-transparent hover:bg-slate-800"
                            : "border-transparent hover:bg-slate-100"
                        } ${item.hidden ? "opacity-45" : ""}`}
                      >
                        <span
                          className="w-3 h-3 rounded-sm border border-slate-400/50 shrink-0"
                          style={{ backgroundColor: item.color && item.color !== "transparent" ? item.color : COLORS[item.type] }}
                        />
                        <span className="flex-1 truncate font-medium">
                          {item.text?.split("\n")[0] || item.type}
                        </span>
                        {canEdit && (
                          <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100">
                            <button
                              onClick={(e) => { e.stopPropagation(); onStepLayer(item.id, "up"); }}
                              className="p-0.5 rounded hover:bg-slate-500/20"
                              title="Move layer up"
                            >
                              <ArrowUp size={11} />
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); onStepLayer(item.id, "down"); }}
                              className="p-0.5 rounded hover:bg-slate-500/20"
                              title="Move layer down"
                            >
                              <ArrowDown size={11} />
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); onToggleHidden(item.id); }}
                              className="p-0.5 rounded hover:bg-slate-500/20"
                              title={item.hidden ? "Show" : "Hide"}
                            >
                              {item.hidden ? <EyeOff size={11} /> : <Eye size={11} />}
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); onToggleLock(item.id); }}
                              className="p-0.5 rounded hover:bg-slate-500/20"
                              title={item.locked ? "Unlock" : "Lock"}
                            >
                              {item.locked ? <Lock size={11} /> : <Unlock size={11} />}
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); onDeleteLayer(item.id); }}
                              className="p-0.5 rounded text-red-500 hover:bg-red-500/15"
                              title="Delete"
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}