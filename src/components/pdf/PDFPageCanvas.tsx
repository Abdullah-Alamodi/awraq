import React, { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import { TextLayer } from "pdfjs-dist";
import { HighlightOverlay } from "./HighlightOverlay";
import type { PendingSelection } from "./HighlightPopover";
import type {
  HighlightColor,
  HighlightRecord,
  NormalizedPoint,
  NormalizedRect,
} from "../../services/annotationTypes";
import { useAppStore } from "../../store/useAppStore";
import {
  buildPageSpatialIndex,
  buildSpatialIndexFromPdfTextContent,
  computeGeometricSelectionFromPoints,
  computeWordSelectionAtPoint,
  normalizeExtractedPdfText,
  type PageSpatialIndex,
} from "../../services/arabicTextUtils";

interface PDFPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  highlights: HighlightRecord[];
  activeHighlightId: string | null;
  pendingSelectionRects?: NormalizedRect[];
  pendingSelectionColor?: HighlightColor;
  onSelectHighlight: (
    highlightId: string,
    anchor?: { x: number; y: number }
  ) => void;
  onTextSelected: (selection: PendingSelection) => void;
  onQuickCreateMarkup: (selection: PendingSelection) => void;
  onCreateInkStroke: (
    pageNumber: number,
    points: NormalizedPoint[]
  ) => void;
  onPageVisible: (pageNumber: number) => void;
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

function extractSurroundingContextFromSpatialIndex(
  spatialIndex: PageSpatialIndex | null,
  textLayerEl: HTMLElement,
  selectedText: string
): { prefixContext: string; suffixContext: string } {
  const rawPageText = spatialIndex
    ? spatialIndex.lines
        .map((l) => l.cells.map((c) => c.char).join(""))
        .join(" ")
    : textLayerEl.textContent || "";

  const fullPageText = normalizeExtractedPdfText(rawPageText);
  const normalizedQuote = normalizeExtractedPdfText(selectedText);
  const matchIdx = fullPageText.indexOf(normalizedQuote);

  if (matchIdx === -1) {
    return { prefixContext: "", suffixContext: "" };
  }

  const prefixStart = Math.max(0, matchIdx - 48);
  const suffixEnd = Math.min(
    fullPageText.length,
    matchIdx + normalizedQuote.length + 48
  );

  return {
    prefixContext: fullPageText.slice(prefixStart, matchIdx).trim(),
    suffixContext: fullPageText
      .slice(matchIdx + normalizedQuote.length, suffixEnd)
      .trim(),
  };
}

export const PDFPageCanvas: React.FC<PDFPageCanvasProps> = ({
  pdfDoc,
  pageNumber,
  zoom,
  highlights,
  activeHighlightId,
  pendingSelectionRects = [],
  pendingSelectionColor = "#fde047",
  onSelectHighlight,
  onTextSelected,
  onQuickCreateMarkup,
  onCreateInkStroke,
  onPageVisible,
}) => {
  const pageContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const spatialIndexRef = useRef<PageSpatialIndex | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const inkPointsRef = useRef<NormalizedPoint[] | null>(null);

  const theme = useAppStore((s) => s.theme);
  const darkPdfTint = useAppStore((s) => s.darkPdfTint);
  const activeTool = useAppStore((s) => s.activeTool);
  const activeColor = useAppStore((s) => s.activeColor);
  const inkStrokeWidth = useAppStore((s) => s.inkStrokeWidth);
  const setSinglePageText = useAppStore((s) => s.setSinglePageText);

  const [isNearViewport, setIsNearViewport] = useState(pageNumber <= 3);
  const [liveDragRects, setLiveDragRects] = useState<NormalizedRect[]>([]);
  const [liveInkPoints, setLiveInkPoints] = useState<NormalizedPoint[]>([]);
  const [dimensions, setDimensions] = useState<{
    width: number;
    height: number;
  }>({
    width: Math.round(612 * zoom),
    height: Math.round(792 * zoom),
  });

  // Virtualized IntersectionObserver
  useEffect(() => {
    const el = pageContainerRef.current;
    if (!el) return;

    const visibilityObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsNearViewport(true);
            if (entry.intersectionRatio >= 0.35) {
              onPageVisible(pageNumber);
            }
          }
        }
      },
      {
        rootMargin: "900px 0px 900px 0px",
        threshold: [0.01, 0.35, 0.65],
      }
    );

    visibilityObserver.observe(el);
    return () => visibilityObserver.disconnect();
  }, [pageNumber, onPageVisible]);

  // Render PDF Canvas (with AnnotationMode.DISABLE so Awraq renders all live annotations cleanly)
  useEffect(() => {
    if (!isNearViewport) return;

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let textLayerInstance: TextLayer | null = null;

    const renderPage = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const viewport = page.getViewport({ scale: zoom });
        const unscaledViewport = page.getViewport({ scale: 1 });
        const cssWidth = Math.floor(viewport.width);
        const cssHeight = Math.floor(viewport.height);
        setDimensions({ width: cssWidth, height: cssHeight });

        const canvas = canvasRef.current;
        const textLayerDiv = textLayerRef.current;
        if (!canvas || !textLayerDiv) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;

        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return;

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          annotationMode: pdfjsLib.AnnotationMode.DISABLE,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });

        await renderTask.promise;
        if (cancelled) return;

        const textContent = await page.getTextContent();
        if (cancelled) return;

        const builtIndex = buildSpatialIndexFromPdfTextContent(
          textContent,
          unscaledViewport
        );
        spatialIndexRef.current = builtIndex;

        if (builtIndex.lines.length > 0) {
          const pageCleanText = builtIndex.lines
            .map((l) =>
              normalizeExtractedPdfText(l.cells.map((c) => c.char).join(""))
            )
            .filter(Boolean)
            .join("\n");
          setSinglePageText(pageNumber, pageCleanText);
        }

        textLayerDiv.innerHTML = "";
        textLayerDiv.style.setProperty("--scale-factor", String(zoom));
        textLayerDiv.style.width = `${cssWidth}px`;
        textLayerDiv.style.height = `${cssHeight}px`;

        textLayerInstance = new TextLayer({
          textContentSource: textContent,
          container: textLayerDiv,
          viewport,
        });
        await textLayerInstance.render();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes("RenderingCancelled")) {
          console.debug(`[Awraq PDF] Page ${pageNumber} render note:`, msg);
        }
      }
    };

    renderPage();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
      if (textLayerInstance) {
        try {
          textLayerInstance.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [pdfDoc, pageNumber, zoom, isNearViewport, setSinglePageText]);

  const ensureSpatialIndex = (): PageSpatialIndex | null => {
    if (spatialIndexRef.current && spatialIndexRef.current.stream.length > 0) {
      return spatialIndexRef.current;
    }
    if (pageContainerRef.current && textLayerRef.current) {
      const rect = pageContainerRef.current.getBoundingClientRect();
      spatialIndexRef.current = buildPageSpatialIndex(
        textLayerRef.current,
        rect
      );
    }
    return spatialIndexRef.current;
  };

  const getNormalizedPoint = (
    clientX: number,
    clientY: number
  ): NormalizedPoint | null => {
    const targetEl = canvasRef.current || pageContainerRef.current;
    if (!targetEl) return null;
    const rect = targetEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Number(clamp01((clientX - rect.left) / rect.width).toFixed(5)),
      y: Number(clamp01((clientY - rect.top) / rect.height).toFixed(5)),
    };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    window.getSelection()?.removeAllRanges();

    if (activeTool === "ink") {
      const pt = getNormalizedPoint(e.clientX, e.clientY);
      if (pt) {
        inkPointsRef.current = [pt];
        setLiveInkPoints([pt]);
      }
      return;
    }

    setLiveDragRects([]);
    dragStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool === "ink") {
      if (!inkPointsRef.current) return;
      if ((e.buttons & 1) === 0) {
        const finalized = inkPointsRef.current;
        inkPointsRef.current = null;
        setLiveInkPoints([]);
        if (finalized.length >= 2) {
          onCreateInkStroke(pageNumber, finalized);
        }
        return;
      }
      const pt = getNormalizedPoint(e.clientX, e.clientY);
      if (!pt) return;
      const last = inkPointsRef.current[inkPointsRef.current.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.002) {
        inkPointsRef.current.push(pt);
        setLiveInkPoints([...inkPointsRef.current]);
      }
      return;
    }

    const startPt = dragStartRef.current;
    if (!startPt) return;

    if ((e.buttons & 1) === 0) {
      dragStartRef.current = null;
      setLiveDragRects([]);
      return;
    }

    if (activeTool === "note" || activeTool === "freetext") {
      return;
    }

    const dist = Math.hypot(e.clientX - startPt.x, e.clientY - startPt.y);
    if (dist < 4) return;

    const targetEl = canvasRef.current || pageContainerRef.current;
    const spatialIndex = ensureSpatialIndex();
    if (!targetEl || !spatialIndex) return;

    const targetRect = targetEl.getBoundingClientRect();
    const preview = computeGeometricSelectionFromPoints(
      spatialIndex,
      targetRect,
      startPt.x,
      startPt.y,
      e.clientX,
      e.clientY
    );

    setLiveDragRects(preview ? preview.rects : []);
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool === "ink") {
      const finalized = inkPointsRef.current;
      inkPointsRef.current = null;
      setLiveInkPoints([]);
      if (finalized && finalized.length >= 2) {
        onCreateInkStroke(pageNumber, finalized);
      }
      return;
    }

    const startPt = dragStartRef.current;
    dragStartRef.current = null;
    if (!startPt) return;

    const dist = Math.hypot(e.clientX - startPt.x, e.clientY - startPt.y);

    // Sticky Note or FreeText single-click placement
    if (activeTool === "note" || activeTool === "freetext") {
      if (dist > 14) return;
      const pt = getNormalizedPoint(e.clientX, e.clientY);
      if (!pt) return;

      if (activeTool === "note") {
        onTextSelected({
          pageNumber,
          type: "note",
          textContent: "Sticky Note",
          prefixContext: "",
          suffixContext: "",
          rects: [
            {
              x: clamp01(pt.x),
              y: clamp01(pt.y),
              width: 0.04,
              height: 0.035,
            },
          ],
          anchorX: e.clientX,
          anchorY: e.clientY,
        });
      } else {
        onTextSelected({
          pageNumber,
          type: "freetext",
          textContent: "",
          prefixContext: "",
          suffixContext: "",
          rects: [
            {
              x: Math.min(0.7, Math.max(0.02, pt.x)),
              y: Math.min(0.92, Math.max(0.02, pt.y)),
              width: 0.28,
              height: 0.06,
            },
          ],
          anchorX: e.clientX,
          anchorY: e.clientY,
        });
      }
      return;
    }

    if (dist < 4) {
      setLiveDragRects([]);
      return;
    }

    const targetEl = canvasRef.current || pageContainerRef.current;
    const textLayerEl = textLayerRef.current;
    const spatialIndex = ensureSpatialIndex();
    if (!targetEl || !textLayerEl || !spatialIndex) {
      setLiveDragRects([]);
      return;
    }

    const targetRect = targetEl.getBoundingClientRect();
    const result = computeGeometricSelectionFromPoints(
      spatialIndex,
      targetRect,
      startPt.x,
      startPt.y,
      e.clientX,
      e.clientY
    );

    setLiveDragRects([]);
    if (!result || result.text.length < 2) return;

    const { prefixContext, suffixContext } =
      extractSurroundingContextFromSpatialIndex(
        spatialIndex,
        textLayerEl,
        result.text
      );

    if (
      activeTool === "highlight" ||
      activeTool === "underline" ||
      activeTool === "strikeout"
    ) {
      onQuickCreateMarkup({
        pageNumber,
        type: activeTool,
        textContent: result.text,
        prefixContext,
        suffixContext,
        rects: result.rects,
        anchorX: result.anchorX,
        anchorY: result.anchorY,
      });
    } else {
      onTextSelected({
        pageNumber,
        type: "highlight",
        textContent: result.text,
        prefixContext,
        suffixContext,
        rects: result.rects,
        anchorX: result.anchorX,
        anchorY: result.anchorY,
      });
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      activeTool === "ink" ||
      activeTool === "note" ||
      activeTool === "freetext"
    ) {
      return;
    }

    const targetEl = canvasRef.current || pageContainerRef.current;
    const textLayerEl = textLayerRef.current;
    const spatialIndex = ensureSpatialIndex();
    if (!targetEl || !textLayerEl || !spatialIndex) return;

    const targetRect = targetEl.getBoundingClientRect();
    const result = computeWordSelectionAtPoint(
      spatialIndex,
      targetRect,
      e.clientX,
      e.clientY
    );
    if (!result || result.text.length < 1) return;

    const { prefixContext, suffixContext } =
      extractSurroundingContextFromSpatialIndex(
        spatialIndex,
        textLayerEl,
        result.text
      );

    if (
      activeTool === "highlight" ||
      activeTool === "underline" ||
      activeTool === "strikeout"
    ) {
      onQuickCreateMarkup({
        pageNumber,
        type: activeTool,
        textContent: result.text,
        prefixContext,
        suffixContext,
        rects: result.rects,
        anchorX: result.anchorX,
        anchorY: result.anchorY,
      });
    } else {
      onTextSelected({
        pageNumber,
        type: "highlight",
        textContent: result.text,
        prefixContext,
        suffixContext,
        rects: result.rects,
        anchorX: result.anchorX,
        anchorY: result.anchorY,
      });
    }
  };

  const activeSelectionRects =
    liveDragRects.length > 0 ? liveDragRects : pendingSelectionRects;

  // Finalize freehand ink stroke or cancel drag selection if mouse is released outside this page
  useEffect(() => {
    const handleWindowMouseUp = (e: MouseEvent) => {
      if (inkPointsRef.current) {
        const finalized = inkPointsRef.current;
        inkPointsRef.current = null;
        setLiveInkPoints([]);
        if (finalized.length >= 2) {
          onCreateInkStroke(pageNumber, finalized);
        }
        return;
      }

      if (dragStartRef.current) {
        const target = e.target as Node | null;
        if (
          pageContainerRef.current &&
          (!target || !pageContainerRef.current.contains(target))
        ) {
          dragStartRef.current = null;
          setLiveDragRects([]);
        }
      }
    };

    window.addEventListener("mouseup", handleWindowMouseUp);
    return () => window.removeEventListener("mouseup", handleWindowMouseUp);
  }, [pageNumber, onCreateInkStroke]);

  const cursorClass =
    activeTool === "ink" || activeTool === "note"
      ? "cursor-crosshair"
      : "cursor-text";

  return (
    <div
      ref={pageContainerRef}
      data-page-number={pageNumber}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onDoubleClick={handleDoubleClick}
      dir="ltr"
      style={{
        width: `${dimensions.width}px`,
        height: `${dimensions.height}px`,
      }}
      className={`group/page relative mx-auto my-6 ${cursorClass} select-none rounded-[6px] bg-[#FCFBF9] shadow-[0_2px_12px_rgba(55,53,47,0.05)] ring-1 ring-[#E7E5DF] transition-all duration-200 dark:bg-[#222222] dark:ring-[#2F2F2F] dark:shadow-[0_8px_30px_rgba(0,0,0,0.45)]`}
    >
      {/* PDF.js Raster Canvas */}
      <canvas
        ref={canvasRef}
        style={
          theme === "dark"
            ? darkPdfTint
              ? {
                  filter:
                    "invert(0.88) hue-rotate(180deg) sepia(0.08) brightness(0.95) contrast(0.96)",
                }
              : undefined
            : {
                filter: "sepia(0.045) brightness(0.99)",
              }
        }
        className="block pointer-events-none rounded-[6px] transition-[filter] duration-200"
      />

      {/* Saved Native PDF Annotations Overlay */}
      <HighlightOverlay
        highlights={highlights}
        activeHighlightId={activeHighlightId}
        zoom={zoom}
        onSelectHighlight={onSelectHighlight}
      />

      {/* Live Drag OR Pending Selection Preview */}
      {activeSelectionRects.length > 0 && (
        <div
          className="pointer-events-none absolute inset-0 z-[25] overflow-hidden"
          aria-hidden="true"
        >
          {activeSelectionRects.map((rect, idx) => (
            <div
              key={`active-sel-${idx}`}
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.width * 100}%`,
                height: `${rect.height * 100}%`,
                backgroundColor:
                  activeTool === "select"
                    ? theme === "dark"
                      ? "rgba(82, 156, 202, 0.28)"
                      : "rgba(35, 131, 226, 0.20)"
                    : activeColor || pendingSelectionColor,
              }}
              className={`absolute rounded-[2px] transition-colors duration-150 ${
                activeTool === "select"
                  ? ""
                  : "opacity-65 mix-blend-multiply dark:mix-blend-normal dark:opacity-45"
              }`}
            />
          ))}
        </div>
      )}

      {/* Live Freehand Ink Stroke Preview */}
      {liveInkPoints.length > 1 && (
        <svg
          viewBox="0 0 1 1"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 z-[26] h-full w-full"
          aria-hidden="true"
        >
          <polyline
            points={liveInkPoints
              .map((p) => `${p.x.toFixed(5)},${p.y.toFixed(5)}`)
              .join(" ")}
            fill="none"
            stroke={activeColor}
            strokeWidth={inkStrokeWidth * zoom}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}

      {/* PDF.js HTML TextLayer */}
      <div
        ref={textLayerRef}
        className="textLayer pointer-events-none select-none absolute inset-0 z-20"
      />

      {/* Academic Page Number Badge */}
      <div className="pointer-events-none absolute bottom-2.5 right-3.5 z-30 rounded border border-[#E7E5DF]/70 bg-[#FCFBF9]/90 px-2 py-0.5 font-mono text-[10px] font-medium text-[#918F8A] backdrop-blur-md transition-opacity group-hover/page:opacity-100 opacity-75 dark:border-[#343434] dark:bg-[#222222]/90 dark:text-[#7A7975]">
        {pageNumber}
      </div>
    </div>
  );
};
