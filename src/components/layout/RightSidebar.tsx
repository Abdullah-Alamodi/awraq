import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Highlighter,
  PenTool,
  Plus,
  StickyNote,
  Strikethrough,
  Tags,
  Trash2,
  Type,
  Underline,
} from "lucide-react";
import {
  DEFAULT_HIGHLIGHT_COLORS,
  useAppStore,
  type ColorSwatchOption,
} from "../../store/useAppStore";
import { useLibraryStore } from "../../store/useLibraryStore";
import {
  copyAnnotationsToClipboard,
  saveAnnotationsToFile,
  serializePaperContent,
  type ExportFormat,
} from "../../services/exporter";
import { detectTextDirection } from "../../services/arabicTextUtils";
import { TagDropdownSelect } from "../ui/TagDropdownSelect";
import type {
  AnnotationType,
  HighlightColor,
  HighlightRecord,
} from "../../services/annotationTypes";

function getAnnotationTypeIcon(type: AnnotationType) {
  switch (type) {
    case "underline":
      return Underline;
    case "strikeout":
      return Strikethrough;
    case "note":
      return StickyNote;
    case "freetext":
      return Type;
    case "ink":
      return PenTool;
    case "highlight":
    default:
      return Highlighter;
  }
}

export const RightSidebar: React.FC = () => {
  const { t } = useTranslation();

  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const activeHighlightId = useAppStore((s) => s.activeHighlightId);
  const setActiveHighlightId = useAppStore((s) => s.setActiveHighlightId);
  const globalSearchQuery = useAppStore((s) => s.globalSearchQuery);
  const pageTexts = useAppStore((s) => s.pageTexts);
  const structuredPages = useAppStore((s) => s.structuredPages);
  const customColors = useAppStore((s) => s.customColors);
  const addCustomColor = useAppStore((s) => s.addCustomColor);
  const setTagManagerOpen = useAppStore((s) => s.setTagManagerOpen);

  const allSwatches = useMemo<ColorSwatchOption[]>(() => {
    const seen = new Set<string>();
    const list: ColorSwatchOption[] = [];
    for (const c of [...DEFAULT_HIGHLIGHT_COLORS, ...customColors]) {
      const lower = c.hex.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        list.push(c);
      }
    }
    return list;
  }, [customColors]);

  const papers = useLibraryStore((s) => s.papers);
  const activePaperId = useLibraryStore((s) => s.activePaperId);
  const highlights = useLibraryStore((s) => s.highlights);
  const selectedMainTag = useLibraryStore((s) => s.selectedMainTag);
  const selectedSubTag = useLibraryStore((s) => s.selectedSubTag);
  const setSelectedTagFilter = useLibraryStore((s) => s.setSelectedTagFilter);
  const editPaperMeta = useLibraryStore((s) => s.editPaperMeta);
  const modifyHighlight = useLibraryStore((s) => s.modifyHighlight);
  const removeHighlight = useLibraryStore((s) => s.removeHighlight);
  const saveActivePdfAs = useLibraryStore((s) => s.saveActivePdfAs);

  const activePaper = useMemo(
    () => papers.find((p) => p.id === activePaperId) ?? null,
    [papers, activePaperId]
  );

  const [copiedState, setCopiedState] = useState(false);
  const [savedState, setSavedState] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [showMeta, setShowMeta] = useState(false);
  const [previewFormat, setPreviewFormat] = useState<ExportFormat>("markdown");
  const [copyDropdownOpen, setCopyDropdownOpen] = useState(false);
  const [exportDropdownOpen, setExportDropdownOpen] = useState(false);

  const headerMenusRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!copyDropdownOpen && !exportDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        headerMenusRef.current &&
        !headerMenusRef.current.contains(e.target as Node)
      ) {
        setCopyDropdownOpen(false);
        setExportDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [copyDropdownOpen, exportDropdownOpen]);

  // Build hierarchical Main -> Sub tag facets from the active PDF's annotations
  const tagFacets = useMemo(() => {
    const map = new Map<string, { main: string; subs: string[] }>();
    for (const hl of highlights) {
      for (const tag of hl.tags) {
        const key = tag.main.toLowerCase();
        let entry = map.get(key);
        if (!entry) {
          entry = { main: tag.main, subs: [] };
          map.set(key, entry);
        }
        if (
          tag.sub &&
          !entry.subs.some((s) => s.toLowerCase() === tag.sub!.toLowerCase())
        ) {
          entry.subs.push(tag.sub);
        }
      }
    }
    return Array.from(map.values());
  }, [highlights]);

  const activeFacetSubs = useMemo(() => {
    if (!selectedMainTag) return [];
    const facet = tagFacets.find(
      (f) => f.main.toLowerCase() === selectedMainTag.toLowerCase()
    );
    return facet?.subs ?? [];
  }, [tagFacets, selectedMainTag]);

  const handleExportPdf = async () => {
    if (!activePaper) return;
    setExportDropdownOpen(false);
    const saved = await saveActivePdfAs();
    if (saved) {
      setSavedState(true);
      setTimeout(() => setSavedState(false), 2200);
    }
  };

  // Filter highlights by Global Search AND Main -> Sub hierarchical tag filter
  const visibleHighlights = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase().replace(/^#+/, "");
    return highlights.filter((hl) => {
      if (selectedMainTag) {
        const matchesTag = hl.tags.some((tItem) => {
          if (tItem.main.toLowerCase() !== selectedMainTag.toLowerCase()) {
            return false;
          }
          if (selectedSubTag) {
            return (
              (tItem.sub ?? "").toLowerCase() === selectedSubTag.toLowerCase()
            );
          }
          return true;
        });
        if (!matchesTag) return false;
      }

      if (!q) return true;
      const inQuote = hl.text_content.toLowerCase().includes(q);
      const inNote = (hl.note ?? "").toLowerCase().includes(q);
      const inTags = hl.tags.some((tItem) =>
        tItem.name.toLowerCase().includes(q)
      );
      return inQuote || inNote || inTags;
    });
  }, [highlights, globalSearchQuery, selectedMainTag, selectedSubTag]);

  const currentPreviewContent = useMemo(() => {
    if (!activePaper) return "";
    return serializePaperContent(
      activePaper,
      highlights,
      pageTexts,
      previewFormat,
      structuredPages
    );
  }, [activePaper, highlights, pageTexts, previewFormat, structuredPages]);

  const handleCopy = async (format: "markdown" | "html") => {
    if (!activePaper) return;
    setCopyDropdownOpen(false);
    await copyAnnotationsToClipboard(
      activePaper,
      highlights,
      pageTexts,
      format,
      structuredPages
    );
    setCopiedState(true);
    setTimeout(() => setCopiedState(false), 2200);
  };

  const handleExport = async (format: ExportFormat) => {
    if (!activePaper) return;
    setExportDropdownOpen(false);
    const saved = await saveAnnotationsToFile(
      activePaper,
      highlights,
      pageTexts,
      format,
      structuredPages
    );
    if (saved) {
      setSavedState(true);
      setTimeout(() => setSavedState(false), 2200);
    }
  };

  const handleUpdateHighlightTags = async (
    hl: HighlightRecord,
    nextTagNames: string[]
  ) => {
    await modifyHighlight(hl.id, { tagNames: nextTagNames });
  };

  if (!activePaper) {
    return (
      <aside className="flex h-full w-[300px] shrink-0 select-none flex-col border-s border-[#EAE9E4] bg-[#F7F6F3] p-4 text-[#37352F] transition-colors duration-200 dark:border-[#2E2E2E] dark:bg-[#202020] dark:text-[#D4D4D4]">
        <div className="flex items-center justify-between border-b border-[#EAE9E4] pb-3 text-xs font-semibold text-[#37352F] dark:border-[#2E2E2E] dark:text-[#E0DFDC]">
          <span>{t("inspector.commentsHeader", "Comments")}</span>
          <button
            type="button"
            onClick={() => setTagManagerOpen(true)}
            title={t("tags.manageLabels", "Manage Labels")}
            className="rounded-md p-1 text-[#787774] transition hover:bg-[#EFECE6] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#2C2C2C] dark:hover:text-[#E0DFDC]"
          >
            <Tags className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="mt-10 px-2 text-center text-xs leading-relaxed text-[#918F8A] dark:text-[#7A7975]">
          {t("inspector.noAnnotations")}
        </div>
      </aside>
    );
  }

  const titleDir = detectTextDirection(activePaper.title);

  return (
    <aside className="flex h-full w-[300px] shrink-0 select-none flex-col border-s border-[#EAE9E4] bg-[#F7F6F3] text-[#37352F] transition-colors duration-200 dark:border-[#2E2E2E] dark:bg-[#202020] dark:text-[#D4D4D4]">
      {/* 1. Notion Comments Header + Copy & Export Controls */}
      <div
        ref={headerMenusRef}
        className="relative flex flex-col gap-2 border-b border-[#EAE9E4] px-3.5 py-2.5 dark:border-[#2E2E2E]"
      >
        {/* Row 1: Comments title + Manage Labels & Preview icons */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[#37352F] dark:text-[#E0DFDC]">
            <span className="truncate">
              {t("inspector.commentsHeader", "Comments")}
            </span>
            <span className="shrink-0 font-mono text-[11px] font-medium text-[#918F8A] dark:text-[#7A7975]">
              {visibleHighlights.length}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setTagManagerOpen(true)}
              title={t("tags.manageLabels", "Manage Labels")}
              className="rounded-md p-1 text-[#787774] transition hover:bg-[#EFECE6] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#2C2C2C] dark:hover:text-[#E0DFDC]"
            >
              <Tags className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setShowPreview((p) => !p)}
              title={t("inspector.previewXml")}
              className={`rounded-md p-1 transition ${
                showPreview
                  ? "bg-[#ECEAE4] text-[#37352F] dark:bg-[#333333] dark:text-[#E0DFDC]"
                  : "text-[#787774] hover:bg-[#EFECE6] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#2C2C2C]"
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Row 2: Copy & Export Dropdown Buttons */}
        <div className="flex items-center gap-1.5">
          {/* Copy Dropdown */}
          <div className="relative flex-1">
            <button
              type="button"
              onClick={() => {
                setExportDropdownOpen(false);
                setCopyDropdownOpen((p) => !p);
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-[#EFECE6] px-2.5 py-1 text-[11.5px] font-medium text-[#5A5852] transition hover:bg-[#E5E2DA] dark:bg-[#2B2B2B] dark:text-[#B4B3AF] dark:hover:bg-[#353535]"
            >
              {copiedState ? (
                <>
                  <Check className="h-3 w-3 shrink-0 text-[#448361] dark:text-[#67A885]" />
                  <span>{t("inspector.copiedSuccess")}</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3 shrink-0" />
                  <span>{t("inspector.copyClipboard")}</span>
                </>
              )}
            </button>

            {copyDropdownOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute start-0 top-full z-50 mt-1.5 w-36 rounded-lg border border-[#E4E3DE] bg-white p-1 shadow-lg dark:border-[#3A3A3A] dark:bg-[#262626]"
              >
                <button
                  type="button"
                  onClick={() => handleCopy("markdown")}
                  className="w-full rounded-md px-2.5 py-1.5 text-start text-xs font-medium text-[#37352F] hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#333333]"
                >
                  {t("inspector.formatMarkdown")} (.md)
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy("html")}
                  className="w-full rounded-md px-2.5 py-1.5 text-start text-xs font-medium text-[#37352F] hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#333333]"
                >
                  {t("inspector.formatHtml")} (.html)
                </button>
              </div>
            )}
          </div>

          {/* Export Dropdown */}
          <div className="relative flex-1">
            <button
              type="button"
              onClick={() => {
                setCopyDropdownOpen(false);
                setExportDropdownOpen((p) => !p);
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-[#37352F] px-2.5 py-1 text-[11.5px] font-medium text-white transition hover:bg-[#2A2823] dark:bg-[#D4D4D4] dark:text-[#191919] dark:hover:bg-white"
            >
              {savedState ? (
                <>
                  <Check className="h-3 w-3 shrink-0" />
                  <span>{t("inspector.savedSuccess")}</span>
                </>
              ) : (
                <>
                  <Download className="h-3 w-3 shrink-0 opacity-80" />
                  <span>{t("inspector.exportShort", "Export")}</span>
                  <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
                </>
              )}
            </button>

            {exportDropdownOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute end-0 top-full z-50 mt-1.5 w-44 rounded-lg border border-[#E4E3DE] bg-white p-1 shadow-lg dark:border-[#3A3A3A] dark:bg-[#262626]"
              >
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-start text-xs font-medium text-[#37352F] hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#333333]"
                >
                  <span>{t("inspector.formatPdf")}</span>
                  <span className="font-mono text-[10px] text-[#5E7D6C] dark:text-[#8DC3A7]">
                    .pdf
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport("markdown")}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-start text-xs font-medium text-[#37352F] hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#333333]"
                >
                  <span>{t("inspector.formatMarkdown")}</span>
                  <span className="font-mono text-[10px] text-[#918F8A]">
                    .md
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport("html")}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-start text-xs font-medium text-[#37352F] hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#333333]"
                >
                  <span>{t("inspector.formatHtml")}</span>
                  <span className="font-mono text-[10px] text-[#918F8A]">
                    .html
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport("xml")}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-start text-xs font-medium text-[#37352F] hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#333333]"
                >
                  <span>{t("inspector.formatXml")}</span>
                  <span className="font-mono text-[10px] text-[#918F8A]">
                    .xml
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inline Code Preview Drawer (only when toggled) */}
      {showPreview && (
        <div className="border-b border-[#EAE9E4] bg-[#F2F1EE] p-3 space-y-2 dark:border-[#2E2E2E] dark:bg-[#191919]">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-semibold text-[#787774] dark:text-[#9B9A97]">
              {t("inspector.previewXml")}
            </span>
            <select
              value={previewFormat}
              onChange={(e) => setPreviewFormat(e.target.value as ExportFormat)}
              className="rounded border border-[#E4E3DE] bg-white px-1.5 py-0.5 text-[10.5px] text-[#37352F] focus:outline-none dark:border-[#373737] dark:bg-[#262626] dark:text-[#D4D4D4]"
            >
              <option value="markdown">MD</option>
              <option value="html">HTML</option>
              <option value="xml">XML</option>
            </select>
          </div>
          <pre
            dir="ltr"
            className="max-h-40 overflow-auto rounded-md border border-[#E4E3DE] bg-white p-2 font-mono text-[10px] leading-relaxed text-[#37352F] select-text dark:border-[#343434] dark:bg-[#222222] dark:text-[#D4D4D4]"
          >
            {currentPreviewContent}
          </pre>
        </div>
      )}

      {/* Collapsible Paper Details (Collapsed by default to keep UI minimal) */}
      <div className="border-b border-[#EAE9E4] px-4 py-2 dark:border-[#2E2E2E]">
        <button
          type="button"
          onClick={() => setShowMeta((p) => !p)}
          className="flex w-full items-center justify-between text-[11px] font-medium text-[#787774] transition hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-[#D4D4D4]"
        >
          <span>{t("inspector.metadataSection")}</span>
          {showMeta ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
          )}
        </button>

        {showMeta && (
          <div className="mt-2 space-y-2 pb-1">
            <div>
              <label className="block text-[10px] text-[#918F8A] dark:text-[#7A7975]">
                {t("inspector.paperTitle")}
              </label>
              <input
                type="text"
                dir={titleDir}
                defaultValue={activePaper.title}
                key={`title-${activePaper.id}`}
                onBlur={(e) => {
                  const val = e.target.value.trim();
                  if (val && val !== activePaper.title) {
                    editPaperMeta(activePaper.id, { title: val });
                  }
                }}
                className={`mt-0.5 w-full rounded-md border border-transparent bg-transparent px-1.5 py-1 text-xs font-medium text-[#37352F] transition hover:border-[#E4E3DE] focus:border-[#C7C5BF] focus:bg-white focus:outline-none dark:text-[#D4D4D4] dark:hover:border-[#343434] dark:focus:bg-[#262626] ${
                  titleDir === "rtl" ? "font-arabic" : ""
                }`}
              />
            </div>

            <div>
              <label className="block text-[10px] text-[#918F8A] dark:text-[#7A7975]">
                {t("inspector.paperAuthors")}
              </label>
              <input
                type="text"
                dir="auto"
                defaultValue={activePaper.authors ?? ""}
                key={`authors-${activePaper.id}`}
                placeholder={t("library.unknownAuthors")}
                onBlur={(e) => {
                  const val = e.target.value.trim();
                  if (val !== (activePaper.authors ?? "")) {
                    editPaperMeta(activePaper.id, { authors: val || null });
                  }
                }}
                className="mt-0.5 w-full rounded-md border border-transparent bg-transparent px-1.5 py-1 text-xs text-[#5A5852] transition hover:border-[#E4E3DE] focus:border-[#C7C5BF] focus:bg-white focus:outline-none dark:text-[#B4B3AF] dark:hover:border-[#343434] dark:focus:bg-[#262626]"
              />
            </div>
          </div>
        )}
      </div>

      {/* Hierarchical Main -> Sub Tag Filter Chips */}
      {tagFacets.length > 0 && (
        <div className="border-b border-[#EAE9E4] px-4 py-2.5 space-y-1.5 dark:border-[#2E2E2E]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedTagFilter(null, null)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                selectedMainTag === null
                  ? "bg-[#37352F] text-[#F7F6F3] dark:bg-[#D4D4D4] dark:text-[#191919]"
                  : "bg-[#ECEAE4] text-[#6B6A65] hover:bg-[#E2DFD7] dark:bg-[#2B2B2B] dark:text-[#9B9A97] dark:hover:bg-[#353535]"
              }`}
            >
              {t("library.allTags")}
            </button>
            {tagFacets.map((facet, idx) => {
              const isMainActive =
                selectedMainTag?.toLowerCase() === facet.main.toLowerCase();
              const isBlue = idx % 2 === 1;
              return (
                <button
                  key={facet.main}
                  type="button"
                  dir="auto"
                  onClick={() =>
                    setSelectedTagFilter(isMainActive ? null : facet.main, null)
                  }
                  className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                    isMainActive
                      ? "bg-[#37352F] text-white dark:bg-[#D4D4D4] dark:text-[#191919]"
                      : isBlue
                      ? "bg-[#D3E5EF] text-[#1D4B66] hover:brightness-95 dark:bg-[#253742] dark:text-[#8AB8D4]"
                      : "bg-[#DBEDDB] text-[#2B593F] hover:brightness-95 dark:bg-[#283B32] dark:text-[#8DC3A7]"
                  }`}
                >
                  {facet.main}
                </button>
              );
            })}
          </div>

          {selectedMainTag && activeFacetSubs.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 ps-2 border-s-2 border-[#C7C5BF] dark:border-[#3F3F3F]">
              <button
                type="button"
                onClick={() => setSelectedTagFilter(selectedMainTag, null)}
                className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                  selectedSubTag === null
                    ? "bg-[#ECEAE4] text-[#37352F] font-semibold dark:bg-[#353535] dark:text-[#E0DFDC]"
                    : "text-[#787774] hover:bg-[#EFECE6] dark:text-[#9B9A97] dark:hover:bg-[#2B2B2B]"
                }`}
              >
                {t("tags.allInCategory", "All")}
              </button>
              {activeFacetSubs.map((subName) => {
                const isSubActive =
                  selectedSubTag?.toLowerCase() === subName.toLowerCase();
                return (
                  <button
                    key={subName}
                    type="button"
                    dir="auto"
                    onClick={() =>
                      setSelectedTagFilter(
                        selectedMainTag,
                        isSubActive ? null : subName
                      )
                    }
                    className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                      isSubActive
                        ? "bg-[#DBEDDB] font-semibold text-[#2B593F] dark:bg-[#283B32] dark:text-[#8DC3A7]"
                        : "bg-[#ECEAE4] text-[#6B6A65] hover:bg-[#E2DFD7] dark:bg-[#2B2B2B] dark:text-[#9B9A97]"
                    }`}
                  >
                    › {subName}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Hairline-Separated Comments & Notes List */}
      <div className="flex-1 overflow-y-auto px-4 divide-y divide-[#EAE9E4] dark:divide-[#2E2E2E]">
        {visibleHighlights.length === 0 ? (
          <div className="py-10 text-center text-xs leading-relaxed text-[#918F8A] dark:text-[#7A7975]">
            {t("inspector.noAnnotations")}
          </div>
        ) : (
          visibleHighlights.map((hl) => {
            const isSelected = hl.id === activeHighlightId;
            const quoteDir = detectTextDirection(hl.text_content);
            const TypeIcon = getAnnotationTypeIcon(hl.type);

            return (
              <div
                key={hl.id}
                onClick={() => setActiveHighlightId(hl.id)}
                className={`group py-3.5 transition-colors ${
                  isSelected
                    ? "bg-[#EFECE6]/60 -mx-4 px-4 dark:bg-[#282828]/80"
                    : ""
                }`}
              >
                {/* Top Meta Row: Color Dot + Page Jump + Hover Actions */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      jumpToPage(hl.page_number);
                    }}
                    title={t("inspector.jumpToPage", { page: hl.page_number })}
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#787774] transition hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-[#E0DFDC]"
                  >
                    <span
                      className="h-2 w-2 rounded-full border border-[#37352F]/15 dark:border-white/20"
                      style={{ backgroundColor: hl.color }}
                    />
                    <span>
                      {t("inspector.pageBadge", { page: hl.page_number })}
                    </span>
                    {hl.type !== "highlight" && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-[#918F8A] dark:text-[#7A7975]">
                        <TypeIcon className="h-2.5 w-2.5" />
                        <span>{t(`toolbar.${hl.type}`, hl.type)}</span>
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-1.5 opacity-0 transition-opacity group-hover:opacity-100">
                    {/* Quick Swatches on Hover */}
                    <div className="flex items-center gap-1">
                      {allSwatches.slice(0, 4).map((swatch) => {
                        const isCurrent =
                          hl.color.toLowerCase() === swatch.hex.toLowerCase();
                        return (
                          <button
                            key={swatch.hex}
                            type="button"
                            title={swatch.label}
                            onClick={(e) => {
                              e.stopPropagation();
                              modifyHighlight(hl.id, {
                                color: swatch.hex as HighlightColor,
                              });
                            }}
                            style={{ backgroundColor: swatch.hex }}
                            className={`h-2.5 w-2.5 rounded-full border border-[#37352F]/15 transition-transform hover:scale-125 dark:border-white/20 ${
                              isCurrent
                                ? "ring-1 ring-[#37352F] ring-offset-1 dark:ring-[#D4D4D4]"
                                : ""
                            }`}
                          />
                        );
                      })}
                      <label
                        title={t(
                          "popover.addCustomColor",
                          "Add custom highlight color"
                        )}
                        onClick={(e) => e.stopPropagation()}
                        className="flex h-2.5 w-2.5 cursor-pointer items-center justify-center rounded-full border border-dashed border-[#A3A19C] text-[#787774]"
                      >
                        <Plus className="h-2 w-2" />
                        <input
                          type="color"
                          defaultValue={hl.color}
                          onChange={(e) => {
                            const addedHex = addCustomColor(e.target.value);
                            modifyHighlight(hl.id, { color: addedHex });
                          }}
                          className="sr-only"
                        />
                      </label>
                    </div>

                    <button
                      type="button"
                      title={t("inspector.deleteAnnotation")}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeHighlight(hl.id);
                      }}
                      className="rounded p-0.5 text-[#918F8A] transition hover:bg-[#FDEBEC] hover:text-[#9E3F4B] dark:text-[#7A7975] dark:hover:bg-[#42252A] dark:hover:text-[#E69FA8]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {/* Quote OR Editable FreeText */}
                {hl.type === "freetext" ? (
                  <div className="mt-2">
                    <textarea
                      rows={2}
                      dir="auto"
                      defaultValue={hl.text_content}
                      key={`ft-${hl.id}-${hl.text_content}`}
                      placeholder={t(
                        "popover.freeTextPlaceholder",
                        "PDF text..."
                      )}
                      onBlur={(e) => {
                        const nextText = e.target.value.trim() || "Text Note";
                        if (nextText !== hl.text_content) {
                          modifyHighlight(hl.id, { text_content: nextText });
                        }
                      }}
                      className="w-full rounded-md border border-transparent bg-[#EFECE6]/70 px-2 py-1 text-xs font-medium text-[#37352F] focus:border-[#C7C5BF] focus:bg-white focus:outline-none dark:bg-[#2A2A2A] dark:text-[#D4D4D4]"
                    />
                  </div>
                ) : (
                  hl.type !== "note" &&
                  hl.type !== "ink" && (
                    <blockquote
                      dir={quoteDir}
                      style={{ borderInlineStartColor: hl.color }}
                      className={`mt-2 border-s-[2.5px] ps-2.5 text-xs text-[#5A5852] select-text dark:text-[#B6B5B0] ${
                        quoteDir === "rtl"
                          ? "font-arabic leading-[1.85] text-right"
                          : "font-sans leading-relaxed text-left"
                      } ${hl.type === "strikeout" ? "line-through" : ""} ${
                        hl.type === "underline" ? "underline" : ""
                      }`}
                    >
                      “{hl.text_content}”
                    </blockquote>
                  )
                )}

                {/* Single Researcher Note Input (Quiet Notion Comment Feel) */}
                <div className="mt-2">
                  <textarea
                    rows={hl.note ? 2 : 1}
                    dir="auto"
                    defaultValue={hl.note ?? ""}
                    key={`note-${hl.id}-${hl.note ?? ""}`}
                    placeholder={t("inspector.addNote")}
                    onBlur={(e) => {
                      const nextNote = e.target.value.trim();
                      if (nextNote !== (hl.note ?? "")) {
                        modifyHighlight(hl.id, { note: nextNote || null });
                      }
                    }}
                    className="w-full resize-none rounded-md border border-transparent bg-transparent px-1.5 py-1 text-xs leading-relaxed text-[#37352F] placeholder:text-[#A3A19C] transition hover:bg-[#EFECE6]/60 focus:border-[#E4E3DE] focus:bg-white focus:outline-none dark:text-[#DEDDD8] dark:placeholder:text-[#676662] dark:hover:bg-[#2A2A2A] dark:focus:border-[#3A3A3A] dark:focus:bg-[#262626]"
                  />
                </div>

                {/* Hierarchical Main -> Sub Tags Dropdown Selector */}
                <div className="mt-1.5" onClick={(e) => e.stopPropagation()}>
                  <TagDropdownSelect
                    compact
                    selectedTags={hl.tags.map((tItem) => tItem.name)}
                    onChange={(nextTagNames) =>
                      handleUpdateHighlightTags(hl, nextTagNames)
                    }
                    placeholder={t("inspector.addTagPlaceholder")}
                  />
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
