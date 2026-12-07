import React from "react";
import { StickyNote } from "lucide-react";
import type { HighlightRecord } from "../../services/annotationTypes";
import { detectTextDirection } from "../../services/arabicTextUtils";

interface HighlightOverlayProps {
  highlights: HighlightRecord[];
  activeHighlightId: string | null;
  zoom: number;
  onSelectHighlight: (
    highlightId: string,
    anchor?: { x: number; y: number }
  ) => void;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return `rgba(253, 224, 71, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Renders normalized [0..1] interactive PDF annotations (`highlight`, `underline`,
 * `strikeout`, `note`, `freetext`, `ink`) over a PDF page so every annotation
 * scales crisply across any zoom level (50% - 300%).
 */
export const HighlightOverlay: React.FC<HighlightOverlayProps> = ({
  highlights,
  activeHighlightId,
  zoom,
  onSelectHighlight,
}) => {
  if (highlights.length === 0) return null;

  const inkHighlights = highlights.filter(
    (hl) => hl.type === "ink" && hl.inkStrokes && hl.inkStrokes.length > 0
  );
  const boxHighlights = highlights.filter((hl) => hl.type !== "ink");

  const buildTooltip = (hl: HighlightRecord) => {
    const parts: string[] = [];
    if (hl.text_content) parts.push(hl.text_content);
    if (hl.note) parts.push(`Note: ${hl.note}`);
    if (hl.tags.length > 0) {
      parts.push(hl.tags.map((t) => `#${t.name}`).join(" "));
    }
    return parts.join("\n\n");
  };

  return (
    <div
      className="pointer-events-none absolute inset-0 z-[15] overflow-hidden"
      aria-hidden="true"
    >
      {/* 1. Vector Ink / Freehand Drawings SVG Layer */}
      {inkHighlights.length > 0 && (
        <svg
          viewBox="0 0 1 1"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          {inkHighlights.map((hl) => {
            const isActive = hl.id === activeHighlightId;
            const strokePx = (hl.strokeWidth ?? 2.5) * zoom;
            const hitPx = Math.max(14, strokePx + 10);

            return (
              <g key={hl.id} className="pointer-events-auto cursor-pointer">
                {hl.inkStrokes!.map((stroke, sIdx) => {
                  const ptsAttr = stroke
                    .map((p) => `${p.x.toFixed(5)},${p.y.toFixed(5)}`)
                    .join(" ");
                  return (
                    <React.Fragment key={`${hl.id}-ink-${sIdx}`}>
                      <polyline
                        points={ptsAttr}
                        fill="none"
                        stroke={hl.color}
                        strokeOpacity={isActive ? 1 : 0.9}
                        strokeWidth={isActive ? strokePx + 1.5 : strokePx}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                      <polyline
                        points={ptsAttr}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={hitPx}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectHighlight(hl.id, {
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                      >
                        <title>{buildTooltip(hl)}</title>
                      </polyline>
                    </React.Fragment>
                  );
                })}
              </g>
            );
          })}
        </svg>
      )}

      {/* 2. Box / Markup / Sticky Note / FreeText Annotations */}
      {boxHighlights.map((hl) => {
        const isActive = hl.id === activeHighlightId;
        const hasMeta = Boolean(hl.note || hl.tags.length > 0);
        const tooltip = buildTooltip(hl);

        if (hl.type === "note") {
          const anchorRect = hl.rects[0];
          if (!anchorRect) return null;
          return (
            <button
              key={hl.id}
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onSelectHighlight(hl.id, { x: e.clientX, y: e.clientY });
              }}
              title={tooltip}
              style={{
                left: `${anchorRect.x * 100}%`,
                top: `${anchorRect.y * 100}%`,
                backgroundColor: hl.color,
              }}
              className={`pointer-events-auto absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-lg border border-slate-900/25 text-slate-900 shadow-md transition hover:scale-110 ${
                isActive ? "ring-2 ring-slate-900 dark:ring-amber-300 scale-110" : ""
              }`}
            >
              <StickyNote className="h-3.5 w-3.5" />
            </button>
          );
        }

        if (hl.type === "freetext") {
          const boxRect = hl.rects[0];
          if (!boxRect) return null;
          const textDir = detectTextDirection(hl.text_content);
          const fontPx = Math.max(9, (hl.fontSize ?? 13) * zoom * 0.9);
          return (
            <div
              key={hl.id}
              dir={textDir}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onSelectHighlight(hl.id, { x: e.clientX, y: e.clientY });
              }}
              title={tooltip}
              style={{
                left: `${boxRect.x * 100}%`,
                top: `${boxRect.y * 100}%`,
                minWidth: `${Math.max(boxRect.width * 100, 12)}%`,
                minHeight: `${Math.max(boxRect.height * 100, 3.5)}%`,
                backgroundColor: hexToRgba(hl.color || "#fde047", 0.25),
                borderColor: hl.color || "#fde047",
                fontSize: `${fontPx}px`,
              }}
              className={`pointer-events-auto absolute cursor-pointer rounded-md border px-2 py-1 font-sans leading-snug text-slate-900 shadow-xs backdrop-blur-[1px] transition dark:bg-slate-900/80 dark:text-slate-100 ${
                textDir === "rtl" ? "font-arabic text-right" : "text-left"
              } ${
                isActive
                  ? "ring-2 ring-slate-900 dark:ring-amber-300"
                  : "hover:ring-1 hover:ring-slate-500"
              }`}
            >
              {hl.text_content}
            </div>
          );
        }

        // Text markups: highlight, underline, strikeout
        return (
          <React.Fragment key={hl.id}>
            {hl.rects.map((rect, idx) => {
              const handleSelect = (e: React.MouseEvent) => {
                e.stopPropagation();
                onSelectHighlight(hl.id, { x: e.clientX, y: e.clientY });
              };

              if (hl.type === "underline") {
                return (
                  <div
                    key={`${hl.id}-${idx}`}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={handleSelect}
                    title={tooltip}
                    style={{
                      left: `${rect.x * 100}%`,
                      top: `${rect.y * 100}%`,
                      width: `${rect.width * 100}%`,
                      height: `${rect.height * 100}%`,
                      borderBottom: `${Math.max(2, 2.2 * zoom)}px solid ${
                        hl.color
                      }`,
                    }}
                    className={`pointer-events-auto absolute cursor-pointer transition hover:bg-slate-900/5 dark:hover:bg-white/10 ${
                      isActive ? "ring-1 ring-slate-900/70 dark:ring-amber-300" : ""
                    }`}
                  />
                );
              }

              if (hl.type === "strikeout") {
                return (
                  <div
                    key={`${hl.id}-${idx}`}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={handleSelect}
                    title={tooltip}
                    style={{
                      left: `${rect.x * 100}%`,
                      top: `${rect.y * 100}%`,
                      width: `${rect.width * 100}%`,
                      height: `${rect.height * 100}%`,
                    }}
                    className={`pointer-events-auto absolute cursor-pointer transition hover:bg-slate-900/5 dark:hover:bg-white/10 ${
                      isActive ? "ring-1 ring-slate-900/70 dark:ring-amber-300" : ""
                    }`}
                  >
                    <div
                      style={{
                        backgroundColor: hl.color,
                        height: `${Math.max(1.5, 1.8 * zoom)}px`,
                      }}
                      className="absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-full"
                    />
                  </div>
                );
              }

              // Default: Highlight
              return (
                <div
                  key={`${hl.id}-${idx}`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={handleSelect}
                  title={tooltip}
                  style={{
                    left: `${rect.x * 100}%`,
                    top: `${rect.y * 100}%`,
                    width: `${rect.width * 100}%`,
                    height: `${rect.height * 100}%`,
                    backgroundColor: hl.color,
                  }}
                  className={`pointer-events-auto absolute cursor-pointer rounded-[2px] mix-blend-multiply dark:mix-blend-normal transition-shadow ${
                    isActive
                      ? "ring-2 ring-slate-900/80 dark:ring-amber-300 opacity-80 dark:opacity-45"
                      : "opacity-55 hover:opacity-75 dark:opacity-35 dark:hover:opacity-50"
                  }`}
                />
              );
            })}

            {/* Subtle note/tag indicator dot on first rect */}
            {hasMeta && hl.rects[0] && (
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectHighlight(hl.id, { x: e.clientX, y: e.clientY });
                }}
                title={tooltip}
                style={{
                  left: `${(hl.rects[0].x + hl.rects[0].width) * 100}%`,
                  top: `${hl.rects[0].y * 100}%`,
                  backgroundColor: hl.color,
                }}
                className="pointer-events-auto absolute z-20 -translate-x-1/2 -translate-y-1/2 flex h-4 w-4 items-center justify-center rounded-full border border-slate-900/30 text-[9px] shadow-sm transition hover:scale-125"
              >
                💬
              </button>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};
