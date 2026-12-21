import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as pdfjsLib from "pdfjs-dist";
import {
  FilePlus2,
  PenTool,
  Sparkles,
  StickyNote,
  Type,
  UploadCloud,
  X,
} from "lucide-react";
import logoBoth from "../../assets/logo-both.png";
import { PDFPageCanvas } from "./PDFPageCanvas";
import {
  HighlightPopover,
  type PendingSelection,
} from "./HighlightPopover";
import { AnnotationQuickPopup } from "./AnnotationQuickPopup";
import {
  batchImportFromFileList,
  batchImportFromPaths,
  batchImportViaDialog,
  extractPdfOutline,
  importSinglePdfBytes,
  loadPaperBinary,
} from "../../services/pdfManager";
import { extractStructuredPageModels } from "../../services/pdfStructureExtractor";
import { generateSampleAcademicPdfBytes } from "../../services/samplePaper";
import { extractPdfAnnotations } from "../../services/pdfAnnotator";
import {
  DEFAULT_HIGHLIGHT_COLORS,
  useAppStore,
} from "../../store/useAppStore";
import { useLibraryStore } from "../../store/useLibraryStore";
import {
  isTauriRuntime,
  type AnnotationType,
  type HighlightColor,
  type NormalizedPoint,
} from "../../services/annotationTypes";

export const PDFViewer: React.FC = () => {
  const { t } = useTranslation();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastHandledReloadNonceRef = useRef<number>(0);

  const zoom = useAppStore((s) => s.zoom);
  const setZoom = useAppStore((s) => s.setZoom);
  const zoomIn = useAppStore((s) => s.zoomIn);
  const zoomOut = useAppStore((s) => s.zoomOut);
  const resetZoom = useAppStore((s) => s.resetZoom);
  const targetScrollPage = useAppStore((s) => s.targetScrollPage);
  const setCurrentPage = useAppStore((s) => s.setCurrentPage);
  const setTotalPages = useAppStore((s) => s.setTotalPages);
  const setOutline = useAppStore((s) => s.setOutline);
  const setPageTexts = useAppStore((s) => s.setPageTexts);
  const setStructuredPages = useAppStore((s) => s.setStructuredPages);
  const activeHighlightId = useAppStore((s) => s.activeHighlightId);
  const setActiveHighlightId = useAppStore((s) => s.setActiveHighlightId);
  const activePopupHighlightId = useAppStore((s) => s.activePopupHighlightId);
  const activePopupAnchor = useAppStore((s) => s.activePopupAnchor);
  const setActivePopup = useAppStore((s) => s.setActivePopup);
  const activeTool = useAppStore((s) => s.activeTool);
  const setActiveTool = useAppStore((s) => s.setActiveTool);
  const activeColor = useAppStore((s) => s.activeColor);
  const setActiveColor = useAppStore((s) => s.setActiveColor);
  const inkStrokeWidth = useAppStore((s) => s.inkStrokeWidth);
  const setInkStrokeWidth = useAppStore((s) => s.setInkStrokeWidth);
  const freeTextFontSize = useAppStore((s) => s.freeTextFontSize);
  const setFreeTextFontSize = useAppStore((s) => s.setFreeTextFontSize);
  const reloadNonce = useAppStore((s) => s.reloadNonce);
  const showStatusBanner = useAppStore((s) => s.showStatusBanner);

  const papers = useLibraryStore((s) => s.papers);
  const activePaperId = useLibraryStore((s) => s.activePaperId);
  const highlights = useLibraryStore((s) => s.highlights);
  const addHighlight = useLibraryStore((s) => s.addHighlight);
  const modifyHighlight = useLibraryStore((s) => s.modifyHighlight);
  const removeHighlight = useLibraryStore((s) => s.removeHighlight);
  const addOrSelectPaper = useLibraryStore((s) => s.addOrSelectPaper);
  const registerImportedPapers = useLibraryStore(
    (s) => s.registerImportedPapers
  );

  const activePaper = useMemo(
    () => papers.find((p) => p.id === activePaperId) ?? null,
    [papers, activePaperId]
  );

  const activePopupHighlight = useMemo(
    () => highlights.find((h) => h.id === activePopupHighlightId) ?? null,
    [highlights, activePopupHighlightId]
  );

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingSelection, setPendingSelection] =
    useState<PendingSelection | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Load PDF document ONLY when activePaperId or explicit reloadNonce changes
  // (never reloads when saving annotations or editing metadata!)
  useEffect(() => {
    let cancelled = false;
    let currentDoc: pdfjsLib.PDFDocumentProxy | null = null;

    const forceDiskReload = reloadNonce !== lastHandledReloadNonceRef.current;
    lastHandledReloadNonceRef.current = reloadNonce;

    const loadDoc = async () => {
      setPendingSelection(null);
      setActivePopup(null);
      setLoadError(null);

      if (!activePaperId) {
        setPdfDoc(null);
        setTotalPages(0);
        setOutline([]);
        setPageTexts({});
        setStructuredPages({});
        return;
      }

      const paperSnapshot = useLibraryStore
        .getState()
        .papers.find((p) => p.id === activePaperId);
      if (!paperSnapshot) {
        setPdfDoc(null);
        return;
      }

      setLoadingPdf(true);
      try {
        const bytes = await loadPaperBinary(paperSnapshot, forceDiskReload);
        if (cancelled) return;

        // Pass a copy to PDF.js because its worker transfers/detaches the ArrayBuffer
        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(bytes),
          useSystemFonts: true,
        });
        const doc = await loadingTask.promise;
        if (cancelled) {
          await doc.destroy();
          return;
        }

        currentDoc = doc;
        setPdfDoc(doc);
        setTotalPages(doc.numPages);
        if (!forceDiskReload) {
          setCurrentPage(1);
        }

        const [outlineNodes, structuredModels, pdfAnnots] = await Promise.all([
          extractPdfOutline(doc),
          extractStructuredPageModels(doc),
          extractPdfAnnotations(bytes, doc, paperSnapshot.id),
        ]);

        if (!cancelled) {
          const derivedPageTexts: Record<number, string> = {};
          for (const [pNumStr, model] of Object.entries(structuredModels)) {
            const pNum = Number(pNumStr);
            derivedPageTexts[pNum] = model.blocks
              .map((b) => {
                if (b.type === "title") return `# ${b.content}`;
                if (b.type === "heading") return `## ${b.content}`;
                if (b.type === "subheading") return `### ${b.content}`;
                return b.content;
              })
              .join("\n\n");
          }
          setOutline(outlineNodes);
          setPageTexts(derivedPageTexts);
          setStructuredPages(structuredModels);
          useLibraryStore
            .getState()
            .setLoadedHighlights(paperSnapshot.id, pdfAnnots);
        }
      } catch (err) {
        if (!cancelled) {
          setPdfDoc(null);
          setTotalPages(0);
          setOutline([]);
          setStructuredPages({});
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) {
          setLoadingPdf(false);
        }
      }
    };

    loadDoc();

    return () => {
      cancelled = true;
      if (currentDoc) {
        currentDoc.destroy().catch(() => {});
      }
    };
  }, [
    activePaperId,
    reloadNonce,
    setActivePopup,
    setCurrentPage,
    setOutline,
    setPageTexts,
    setStructuredPages,
    setTotalPages,
  ]);

  // Ctrl + Mouse Wheel Zoom
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const currentZoom = useAppStore.getState().zoom;
        const delta = e.deltaY < 0 ? 0.12 : -0.12;
        setZoom(currentZoom + delta);
      }
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, [setZoom]);

  // Keyboard Shortcuts: Zoom, Ctrl+S Save, Ctrl+C Copy, Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && !isInputFocused) {
        if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") {
          e.preventDefault();
          zoomIn();
          return;
        }
        if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") {
          e.preventDefault();
          zoomOut();
          return;
        }
        if (e.key === "0" || e.code === "Numpad0") {
          e.preventDefault();
          resetZoom();
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (useLibraryStore.getState().activePaperId) {
          useLibraryStore
            .getState()
            .saveActivePdfNow(true)
            .then((ok) => {
              if (ok) {
                showStatusBanner(t("inspector.savedToPdfSuccess"));
              }
            })
            .catch((err) => {
              console.error("Save PDF error:", err);
            });
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        if (pendingSelection?.textContent) {
          navigator.clipboard
            .writeText(pendingSelection.textContent)
            .catch(() => {});
        }
      } else if (e.key === "Escape") {
        if (pendingSelection) {
          setPendingSelection(null);
        } else if (activePopupHighlightId) {
          setActivePopup(null);
        } else if (activeTool !== "select") {
          setActiveTool("select");
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    pendingSelection,
    activePopupHighlightId,
    activeTool,
    zoomIn,
    zoomOut,
    resetZoom,
    setActivePopup,
    setActiveTool,
    showStatusBanner,
    t,
  ]);

  // Smooth scroll to target page
  useEffect(() => {
    if (!targetScrollPage || !scrollContainerRef.current) return;
    const pageEl = scrollContainerRef.current.querySelector<HTMLElement>(
      `[data-page-number="${targetScrollPage.page}"]`
    );
    if (pageEl) {
      pageEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [targetScrollPage]);

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, typeof highlights>();
    for (const hl of highlights) {
      const list = map.get(hl.page_number) ?? [];
      list.push(hl);
      map.set(hl.page_number, list);
    }
    return map;
  }, [highlights]);

  const handlePageVisible = useCallback(
    (pageNumber: number) => {
      setCurrentPage(pageNumber);
    },
    [setCurrentPage]
  );

  const handleSaveSelectionHighlight = async (payload: {
    type: AnnotationType;
    textContent: string;
    color: HighlightColor;
    note: string;
    tagNames: string[];
  }) => {
    if (!pendingSelection || !activePaper) return;

    const created = await addHighlight({
      paper_id: activePaper.id,
      page_number: pendingSelection.pageNumber,
      type: payload.type,
      text_content: payload.textContent,
      prefix_context: pendingSelection.prefixContext,
      suffix_context: pendingSelection.suffixContext,
      rects: pendingSelection.rects,
      ...(payload.type === "freetext" ? { fontSize: freeTextFontSize } : {}),
      color: payload.color,
      note: payload.note,
      tagNames: payload.tagNames,
    });

    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    setActiveHighlightId(created.id);
  };

  const handleQuickCreateMarkup = useCallback(
    async (selection: PendingSelection) => {
      if (!activePaper) return;
      const created = await addHighlight({
        paper_id: activePaper.id,
        page_number: selection.pageNumber,
        type: selection.type,
        text_content: selection.textContent,
        prefix_context: selection.prefixContext,
        suffix_context: selection.suffixContext,
        rects: selection.rects,
        color: activeColor,
        note: null,
        tagNames: [],
      });

      window.getSelection()?.removeAllRanges();
      setPendingSelection(null);
      setActivePopup(created.id, {
        x: selection.anchorX,
        y: selection.anchorY,
      });
    },
    [activePaper, activeColor, addHighlight, setActivePopup]
  );

  const handleCreateInkStroke = useCallback(
    async (pageNumber: number, points: NormalizedPoint[]) => {
      if (!activePaper || points.length < 2) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of points) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }

      const created = await addHighlight({
        paper_id: activePaper.id,
        page_number: pageNumber,
        type: "ink",
        text_content: "Handwriting / Drawing",
        rects: [
          {
            x: minX,
            y: minY,
            width: Math.max(0.015, maxX - minX),
            height: Math.max(0.015, maxY - minY),
          },
        ],
        inkStrokes: [points],
        strokeWidth: inkStrokeWidth,
        color: activeColor,
        note: null,
        tagNames: [],
      });

      setActiveHighlightId(created.id);
    },
    [activePaper, activeColor, inkStrokeWidth, addHighlight, setActiveHighlightId]
  );

  const handleLoadSamplePaper = async () => {
    const sampleBytes = generateSampleAcademicPdfBytes();
    const { paper } = await importSinglePdfBytes(
      sampleBytes,
      "Awraq_Semantic_XML_Annotation_Architecture.pdf",
      useLibraryStore.getState().papers
    );
    await addOrSelectPaper(paper);
  };

  const handleDialogImport = async () => {
    const result = await batchImportViaDialog(useLibraryStore.getState().papers);
    if (!result) return;
    registerImportedPapers(result.imported, result.deduplicated);
    const first = result.imported[0] ?? result.deduplicated[0];
    if (first) {
      await addOrSelectPaper(first);
    }
    if (result.deduplicated.length > 0) {
      showStatusBanner(
        t("library.deduplicatedNotice", {
          count: result.deduplicated.length,
        })
      );
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);

    if (!e.dataTransfer.files || e.dataTransfer.files.length === 0) return;
    const result = await batchImportFromFileList(
      e.dataTransfer.files,
      useLibraryStore.getState().papers
    );
    registerImportedPapers(result.imported, result.deduplicated);
    const first = result.imported[0] ?? result.deduplicated[0];
    if (first) {
      await addOrSelectPaper(first);
    }
    if (result.deduplicated.length > 0) {
      showStatusBanner(
        t("library.deduplicatedNotice", {
          count: result.deduplicated.length,
        })
      );
    }
  };

  // Native Tauri v2 drag-and-drop (browser HTML5 FileList drop events do not carry paths on desktop)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        const fn = await getCurrentWebview().onDragDropEvent(async (event) => {
          if (cancelled) return;
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            setIsDraggingOver(true);
          } else if (payload.type === "leave") {
            setIsDraggingOver(false);
          } else if (payload.type === "drop") {
            setIsDraggingOver(false);
            if (!payload.paths || payload.paths.length === 0) return;
            const result = await batchImportFromPaths(
              payload.paths,
              useLibraryStore.getState().papers
            );
            registerImportedPapers(result.imported, result.deduplicated);
            const first = result.imported[0] ?? result.deduplicated[0];
            if (first) {
              await addOrSelectPaper(first);
            }
            if (result.deduplicated.length > 0) {
              showStatusBanner(
                t("library.deduplicatedNotice", {
                  count: result.deduplicated.length,
                })
              );
            }
          }
        });
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      } catch (err) {
        console.debug("[Awraq] Native drag-drop listener unavailable:", err);
      }
    })();

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, [registerImportedPapers, addOrSelectPaper, showStatusBanner, t]);

  const pageNumbers = useMemo(() => {
    if (!pdfDoc) return [];
    return Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1);
  }, [pdfDoc]);

  return (
    <main
      ref={scrollContainerRef}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setIsDraggingOver(false);
        }
      }}
      onDrop={handleDrop}
      onMouseDown={() => {
        if (pendingSelection) {
          setPendingSelection(null);
        }
        if (activePopupHighlightId) {
          setActivePopup(null);
        }
      }}
      className="relative flex-1 overflow-y-auto bg-[#F2F1EE] px-4 py-4 transition-colors duration-200 dark:bg-[#191919] select-none"
    >
      {/* Drag-and-Drop Overlay */}
      {isDraggingOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#37352F]/25 backdrop-blur-sm dark:bg-black/50">
          <div className="flex flex-col items-center rounded-xl border-2 border-dashed border-[#5E7D6C] bg-[#FCFBF9] px-10 py-8 text-center shadow-2xl dark:border-[#7DA38E] dark:bg-[#222222]">
            <UploadCloud className="mb-3 h-11 w-11 text-[#5E7D6C] dark:text-[#8DC3A7]" />
            <h3 className="text-base font-semibold text-[#37352F] dark:text-[#E0DFDC]">
              {t("viewer.dropOverlayTitle")}
            </h3>
            <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
              {t("viewer.dropOverlaySubtitle")}
            </p>
          </div>
        </div>
      )}

      {/* Floating Popover for Creating New Selection / Note / FreeText */}
      {pendingSelection && (
        <HighlightPopover
          key={`${pendingSelection.pageNumber}-${pendingSelection.type}-${pendingSelection.anchorX}-${pendingSelection.anchorY}`}
          selection={pendingSelection}
          selectedColor={activeColor}
          onColorChange={(c) => setActiveColor(c)}
          onSave={handleSaveSelectionHighlight}
          onCancel={() => {
            window.getSelection()?.removeAllRanges();
            setPendingSelection(null);
          }}
        />
      )}

      {/* Floating On-Page Inspector Popup for Existing Annotations */}
      {activePopupHighlight && activePopupAnchor && (
        <AnnotationQuickPopup
          highlight={activePopupHighlight}
          anchor={activePopupAnchor}
          onUpdate={modifyHighlight}
          onDelete={removeHighlight}
          onClose={() => setActivePopup(null)}
        />
      )}

      {/* Empty Library / No Selected Paper State */}
      {!activePaper && !loadingPdf && (
        <div className="flex h-full flex-col items-center justify-center px-6 text-center">
          <div className="max-w-md rounded-xl border border-[#E7E5DF] bg-[#FCFBF9] p-8 shadow-sm dark:border-[#2F2F2F] dark:bg-[#222222]">
            <img
              src={logoBoth}
              alt="Awraq أوراق"
              className="mx-auto mb-5 h-20 w-auto object-contain opacity-90 dark:invert dark:opacity-90"
            />
            <h2 className="text-lg font-semibold text-[#37352F] dark:text-[#E0DFDC]">
              {t("viewer.emptyTitle")}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#787774] dark:text-[#9B9A97]">
              {t("viewer.emptySubtitle")}
            </p>

            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
              <button
                type="button"
                onClick={handleDialogImport}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#37352F] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#2A2823] dark:bg-[#D4D4D4] dark:text-[#191919] dark:hover:bg-white"
              >
                <FilePlus2 className="h-4 w-4" />
                <span>{t("library.importBatch")}</span>
              </button>

              <button
                type="button"
                onClick={handleLoadSamplePaper}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#E4E3DE] bg-[#F7F6F3] px-4 py-2 text-xs font-medium text-[#37352F] transition hover:bg-[#EFECE6] dark:border-[#373737] dark:bg-[#2A2A2A] dark:text-[#D4D4D4] dark:hover:bg-[#333333]"
              >
                <Sparkles className="h-4 w-4 text-[#5E7D6C] dark:text-[#8DC3A7]" />
                <span>{t("library.loadSamplePaper")}</span>
              </button>
            </div>

            <p className="mt-4 text-[11px] text-[#918F8A] dark:text-[#777672]">
              {t("library.dropHint")}
            </p>
          </div>
        </div>
      )}

      {/* Loading Indicator */}
      {loadingPdf && (
        <div className="flex h-full items-center justify-center">
          <div className="rounded-lg border border-[#E7E5DF] bg-[#FCFBF9] px-5 py-3 text-xs font-medium text-[#5A5852] shadow-sm dark:border-[#2F2F2F] dark:bg-[#222222] dark:text-[#B4B3AF]">
            {t("viewer.loadingPdf")}
          </div>
        </div>
      )}

      {/* Error State */}
      {loadError && !loadingPdf && (
        <div className="mx-auto mt-16 max-w-md rounded-xl border border-[#E9CCD2] bg-[#FCFBF9] p-6 text-center dark:border-[#5E2A33] dark:bg-[#222222]">
          <p className="text-xs font-medium text-[#8E3546] dark:text-[#F5BFC8]">
            {loadError}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <button
              type="button"
              onClick={handleDialogImport}
              className="rounded-md bg-[#37352F] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#2A2823] dark:bg-[#D4D4D4] dark:text-[#191919]"
            >
              {t("library.importBatch")}
            </button>
            <button
              type="button"
              onClick={handleLoadSamplePaper}
              className="rounded-md border border-[#E4E3DE] bg-[#F7F6F3] px-3.5 py-1.5 text-xs font-medium text-[#37352F] hover:bg-[#EFECE6] dark:border-[#373737] dark:bg-[#2A2A2A] dark:text-[#D4D4D4]"
            >
              {t("library.loadSamplePaper")}
            </button>
          </div>
        </div>
      )}

      {/* Active Placement/Drawing Pill — ONLY visible when Sticky Note / FreeText / Draw mode is chosen from '+' */}
      {activePaper &&
        (activeTool === "note" ||
          activeTool === "freetext" ||
          activeTool === "ink") && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#E4E3DE] bg-white/95 px-3.5 py-1.5 text-xs text-[#37352F] shadow-lg backdrop-blur-md dark:border-[#3A3A3A] dark:bg-[#262626]/95 dark:text-[#D4D4D4]"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              {activeTool === "note" ? (
                <StickyNote className="h-3.5 w-3.5 text-[#5E7D6C] dark:text-[#8DC3A7]" />
              ) : activeTool === "freetext" ? (
                <Type className="h-3.5 w-3.5 text-[#5E7D6C] dark:text-[#8DC3A7]" />
              ) : (
                <PenTool className="h-3.5 w-3.5 text-[#5E7D6C] dark:text-[#8DC3A7]" />
              )}
              <span>{t(`toolbar.${activeTool}`, activeTool)}</span>
            </span>

            <div className="h-3.5 w-px bg-[#EAE9E4] dark:bg-[#3A3A3A]" />

            <div className="flex items-center gap-1.5">
              {DEFAULT_HIGHLIGHT_COLORS.slice(0, 5).map((sw) => {
                const selected =
                  activeColor.toLowerCase() === sw.hex.toLowerCase();
                return (
                  <button
                    key={sw.hex}
                    type="button"
                    title={sw.label}
                    onClick={() => setActiveColor(sw.hex)}
                    style={{ backgroundColor: sw.hex }}
                    className={`h-3.5 w-3.5 rounded-full border border-[#37352F]/15 transition-transform hover:scale-125 dark:border-white/20 ${
                      selected
                        ? "ring-2 ring-[#37352F] ring-offset-1 ring-offset-white dark:ring-[#D4D4D4] dark:ring-offset-[#262626]"
                        : ""
                    }`}
                  />
                );
              })}
            </div>

            {activeTool === "ink" && (
              <>
                <div className="h-3.5 w-px bg-[#EAE9E4] dark:bg-[#3A3A3A]" />
                <div className="flex items-center gap-1">
                  {[1.5, 2.5, 4].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setInkStrokeWidth(w)}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        inkStrokeWidth === w
                          ? "bg-[#37352F] text-white dark:bg-[#D4D4D4] dark:text-[#191919]"
                          : "text-[#787774] hover:bg-[#EFECE6] dark:text-[#9B9A97] dark:hover:bg-[#333333]"
                      }`}
                    >
                      {w}px
                    </button>
                  ))}
                </div>
              </>
            )}

            {activeTool === "freetext" && (
              <>
                <div className="h-3.5 w-px bg-[#EAE9E4] dark:bg-[#3A3A3A]" />
                <div className="flex items-center gap-1">
                  {[11, 13, 16].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setFreeTextFontSize(sz)}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        freeTextFontSize === sz
                          ? "bg-[#37352F] text-white dark:bg-[#D4D4D4] dark:text-[#191919]"
                          : "text-[#787774] hover:bg-[#EFECE6] dark:text-[#9B9A97] dark:hover:bg-[#333333]"
                      }`}
                    >
                      {sz}pt
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="h-3.5 w-px bg-[#EAE9E4] dark:bg-[#3A3A3A]" />

            <button
              type="button"
              onClick={() => setActiveTool("select")}
              className="inline-flex items-center gap-1 rounded-full bg-[#EFECE6] px-2.5 py-0.5 text-[11px] font-medium text-[#37352F] transition hover:bg-[#E4E1DA] dark:bg-[#333333] dark:text-[#D4D4D4] dark:hover:bg-[#3F3F3F]"
            >
              <X className="h-3 w-3" />
              <span>{t("popover.done", "Done")}</span>
            </button>
          </div>
        )}

      {/* Continuous Scroll PDF Pages */}
      {pdfDoc && !loadingPdf && (
        <div className="pb-16">
          {pageNumbers.map((pageNum) => (
            <PDFPageCanvas
              key={`${activePaper?.id}-page-${pageNum}`}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              zoom={zoom}
              highlights={highlightsByPage.get(pageNum) ?? []}
              activeHighlightId={activeHighlightId}
              pendingSelectionRects={
                pendingSelection?.pageNumber === pageNum
                  ? pendingSelection.rects
                  : undefined
              }
              pendingSelectionColor={activeColor}
              onSelectHighlight={(hlId, anchor) => {
                setActiveHighlightId(hlId);
                if (anchor) {
                  setActivePopup(hlId, anchor);
                }
              }}
              onTextSelected={(sel) => {
                setActivePopup(null);
                setPendingSelection(sel);
              }}
              onQuickCreateMarkup={handleQuickCreateMarkup}
              onCreateInkStroke={handleCreateInkStroke}
              onPageVisible={handlePageVisible}
            />
          ))}
        </div>
      )}
    </main>
  );
};
