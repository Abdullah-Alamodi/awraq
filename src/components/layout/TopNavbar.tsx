import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  FileDown,
  FilePlus2,
  Loader2,
  Minus,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  Plus,
  RefreshCw,
  Save,
  Search,
  Square,
  StickyNote,
  Sun,
  Tags,
  Type,
  X,
} from "lucide-react";
import logoEn from "../../assets/logo-en.png";
import logoAr from "../../assets/logo-ar.png";
import { isTauriRuntime } from "../../services/annotationTypes";
import { batchImportViaDialog } from "../../services/pdfManager";
import { useAppStore } from "../../store/useAppStore";
import { useLibraryStore } from "../../store/useLibraryStore";
import { IconButton } from "../ui/IconButton";

const RTL_OS_LOCALE_RE = /^(ar|he|fa|ur|ps|sd|yi|dv)(-|$)/i;

function detectBrowserOsRtl(): boolean {
  if (typeof navigator === "undefined") return false;
  const locale = navigator.languages?.[0] || navigator.language || "";
  return RTL_OS_LOCALE_RE.test(locale);
}

export const TopNavbar: React.FC = () => {
  const { t } = useTranslation();

  const language = useAppStore((s) => s.language);
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const toggleLeftSidebar = useAppStore((s) => s.toggleLeftSidebar);
  const toggleRightSidebar = useAppStore((s) => s.toggleRightSidebar);
  const toggleLanguage = useAppStore((s) => s.toggleLanguage);
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const darkPdfTint = useAppStore((s) => s.darkPdfTint);
  const toggleDarkPdfTint = useAppStore((s) => s.toggleDarkPdfTint);
  const zoom = useAppStore((s) => s.zoom);
  const zoomIn = useAppStore((s) => s.zoomIn);
  const zoomOut = useAppStore((s) => s.zoomOut);
  const resetZoom = useAppStore((s) => s.resetZoom);
  const currentPage = useAppStore((s) => s.currentPage);
  const totalPages = useAppStore((s) => s.totalPages);
  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const globalSearchQuery = useAppStore((s) => s.globalSearchQuery);
  const setGlobalSearchQuery = useAppStore((s) => s.setGlobalSearchQuery);
  const activeTool = useAppStore((s) => s.activeTool);
  const setActiveTool = useAppStore((s) => s.setActiveTool);
  const autoSaveEnabled = useAppStore((s) => s.autoSaveEnabled);
  const toggleAutoSave = useAppStore((s) => s.toggleAutoSave);
  const triggerPdfReload = useAppStore((s) => s.triggerPdfReload);
  const showStatusBanner = useAppStore((s) => s.showStatusBanner);
  const setTagManagerOpen = useAppStore((s) => s.setTagManagerOpen);

  const papers = useLibraryStore((s) => s.papers);
  const activePaperId = useLibraryStore((s) => s.activePaperId);
  const saveState = useLibraryStore((s) => s.saveState);
  const saveError = useLibraryStore((s) => s.saveError);
  const saveActivePdfNow = useLibraryStore((s) => s.saveActivePdfNow);
  const saveActivePdfAs = useLibraryStore((s) => s.saveActivePdfAs);
  const addOrSelectPaper = useLibraryStore((s) => s.addOrSelectPaper);
  const registerImportedPapers = useLibraryStore(
    (s) => s.registerImportedPapers
  );

  const activePaper = papers.find((p) => p.id === activePaperId) ?? null;

  const [pageInput, setPageInput] = useState(String(currentPage));
  const [isMaximized, setIsMaximized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [osIsRtl, setOsIsRtl] = useState<boolean>(detectBrowserOsRtl);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const plusMenuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const closingRef = useRef(false);

  const isMac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
  const isMacTauri = isMac && isTauriRuntime();

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  // Track OS display-language direction, maximize/fullscreen state, and flush auto-save on close
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    let unlistenResize: (() => void) | undefined;
    let unlistenClose: (() => void) | undefined;
    (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const rtl = await invoke<boolean>("get_os_is_rtl");
        if (!cancelled) setOsIsRtl(Boolean(rtl));
      } catch {
        // Keep browser-locale fallback if command is unavailable
      }
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const appWindow = getCurrentWindow();
        if (cancelled) return;
        setIsMaximized(await appWindow.isMaximized());
        setIsFullscreen(await appWindow.isFullscreen());
        const resizeUnlisten = await appWindow.onResized(async () => {
          try {
            setIsMaximized(await appWindow.isMaximized());
            setIsFullscreen(await appWindow.isFullscreen());
          } catch {
            // ignore
          }
        });
        if (cancelled) {
          resizeUnlisten();
        } else {
          unlistenResize = resizeUnlisten;
        }
        const closeUnlisten = await appWindow.onCloseRequested(async (event) => {
          if (closingRef.current) {
            event.preventDefault();
            return;
          }
          closingRef.current = true;
          const {
            activePaperId: pid,
            saveState: st,
            saveActivePdfNow: saveNow,
          } = useLibraryStore.getState();
          if (pid && st === "dirty" && useAppStore.getState().autoSaveEnabled) {
            try {
              await Promise.race([
                saveNow(false),
                new Promise<void>((resolve) => setTimeout(resolve, 8000)),
              ]);
            } catch {
              // Never block closing the window if auto-save fails
            }
          }
          // Let Tauri's onCloseRequested wrapper call appWindow.destroy() once resolved
        });
        if (cancelled) {
          closeUnlisten();
        } else {
          unlistenClose = closeUnlisten;
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
      unlistenResize?.();
      unlistenClose?.();
    };
  }, []);

  // Close `+` popover on outside click
  useEffect(() => {
    if (!plusMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        plusMenuRef.current &&
        !plusMenuRef.current.contains(e.target as Node)
      ) {
        setPlusMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [plusMenuOpen]);

  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 20);
    }
  }, [searchOpen]);

  const handlePageInputSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseInt(pageInput, 10);
    if (!Number.isNaN(num) && totalPages > 0) {
      jumpToPage(num);
    } else {
      setPageInput(String(currentPage));
    }
  };

  const handleBatchImport = async () => {
    setPlusMenuOpen(false);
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

  const handleManualSave = async () => {
    setPlusMenuOpen(false);
    if (!activePaperId) return;
    const ok = await saveActivePdfNow(true);
    if (ok) {
      showStatusBanner(t("inspector.savedToPdfSuccess"));
    }
  };

  const handleMinimize = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isTauriRuntime()) return;
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().minimize();
    } catch {
      // ignore
    }
  };

  const handleToggleMaximize = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!isTauriRuntime()) return;
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const appWindow = getCurrentWindow();
      await appWindow.toggleMaximize();
      setIsMaximized(await appWindow.isMaximized());
    } catch {
      // ignore
    }
  };

  const handleClose = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isTauriRuntime()) return;
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const appWindow = getCurrentWindow();
      try {
        await appWindow.close();
      } catch {
        await appWindow.destroy();
      }
    } catch {
      // ignore
    }
  };

  const noDragStyle = { WebkitAppRegion: "no-drag" } as React.CSSProperties;
  const showWinControls = isTauriRuntime() && !isMac;

  const windowControls = (
    <div
      dir={osIsRtl ? "rtl" : "ltr"}
      style={noDragStyle}
      className={`flex h-full shrink-0 items-center gap-0.5 px-2 ${
        osIsRtl ? "border-r" : "border-l"
      } border-[#EAE9E4] dark:border-[#2E2E2E]`}
    >
      <button
        type="button"
        onClick={handleMinimize}
        title="Minimize"
        className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] transition hover:bg-[#ECEAE4] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#2C2C2C] dark:hover:text-[#E0DFDC]"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={handleToggleMaximize}
        title={isMaximized ? "Restore" : "Maximize"}
        className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] transition hover:bg-[#ECEAE4] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#2C2C2C] dark:hover:text-[#E0DFDC]"
      >
        {isMaximized ? (
          <Copy className="h-3 w-3" />
        ) : (
          <Square className="h-3 w-3" />
        )}
      </button>
      <button
        type="button"
        onClick={handleClose}
        title="Close"
        className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] transition hover:bg-[#E9CCD2]/60 hover:text-[#8E3546] dark:text-[#9B9A97] dark:hover:bg-[#5E2A33] dark:hover:text-[#F5BFC8]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  return (
    <header
      dir="ltr"
      data-tauri-drag-region
      style={
        {
          WebkitAppRegion: "drag",
          ...(isMacTauri && !isFullscreen ? { paddingLeft: 78 } : {}),
        } as React.CSSProperties
      }
      className="z-40 flex h-11 shrink-0 select-none items-center border-b border-[#EAE9E4] bg-[#F7F6F3] transition-colors duration-200 dark:border-[#2E2E2E] dark:bg-[#202020]"
    >
      {showWinControls && osIsRtl && windowControls}
      <div
        dir={language === "ar" ? "rtl" : "ltr"}
        data-tauri-drag-region
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) void handleToggleMaximize();
        }}
        style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        className="flex h-full min-w-0 flex-1 items-center justify-between gap-2 px-3"
      >
      {/* Left: Library Toggle + Official Brand Logo + Breadcrumb Title */}
      <div
        className="flex min-w-0 items-center gap-1.5"
        style={noDragStyle}
      >
        <IconButton
          active={leftSidebarOpen}
          onClick={toggleLeftSidebar}
          title={t("navbar.toggleLibrary")}
        >
          {leftSidebarOpen ? (
            <PanelLeftClose className="h-4 w-4 rtl:rotate-180" />
          ) : (
            <PanelLeftOpen className="h-4 w-4 rtl:rotate-180" />
          )}
        </IconButton>

        <div className="flex items-center gap-2 px-1">
          <img
            src={language === "ar" ? logoAr : logoEn}
            alt={t("app.name")}
            className="h-5 w-auto object-contain opacity-90 dark:invert dark:opacity-90"
          />
          {activePaper && (
            <div className="hidden min-w-0 items-center gap-1.5 sm:flex">
              <span className="text-xs text-[#C7C5BF] dark:text-[#4B4B4B]">
                /
              </span>
              <span
                dir="auto"
                title={activePaper.title}
                className="max-w-[180px] truncate text-[12.5px] font-medium text-[#5A5852] dark:text-[#9B9A97] lg:max-w-[280px]"
              >
                {activePaper.title}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Center: Quiet Page & Zoom Pills */}
      <div
        className="flex items-center gap-2"
        style={noDragStyle}
      >
        <div className="flex items-center gap-1 rounded-md bg-[#EFEEE9] px-1.5 py-0.5 text-xs text-[#37352F] dark:bg-[#292929] dark:text-[#D4D4D4]">
          <button
            type="button"
            disabled={totalPages === 0 || currentPage <= 1}
            onClick={() => jumpToPage(currentPage - 1)}
            className="rounded p-0.5 text-[#787774] transition hover:bg-[#E4E2DC] hover:text-[#37352F] disabled:opacity-35 dark:text-[#9B9A97] dark:hover:bg-[#343434] dark:hover:text-[#E0DFDC]"
          >
            <ChevronLeft className="h-3.5 w-3.5 rtl:rotate-180" />
          </button>

          <form
            onSubmit={handlePageInputSubmit}
            className="flex items-center gap-1 font-mono text-[11.5px] tabular-nums"
          >
            <input
              type="text"
              value={totalPages > 0 ? pageInput : "0"}
              disabled={totalPages === 0}
              onChange={(e) => setPageInput(e.target.value)}
              className="w-7 rounded bg-transparent text-center font-medium text-[#37352F] focus:bg-white focus:outline-none dark:text-[#D4D4D4] dark:focus:bg-[#1F1F1F]"
            />
            <span className="text-[#918F8A] dark:text-[#777672]">
              / {totalPages}
            </span>
          </form>

          <button
            type="button"
            disabled={totalPages === 0 || currentPage >= totalPages}
            onClick={() => jumpToPage(currentPage + 1)}
            className="rounded p-0.5 text-[#787774] transition hover:bg-[#E4E2DC] hover:text-[#37352F] disabled:opacity-35 dark:text-[#9B9A97] dark:hover:bg-[#343434] dark:hover:text-[#E0DFDC]"
          >
            <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
          </button>
        </div>

        <div className="hidden items-center gap-0.5 rounded-md bg-[#EFEEE9] px-1.5 py-0.5 text-xs text-[#37352F] dark:bg-[#292929] dark:text-[#D4D4D4] md:flex">
          <button
            type="button"
            onClick={zoomOut}
            disabled={zoom <= 0.5}
            title={t("navbar.zoomOut")}
            className="rounded p-0.5 text-[#787774] transition hover:bg-[#E4E2DC] hover:text-[#37352F] disabled:opacity-35 dark:text-[#9B9A97] dark:hover:bg-[#343434] dark:hover:text-[#E0DFDC]"
          >
            <Minus className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={resetZoom}
            title={t("navbar.resetZoom")}
            className="w-11 rounded px-1 py-0.5 text-center font-mono text-[11.5px] font-medium tabular-nums text-[#5A5852] transition hover:bg-[#E4E2DC] dark:text-[#B4B3AF] dark:hover:bg-[#343434]"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={zoomIn}
            disabled={zoom >= 3.0}
            title={t("navbar.zoomIn")}
            className="rounded p-0.5 text-[#787774] transition hover:bg-[#E4E2DC] hover:text-[#37352F] disabled:opacity-35 dark:text-[#9B9A97] dark:hover:bg-[#343434] dark:hover:text-[#E0DFDC]"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Right: Save Status + `+` Quick Menu + Search + Theme + EN/AR + Notes Toggle + Window Controls */}
      <div
        className="flex items-center gap-1"
        style={noDragStyle}
      >
        {/* Quiet Save Status */}
        {activePaperId && (
          <button
            type="button"
            onClick={handleManualSave}
            title={
              saveState === "error" && saveError
                ? saveError
                : t("inspector.saveToPdfTooltip")
            }
            className="hidden items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-medium text-[#787774] transition hover:bg-[#ECEAE4] dark:text-[#9B9A97] dark:hover:bg-[#2C2C2C] sm:inline-flex"
          >
            {saveState === "saving" ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>{t("toolbar.saving", "Saving...")}</span>
              </>
            ) : saveState === "error" ? (
              <>
                <AlertCircle className="h-3 w-3 text-[#B95B5B]" />
                <span className="text-[#B95B5B]">
                  {t("toolbar.fileLocked", "Retry")}
                </span>
              </>
            ) : saveState === "dirty" ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-[#C69C4D]" />
                <span>{t("toolbar.unsaved", "Unsaved")}</span>
              </>
            ) : (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-[#448361] dark:bg-[#67A885]" />
                <span>{t("toolbar.saved", "Saved")}</span>
              </>
            )}
          </button>
        )}

        {/* `+` Quick Annotate & PDF Actions Menu */}
        <div ref={plusMenuRef} className="relative">
          <IconButton
            active={
              plusMenuOpen ||
              activeTool === "note" ||
              activeTool === "freetext" ||
              activeTool === "ink"
            }
            onClick={() => setPlusMenuOpen((prev) => !prev)}
            title={t("navbar.quickActions", "Add Note, Drawing, or PDF Actions")}
          >
            <Plus className="h-4 w-4" />
          </IconButton>

          {plusMenuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute end-0 top-full z-50 mt-1.5 w-56 rounded-xl border border-[#E4E3DE] bg-white p-1.5 text-xs text-[#37352F] shadow-xl dark:border-[#373737] dark:bg-[#262626] dark:text-[#D4D4D4]"
            >
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#918F8A] dark:text-[#777672]">
                {t("navbar.insertTools", "Insert on Page")}
              </div>

              {(
                [
                  {
                    id: "note",
                    icon: StickyNote,
                    label: t("toolbar.note", "Sticky Note"),
                  },
                  {
                    id: "freetext",
                    icon: Type,
                    label: t("toolbar.freetext", "Add Text"),
                  },
                  {
                    id: "ink",
                    icon: PenTool,
                    label: t("toolbar.ink", "Draw"),
                  },
                ] as const
              ).map((tool) => {
                const Icon = tool.icon;
                const isSelected = activeTool === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    disabled={!activePaperId}
                    onClick={() => {
                      setActiveTool(isSelected ? "select" : tool.id);
                      setPlusMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-start transition disabled:opacity-40 ${
                      isSelected
                        ? "bg-[#EFECE6] font-semibold dark:bg-[#353535]"
                        : "hover:bg-[#F3F2EE] dark:hover:bg-[#303030]"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5 text-[#787774] dark:text-[#9B9A97]" />
                      <span>{tool.label}</span>
                    </span>
                    {isSelected && <Check className="h-3.5 w-3.5 text-[#448361] dark:text-[#67A885]" />}
                  </button>
                );
              })}

              <div className="my-1.5 border-t border-[#EAE9E4] dark:border-[#343434]" />

              <button
                type="button"
                onClick={handleBatchImport}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start transition hover:bg-[#F3F2EE] dark:hover:bg-[#303030]"
              >
                <FilePlus2 className="h-3.5 w-3.5 text-[#787774] dark:text-[#9B9A97]" />
                <span>{t("navbar.importPapers")}</span>
              </button>

              <button
                type="button"
                disabled={!activePaperId}
                onClick={handleManualSave}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-start transition hover:bg-[#F3F2EE] disabled:opacity-40 dark:hover:bg-[#303030]"
              >
                <span className="inline-flex items-center gap-2">
                  <Save className="h-3.5 w-3.5 text-[#787774] dark:text-[#9B9A97]" />
                  <span>{t("inspector.saveToPdf", "Save to PDF File")}</span>
                </span>
                <span className="font-mono text-[10px] text-[#918F8A]">
                  {isMac ? "⌘S" : "Ctrl+S"}
                </span>
              </button>

              <button
                type="button"
                disabled={!activePaperId}
                onClick={() => {
                  setPlusMenuOpen(false);
                  void saveActivePdfAs();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start transition hover:bg-[#F3F2EE] disabled:opacity-40 dark:hover:bg-[#303030]"
              >
                <FileDown className="h-3.5 w-3.5 text-[#787774] dark:text-[#9B9A97]" />
                <span>{t("toolbar.saveAs", "Save Annotated Copy As...")}</span>
              </button>

              <button
                type="button"
                disabled={!activePaperId}
                onClick={() => {
                  setPlusMenuOpen(false);
                  triggerPdfReload();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start transition hover:bg-[#F3F2EE] disabled:opacity-40 dark:hover:bg-[#303030]"
              >
                <RefreshCw className="h-3.5 w-3.5 text-[#787774] dark:text-[#9B9A97]" />
                <span>{t("toolbar.reloadPdf", "Reload PDF from disk")}</span>
              </button>

              <div className="my-1.5 border-t border-[#EAE9E4] dark:border-[#343434]" />

              <button
                type="button"
                onClick={() => {
                  setPlusMenuOpen(false);
                  setTagManagerOpen(true);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start transition hover:bg-[#F3F2EE] dark:hover:bg-[#303030]"
              >
                <Tags className="h-3.5 w-3.5 text-[#787774] dark:text-[#9B9A97]" />
                <span>{t("tags.manageLabels", "Manage Labels")}</span>
              </button>

              <button
                type="button"
                onClick={toggleAutoSave}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-start transition hover:bg-[#F3F2EE] dark:hover:bg-[#303030]"
              >
                <span>{t("toolbar.autoSave", "Auto-Save")}</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                    autoSaveEnabled
                      ? "bg-[#DBEDDB] text-[#2B593F] dark:bg-[#283B32] dark:text-[#8DC3A7]"
                      : "bg-[#ECEAE4] text-[#787774] dark:bg-[#333333] dark:text-[#9B9A97]"
                  }`}
                >
                  {autoSaveEnabled ? t("toolbar.on", "ON") : t("toolbar.off", "OFF")}
                </span>
              </button>

              {theme === "dark" && (
                <button
                  type="button"
                  onClick={toggleDarkPdfTint}
                  className="mt-0.5 flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-start transition hover:bg-[#F3F2EE] dark:hover:bg-[#303030]"
                >
                  <span className="inline-flex items-center gap-2">
                    <Eye className="h-3.5 w-3.5 text-[#9B9A97]" />
                    <span>{t("navbar.nightPaperTint", "Eye-Comfort Paper")}</span>
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      darkPdfTint
                        ? "bg-[#283B32] text-[#8DC3A7]"
                        : "bg-[#333333] text-[#9B9A97]"
                    }`}
                  >
                    {darkPdfTint ? t("toolbar.on", "ON") : t("toolbar.off", "OFF")}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Expandable Minimal Search */}
        {searchOpen ? (
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute start-2 h-3.5 w-3.5 text-[#918F8A]" />
            <input
              ref={searchInputRef}
              type="text"
              dir="auto"
              value={globalSearchQuery}
              onChange={(e) => setGlobalSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setGlobalSearchQuery("");
                  setSearchOpen(false);
                }
              }}
              placeholder={t("navbar.globalSearchPlaceholder")}
              className="w-44 rounded-md border border-[#E4E3DE] bg-white py-1 pe-6 ps-7 text-xs text-[#37352F] placeholder:text-[#A3A19C] focus:border-[#C7C5BF] focus:outline-none dark:border-[#373737] dark:bg-[#262626] dark:text-[#D4D4D4] dark:placeholder:text-[#6B6B6B] lg:w-56"
            />
            <button
              type="button"
              onClick={() => {
                setGlobalSearchQuery("");
                setSearchOpen(false);
              }}
              className="absolute end-1.5 text-[#918F8A] hover:text-[#37352F] dark:hover:text-[#E0DFDC]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <IconButton
            onClick={() => setSearchOpen(true)}
            title={t("navbar.globalSearchPlaceholder")}
            className="relative"
          >
            <Search className="h-4 w-4" />
            {globalSearchQuery.trim() && (
              <span className="absolute end-1 top-1 h-1.5 w-1.5 rounded-full bg-[#448361] dark:bg-[#67A885]" />
            )}
          </IconButton>
        )}

        {/* Theme Switch */}
        <IconButton onClick={toggleTheme} title={t("navbar.toggleTheme")}>
          {theme === "dark" ? (
            <Sun className="h-4 w-4" />
          ) : (
            <Moon className="h-4 w-4" />
          )}
        </IconButton>

        {/* EN / AR Language Switch */}
        <button
          type="button"
          onClick={toggleLanguage}
          className="inline-flex h-7 items-center rounded-md px-2 text-[11.5px] font-medium text-[#5A5852] transition hover:bg-[#ECEAE4] hover:text-[#37352F] dark:text-[#B4B3AF] dark:hover:bg-[#2C2C2C] dark:hover:text-[#E0DFDC]"
        >
          {language === "ar" ? "EN · ع" : "EN · ع"}
        </button>

        {/* Inspector Sidebar Toggle */}
        <IconButton
          active={rightSidebarOpen}
          onClick={toggleRightSidebar}
          title={t("navbar.toggleInspector")}
        >
          {rightSidebarOpen ? (
            <PanelRightClose className="h-4 w-4 rtl:rotate-180" />
          ) : (
            <PanelRightOpen className="h-4 w-4 rtl:rotate-180" />
          )}
        </IconButton>

      </div>
      </div>
      {showWinControls && !osIsRtl && windowControls}
    </header>
  );
};
