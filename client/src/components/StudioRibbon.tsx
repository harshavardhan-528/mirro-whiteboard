import { useEffect, useState } from "react";
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  ArrowUp,
  ArrowDown,
  Copy,
  Lock,
  Unlock,
  Trash2,
  Plus,
  Minus,
  Grid,
  Maximize2,
  EyeOff,
} from "lucide-react";
import {
  type BoardObject,
  FONT_FAMILIES,
  type FontFamilyKey,
  SWATCHES,
  type StrokeStyle,
  TEXT_SWATCHES,
  type Tool,
  resolveFontSize,
  resolveRadius,
  resolveStrokeStyle,
  resolveStrokeWidth,
  resolveTextColor,
} from "../types";

export type AlignMode = "left" | "centerX" | "right" | "top" | "centerY" | "bottom" | "distH" | "distV";

interface StudioRibbonProps {
  darkMode: boolean;
  canEdit: boolean;
  activeTool?: Tool;
  penColor?: string;
  onChangePenColor?: (color: string) => void;
  selectedObjs: BoardObject[];
  snapToGrid: boolean;
  onToggleGrid: () => void;
  onZoomToFit: () => void;
  onPatchSelected: (patch: Partial<BoardObject>) => void;
  onAlign: (mode: AlignMode) => void;
  onShiftLayer: (dir: "front" | "back") => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const INK_SWATCHES = ["#0F172A", "#4F46E5", "#DC2626", "#059669", "#D97706", "#FACC15", "#FFFFFF"];
const STROKE_WIDTHS = [2, 3, 6, 12, 18];

const AlignIcon = ({ kind }: { kind: AlignMode }) => {
  const s = "currentColor";
  switch (kind) {
    case "left":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M2 2v12" stroke={s} strokeWidth="1.6" strokeLinecap="round" />
          <rect x="4.5" y="3.5" width="9" height="3" rx="1" fill={s} />
          <rect x="4.5" y="9" width="5.5" height="3" rx="1" fill={s} />
        </svg>
      );
    case "centerX":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M8 2v12" stroke={s} strokeWidth="1.4" strokeDasharray="2 1.5" />
          <rect x="3" y="3.5" width="10" height="3" rx="1" fill={s} />
          <rect x="5" y="9" width="6" height="3" rx="1" fill={s} />
        </svg>
      );
    case "right":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M14 2v12" stroke={s} strokeWidth="1.6" strokeLinecap="round" />
          <rect x="2.5" y="3.5" width="9" height="3" rx="1" fill={s} />
          <rect x="6" y="9" width="5.5" height="3" rx="1" fill={s} />
        </svg>
      );
    case "top":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M2 2h12" stroke={s} strokeWidth="1.6" strokeLinecap="round" />
          <rect x="3.5" y="4.5" width="3" height="9" rx="1" fill={s} />
          <rect x="9" y="4.5" width="3" height="5.5" rx="1" fill={s} />
        </svg>
      );
    case "centerY":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M2 8h12" stroke={s} strokeWidth="1.4" strokeDasharray="2 1.5" />
          <rect x="3.5" y="3" width="3" height="10" rx="1" fill={s} />
          <rect x="9" y="5" width="3" height="6" rx="1" fill={s} />
        </svg>
      );
    case "bottom":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M2 14h12" stroke={s} strokeWidth="1.6" strokeLinecap="round" />
          <rect x="3.5" y="2.5" width="3" height="9" rx="1" fill={s} />
          <rect x="9" y="6" width="3" height="5.5" rx="1" fill={s} />
        </svg>
      );
    case "distH":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M2 2v12M14 2v12" stroke={s} strokeWidth="1.3" strokeLinecap="round" />
          <rect x="6" y="4" width="4" height="8" rx="1" fill={s} />
        </svg>
      );
    case "distV":
      return (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M2 2h12M2 14h12" stroke={s} strokeWidth="1.3" strokeLinecap="round" />
          <rect x="4" y="6" width="8" height="4" rx="1" fill={s} />
        </svg>
      );
  }
};

export default function StudioRibbon({
  darkMode,
  canEdit,
  activeTool = "select",
  penColor = "#0F172A",
  onChangePenColor,
  selectedObjs,
  snapToGrid,
  onToggleGrid,
  onZoomToFit,
  onPatchSelected,
  onAlign,
  onShiftLayer,
  onDuplicate,
  onDelete,
}: StudioRibbonProps) {
  const singleObj = selectedObjs.length === 1 ? selectedObjs[0] : null;
  const singleFontSize = singleObj && singleObj.type !== "stroke" && singleObj.type !== "connector"
    ? resolveFontSize(singleObj)
    : 14;
  const [fontSizeDraft, setFontSizeDraft] = useState(String(singleFontSize));

  useEffect(() => {
    setFontSizeDraft(String(singleFontSize));
  }, [singleObj?.id, singleFontSize]);

  const barCls = darkMode
    ? "bg-slate-900 border-slate-800 text-slate-100"
    : "bg-white border-slate-200 text-slate-700";
  const divCls = darkMode ? "h-5 w-px bg-slate-700/80 mx-1 shrink-0" : "h-5 w-px bg-slate-200 mx-1 shrink-0";
  const btnCls = (active?: boolean) =>
    `p-1.5 rounded-lg text-xs transition shrink-0 flex items-center justify-center ${
      active
        ? "bg-indigo-600 text-white shadow-sm"
        : darkMode
        ? "hover:bg-slate-800 text-slate-200"
        : "hover:bg-slate-100 text-slate-700"
    }`;
  const inputCls = darkMode
    ? "bg-slate-800 border-slate-700 text-slate-100"
    : "bg-slate-50 border-slate-200 text-slate-800";

  const hasStrokeSelected = selectedObjs.some((o) => o.type === "stroke");
  const isDrawingTool = activeTool === "pen" || activeTool === "highlighter";

  const commitFontSizeDraft = () => {
    const parsed = Number(fontSizeDraft);
    if (!Number.isFinite(parsed)) {
      setFontSizeDraft(String(singleFontSize));
      return;
    }
    const clamped = Math.min(72, Math.max(10, Math.round(parsed)));
    setFontSizeDraft(String(clamped));
    onPatchSelected({ fontSizePx: clamped });
  };

  const renderInkControls = (primaryStroke?: BoardObject) => {
    const activeInkColor = primaryStroke
      ? primaryStroke.strokeColor || (primaryStroke.isHighlighter ? "#FACC15" : "#0F172A")
      : activeTool === "highlighter"
      ? "#FACC15"
      : penColor;

    const currentStrokeWidth = primaryStroke ? resolveStrokeWidth(primaryStroke) : 3;

    return (
      <div className="flex items-center gap-1 shrink-0">
        <span className="text-[10px] font-semibold uppercase tracking-wider opacity-60 mr-0.5">Ink</span>
        {INK_SWATCHES.map((hex) => (
          <button
            key={hex}
            type="button"
            onClick={() => {
              if (activeTool === "pen" || activeTool === "highlighter") {
                onChangePenColor?.(hex);
              }
              if (hasStrokeSelected) {
                onPatchSelected({ strokeColor: hex });
              }
            }}
            style={{ backgroundColor: hex }}
            className={`w-4 h-4 rounded-full border transition ${
              activeInkColor.toUpperCase() === hex.toUpperCase()
                ? "ring-2 ring-indigo-500 ring-offset-1 scale-110 border-white"
                : "border-slate-400/50 hover:scale-105"
            }`}
            title={`Ink ${hex}`}
          />
        ))}
        {hasStrokeSelected && (
          <div className="flex items-center gap-0.5 ml-1">
            {STROKE_WIDTHS.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => onPatchSelected({ strokeWidth: w })}
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                  currentStrokeWidth === w
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : darkMode
                    ? "border-slate-700 hover:bg-slate-800"
                    : "border-slate-200 hover:bg-slate-100"
                }`}
                title={`Stroke ${w}px`}
              >
                {w}px
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  // Empty selection (or drawing tool active): show ink controls for pen/highlighter, else canvas controls
  if (selectedObjs.length === 0 || !canEdit) {
    return (
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className={`fixed top-12 left-0 right-0 z-30 h-11 px-4 border-b flex items-center justify-between text-xs gap-3 overflow-x-auto ${barCls}`}
      >
        <div className="flex items-center gap-2 shrink-0">
          {canEdit && isDrawingTool && (
            <>
              {renderInkControls()}
              <div className={divCls} />
            </>
          )}
          <button type="button" onClick={onToggleGrid} className={btnCls(snapToGrid)} title="Toggle 20px snap grid">
            <Grid size={14} className="mr-1" />
            <span className="font-medium">{snapToGrid ? "Grid Snap: On" : "Grid Snap: Off"}</span>
          </button>
          <button type="button" onClick={onZoomToFit} className={btnCls(false)} title="Zoom to fit (0)">
            <Maximize2 size={14} className="mr-1" />
            <span className="font-medium">Fit Board</span>
          </button>
        </div>
        <div className="text-[11px] opacity-60 truncate">
          {canEdit
            ? isDrawingTool
              ? "Drag on canvas to sketch · Pick ink color above · Esc or V to return to Select"
              : "Double-click a shape to edit text · Drag empty canvas to multi-select · Hold Space to pan · Right-click for menu"
            : "Read-only / Commenter mode — switch to Owner or Editor to unlock formatting"}
        </div>
      </div>
    );
  }

  // Stroke-only selection
  if (selectedObjs.length === 1 && selectedObjs[0].type === "stroke") {
    const strokeObj = selectedObjs[0];
    const opacityPct = Math.round((typeof strokeObj.opacity === "number" ? strokeObj.opacity : 1) * 100);
    return (
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className={`fixed top-12 left-0 right-0 z-30 h-11 px-4 border-b flex items-center gap-2 text-xs overflow-x-auto ${barCls}`}
      >
        <span className="font-semibold text-[11px] px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-500 shrink-0">
          {strokeObj.isHighlighter ? "Highlighter" : "Pen Stroke"}
        </span>
        <div className={divCls} />
        {renderInkControls(strokeObj)}
        <div className={divCls} />
        <label className="flex items-center gap-1 text-[10px] opacity-80 shrink-0" title={`Opacity ${opacityPct}%`}>
          {opacityPct}%
          <input
            type="range"
            min={15}
            max={100}
            value={opacityPct}
            onChange={(e) => onPatchSelected({ opacity: Number(e.target.value) / 100 })}
            className="w-12 accent-indigo-600"
          />
        </label>
        <div className={divCls} />
        <button type="button" onClick={() => onShiftLayer("front")} className={btnCls(false)} title="Bring to Front">
          <ArrowUp size={14} />
        </button>
        <button type="button" onClick={() => onShiftLayer("back")} className={btnCls(false)} title="Send to Back">
          <ArrowDown size={14} />
        </button>
        <button type="button" onClick={onDuplicate} className={btnCls(false)} title="Duplicate (Ctrl+D)">
          <Copy size={14} />
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-500 text-[11px] font-semibold shrink-0"
        >
          <Trash2 size={13} /> Delete
        </button>
      </div>
    );
  }

  // Connector-only selection
  if (selectedObjs.length === 1 && selectedObjs[0].type === "connector") {
    const conn = selectedObjs[0];
    return (
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className={`fixed top-12 left-0 right-0 z-30 h-11 px-4 border-b flex items-center gap-2 text-xs overflow-x-auto ${barCls}`}
      >
        <span className="font-semibold text-[11px] px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-500 shrink-0">
          Arrow Connector
        </span>
        <div className={divCls} />
        <label className="flex items-center gap-1.5 shrink-0 text-[11px]">
          Color
          <input
            type="color"
            value={conn.strokeColor || (darkMode ? "#94A3B8" : "#475569")}
            onChange={(e) => onPatchSelected({ strokeColor: e.target.value })}
            className="w-6 h-6 rounded border-0 cursor-pointer bg-transparent"
          />
        </label>
        <label className="flex items-center gap-1.5 shrink-0 text-[11px]">
          Width
          <select
            value={conn.strokeWidth || 2.5}
            onChange={(e) => onPatchSelected({ strokeWidth: Number(e.target.value) })}
            className={`px-2 py-1 rounded border text-[11px] outline-none ${inputCls}`}
          >
            <option value={1.5}>1.5px</option>
            <option value={2.5}>2.5px</option>
            <option value={4}>4px</option>
            <option value={6}>6px</option>
          </select>
        </label>
        <select
          value={conn.strokeStyle || "solid"}
          onChange={(e) => onPatchSelected({ strokeStyle: e.target.value as StrokeStyle })}
          className={`px-2 py-1 rounded border text-[11px] outline-none shrink-0 ${inputCls}`}
        >
          <option value="solid">Solid</option>
          <option value="dashed">Dashed</option>
        </select>
        <div className={divCls} />
        <button
          type="button"
          onClick={onDelete}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-500 text-[11px] font-semibold shrink-0"
        >
          <Trash2 size={13} /> Delete Arrow
        </button>
      </div>
    );
  }

  // Multi-selection bulk align / distribute ribbon
  if (selectedObjs.length >= 2) {
    const canDist = selectedObjs.filter((o) => o.type !== "connector" && o.type !== "stroke").length >= 3;
    const allLocked = selectedObjs.every((o) => o.locked);
    return (
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className={`fixed top-12 left-0 right-0 z-30 h-11 px-4 border-b flex items-center gap-1.5 text-xs overflow-x-auto ${barCls}`}
      >
        <span className="font-semibold text-[11px] px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-500 shrink-0">
          {selectedObjs.length} selected
        </span>
        <div className={divCls} />
        <span className="text-[10px] uppercase tracking-wider opacity-50 mr-0.5 shrink-0">Align</span>
        {(["left", "centerX", "right", "top", "centerY", "bottom"] as AlignMode[]).map((m) => (
          <button key={m} type="button" onClick={() => onAlign(m)} className={btnCls(false)} title={`Align ${m}`}>
            <AlignIcon kind={m} />
          </button>
        ))}
        <div className={divCls} />
        <span className="text-[10px] uppercase tracking-wider opacity-50 mr-0.5 shrink-0">Distribute</span>
        <button
          type="button"
          onClick={() => onAlign("distH")}
          disabled={!canDist}
          className={`${btnCls(false)} disabled:opacity-30`}
          title="Distribute Horizontally (3+ items)"
        >
          <AlignIcon kind="distH" />
        </button>
        <button
          type="button"
          onClick={() => onAlign("distV")}
          disabled={!canDist}
          className={`${btnCls(false)} disabled:opacity-30`}
          title="Distribute Vertically (3+ items)"
        >
          <AlignIcon kind="distV" />
        </button>
        <div className={divCls} />
        <div className="flex items-center gap-1 shrink-0">
          {SWATCHES.slice(0, 6).map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => onPatchSelected({ color: hex })}
              style={{ backgroundColor: hex }}
              className="w-4 h-4 rounded-full border border-slate-400/50 hover:scale-110 transition"
              title={`Fill all ${hex}`}
            />
          ))}
        </div>
        <div className={divCls} />
        <button type="button" onClick={() => onShiftLayer("front")} className={btnCls(false)} title="Bring to Front">
          <ArrowUp size={14} />
        </button>
        <button type="button" onClick={() => onShiftLayer("back")} className={btnCls(false)} title="Send to Back">
          <ArrowDown size={14} />
        </button>
        <button type="button" onClick={onDuplicate} className={btnCls(false)} title="Duplicate (Ctrl+D)">
          <Copy size={14} />
        </button>
        <button
          type="button"
          onClick={() => onPatchSelected({ locked: !allLocked })}
          className={btnCls(allLocked)}
          title={allLocked ? "Unlock all" : "Lock all"}
        >
          {allLocked ? <Lock size={14} /> : <Unlock size={14} />}
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/15 shrink-0"
          title="Delete selected (Del)"
        >
          <Trash2 size={14} />
        </button>
      </div>
    );
  }

  // Single-node full Canva / MS Word formatting ribbon
  const obj = selectedObjs[0];
  const fontSizePx = resolveFontSize(obj);
  const strokeW = resolveStrokeWidth(obj);
  const strokeS = resolveStrokeStyle(obj);
  const radius = resolveRadius(obj);
  const opacityPct = Math.round((typeof obj.opacity === "number" ? obj.opacity : 1) * 100);
  const fillVal = obj.color || "#FEF08A";

  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      className={`fixed top-12 left-0 right-0 z-30 h-11 px-3 border-b flex items-center gap-1 text-xs overflow-x-auto ${barCls}`}
    >
      {/* Font Family */}
      <select
        value={obj.fontFamily || "sans"}
        onChange={(e) => onPatchSelected({ fontFamily: e.target.value as FontFamilyKey })}
        className={`h-7 px-1.5 rounded-md border text-[11px] font-medium outline-none shrink-0 ${inputCls}`}
        title="Font family"
      >
        {(Object.keys(FONT_FAMILIES) as FontFamilyKey[]).map((key) => (
          <option key={key} value={key}>
            {FONT_FAMILIES[key].label}
          </option>
        ))}
      </select>

      {/* Numeric Font Size (10–72px) */}
      <div className={`flex items-center border rounded-md h-7 shrink-0 ${inputCls}`}>
        <button
          type="button"
          onClick={() => onPatchSelected({ fontSizePx: Math.max(10, fontSizePx - 2) })}
          className="px-1.5 h-full hover:bg-indigo-500/15 rounded-l-md"
          title="Decrease font size"
        >
          <Minus size={11} />
        </button>
        <input
          type="number"
          min={10}
          max={72}
          value={fontSizeDraft}
          onChange={(e) => setFontSizeDraft(e.target.value)}
          onBlur={commitFontSizeDraft}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitFontSizeDraft();
            }
          }}
          className="w-9 text-center bg-transparent text-[11px] font-semibold outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
        />
        <button
          type="button"
          onClick={() => onPatchSelected({ fontSizePx: Math.min(72, fontSizePx + 2) })}
          className="px-1.5 h-full hover:bg-indigo-500/15 rounded-r-md"
          title="Increase font size"
        >
          <Plus size={11} />
        </button>
      </div>

      <div className={divCls} />

      {/* B / I / U / S */}
      <button type="button" onClick={() => onPatchSelected({ bold: !obj.bold })} className={btnCls(obj.bold)} title="Bold">
        <Bold size={13} />
      </button>
      <button type="button" onClick={() => onPatchSelected({ italic: !obj.italic })} className={btnCls(obj.italic)} title="Italic">
        <Italic size={13} />
      </button>
      <button type="button" onClick={() => onPatchSelected({ underline: !obj.underline })} className={btnCls(obj.underline)} title="Underline">
        <Underline size={13} />
      </button>
      <button type="button" onClick={() => onPatchSelected({ strikethrough: !obj.strikethrough })} className={btnCls(obj.strikethrough)} title="Strikethrough">
        <Strikethrough size={13} />
      </button>

      {/* Text Color */}
      <label className="relative flex flex-col items-center justify-center w-7 h-7 rounded-lg hover:bg-indigo-500/15 cursor-pointer shrink-0" title="Text color">
        <span className="text-[11px] font-bold leading-none">A</span>
        <span
          className="w-4 h-1 rounded-full mt-0.5 border border-slate-400/40"
          style={{ backgroundColor: resolveTextColor(obj, darkMode) }}
        />
        <input
          type="color"
          value={resolveTextColor(obj, darkMode)}
          onChange={(e) => onPatchSelected({ textColor: e.target.value })}
          className="absolute inset-0 opacity-0 cursor-pointer"
        />
      </label>

      <div className={divCls} />

      {/* Alignment */}
      <button type="button" onClick={() => onPatchSelected({ align: "left" })} className={btnCls(obj.align === "left")} title="Align Left">
        <AlignLeft size={13} />
      </button>
      <button
        type="button"
        onClick={() => onPatchSelected({ align: "center" })}
        className={btnCls(!obj.align || obj.align === "center")}
        title="Align Center"
      >
        <AlignCenter size={13} />
      </button>
      <button type="button" onClick={() => onPatchSelected({ align: "right" })} className={btnCls(obj.align === "right")} title="Align Right">
        <AlignRight size={13} />
      </button>

      <div className={divCls} />

      {/* Fill Color Quick Picker + Swatches */}
      <div className="flex items-center gap-1 shrink-0" title="Fill color">
        <label className="relative w-5 h-5 rounded border border-slate-400/60 cursor-pointer overflow-hidden shrink-0" title="Custom fill">
          <span
            className="block w-full h-full"
            style={{
              background:
                fillVal === "transparent"
                  ? "repeating-linear-gradient(45deg,#e2e8f0,#e2e8f0 3px,#fff 3px,#fff 6px)"
                  : fillVal,
            }}
          />
          <input
            type="color"
            value={fillVal === "transparent" ? "#ffffff" : fillVal}
            onChange={(e) => onPatchSelected({ color: e.target.value })}
            className="absolute inset-0 opacity-0 cursor-pointer"
          />
        </label>
        {SWATCHES.slice(0, 5).map((hex) => (
          <button
            key={hex}
            type="button"
            onClick={() => onPatchSelected({ color: hex })}
            style={{ backgroundColor: hex }}
            className={`w-4 h-4 rounded-full border border-slate-400/50 transition hover:scale-110 ${
              obj.color === hex ? "ring-2 ring-indigo-500" : ""
            }`}
            title={hex}
          />
        ))}
        {obj.type === "text" && (
          <button
            type="button"
            onClick={() => onPatchSelected({ color: "transparent" })}
            className="px-1.5 py-0.5 text-[10px] rounded border border-slate-400/40 hover:border-indigo-500"
            title="Transparent fill"
          >
            None
          </button>
        )}
      </div>

      <div className={divCls} />

      {/* Border / Stroke */}
      <div className="flex items-center gap-1 shrink-0">
        <label className="relative w-4 h-4 rounded border-2 cursor-pointer shrink-0" style={{ borderColor: obj.strokeColor || "#64748B" }} title="Border color">
          <input
            type="color"
            value={obj.strokeColor || "#64748B"}
            onChange={(e) => onPatchSelected({ strokeColor: e.target.value, strokeStyle: strokeS === "none" ? "solid" : strokeS, strokeWidth: strokeW || 1.5 })}
            className="absolute inset-0 opacity-0 cursor-pointer"
          />
        </label>
        <select
          value={strokeS === "none" ? "none" : `${strokeS}:${strokeW}`}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "none") onPatchSelected({ strokeStyle: "none", strokeWidth: 0 });
            else {
              const [st, w] = v.split(":");
              onPatchSelected({ strokeStyle: st as StrokeStyle, strokeWidth: Number(w) });
            }
          }}
          className={`h-7 px-1 rounded-md border text-[10px] outline-none ${inputCls}`}
          title="Border style & width"
        >
          <option value="none">No border</option>
          <option value="solid:1">Thin</option>
          <option value="solid:1.5">Medium</option>
          <option value="solid:3">Thick</option>
          <option value="dashed:2">Dashed</option>
        </select>
      </div>

      {/* Corner Radius (for box/sticky/card/frame) */}
      {obj.type !== "ellipse" && obj.shapeKind !== "diamond" && (
        <label className="flex items-center gap-1 text-[10px] opacity-80 shrink-0 ml-1" title="Corner radius">
          R
          <input
            type="range"
            min={0}
            max={40}
            value={Math.min(40, radius)}
            onChange={(e) => onPatchSelected({ borderRadius: Number(e.target.value) })}
            className="w-12 accent-indigo-600"
          />
        </label>
      )}

      {/* Opacity */}
      <label className="flex items-center gap-1 text-[10px] opacity-80 shrink-0 ml-1" title={`Opacity ${opacityPct}%`}>
        {opacityPct}%
        <input
          type="range"
          min={15}
          max={100}
          value={opacityPct}
          onChange={(e) => onPatchSelected({ opacity: Number(e.target.value) / 100 })}
          className="w-12 accent-indigo-600"
        />
      </label>

      <div className={divCls} />

      {/* Quick Text Color Swatch dot shortcut for dark cards */}
      <div className="hidden xl:flex items-center gap-0.5 shrink-0">
        {TEXT_SWATCHES.slice(0, 3).map((tc) => (
          <button
            key={tc}
            type="button"
            onClick={() => onPatchSelected({ textColor: tc })}
            style={{ backgroundColor: tc }}
            className="w-3 h-3 rounded-sm border border-slate-400/50 hover:scale-125 transition"
            title={`Text ${tc}`}
          />
        ))}
      </div>

      {/* Order / Lock / Hide / Duplicate / Delete */}
      <button type="button" onClick={() => onShiftLayer("front")} className={btnCls(false)} title="Bring to Front">
        <ArrowUp size={13} />
      </button>
      <button type="button" onClick={() => onShiftLayer("back")} className={btnCls(false)} title="Send to Back">
        <ArrowDown size={13} />
      </button>
      <button type="button" onClick={onDuplicate} className={btnCls(false)} title="Duplicate (Ctrl+D)">
        <Copy size={13} />
      </button>
      <button type="button" onClick={() => onPatchSelected({ hidden: true })} className={btnCls(false)} title="Hide (restore from Layers)">
        <EyeOff size={13} />
      </button>
      <button
        type="button"
        onClick={() => onPatchSelected({ locked: !obj.locked })}
        className={btnCls(obj.locked)}
        title={obj.locked ? "Unlock" : "Lock"}
      >
        {obj.locked ? <Lock size={13} /> : <Unlock size={13} />}
      </button>
      <button
        type="button"
        onClick={onDelete}
        disabled={obj.locked}
        className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/15 disabled:opacity-30 shrink-0"
        title="Delete (Del)"
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}