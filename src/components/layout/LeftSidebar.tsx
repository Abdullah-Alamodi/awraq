import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { useLibraryStore } from "../../store/useLibraryStore";
import {
  batchImportViaDialog,
  importSinglePdfBytes,
  type PDFOutlineNode,
} from "../../services/pdfManager";
import { detectTextDirection } from "../../services/arabicTextUtils";
import { generateSampleAcademicPdfBytes } from "../../services/samplePaper";

export const LeftSidebar: React.FC = () => {
  const { t } = useTranslation();

  const outline = useAppStore((s) => s.outline);
  const currentPage = useAppStore((s) => s.currentPage);
  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const globalSearchQuery = useAppStore((s) => s.globalSearchQuery);
  const showStatusBanner = useAppStore((s) => s.showStatusBanner);

  const papers = useLibraryStore((s) => s.papers);
  const activePaperId = useLibraryStore((s) => s.activePaperId);
  const selectPaper = useLibraryStore((s) => s.selectPaper);
  const removePaper = useLibraryStore((s) => s.removePaper);
  const librarySearchQuery = useLibraryStore((s) => s.librarySearchQuery);
  const setLibrarySearchQuery = useLibraryStore((s) => s.setLibrarySearchQuery);
  const addOrSelectPaper = useLibraryStore((s) => s.addOrSelectPaper);
  const registerImportedPapers = useLibraryStore(
    (s) => s.registerImportedPapers
  );

  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const [filterVisible, setFilterVisible] = useState(false);

  const combinedQuery = (librarySearchQuery || globalSearchQuery)
    .trim()
    .toLowerCase();

  const filteredPapers = useMemo(() => {
    return papers.filter((paper) => {
      if (!combinedQuery) return true;
      const inTitle = paper.title.toLowerCase().includes(combinedQuery);
      const inAuthors = (paper.authors ?? "")
        .toLowerCase()
        .includes(combinedQuery);
      return inTitle || inAuthors;
    });
  }, [papers, combinedQuery]);

  const handleBatchImport = async () => {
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

  const handleLoadSample = async () => {
    const bytes = generateSampleAcademicPdfBytes();
    const { paper } = await importSinglePdfBytes(
      bytes,
      "Awraq_Semantic_XML_Annotation_Architecture.pdf",
      useLibraryStore.getState().papers
    );
    await addOrSelectPaper(paper);
  };

  const toggleOutlineNode = (key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsedNodes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderOutlineTree = (nodes: PDFOutlineNode[], depth = 0) => {
    return nodes.map((node, index) => {
      const nodeKey = `${node.title}-${depth}-${index}`;
      const nodeDir = detectTextDirection(node.title);
      const hasChildren = node.items && node.items.length > 0;
      const isCollapsed = Boolean(collapsedNodes[nodeKey]);
      const isActivePage =
        node.pageNumber !== null && node.pageNumber === currentPage;

      return (
        <div key={nodeKey}>
          <div
            role="button"
            tabIndex={0}
            dir={nodeDir}
            onClick={() => {
              if (node.pageNumber) {
                jumpToPage(node.pageNumber);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && node.pageNumber) {
                jumpToPage(node.pageNumber);
              }
            }}
            style={{ paddingInlineStart: `${depth * 14 + 6}px` }}
            className={`group flex w-full cursor-pointer items-center justify-between rounded-md py-1 pe-2 text-start text-[12px] transition ${
              isActivePage
                ? "bg-[#ECEAE4] font-semibold text-[#37352F] dark:bg-[#2C2C2C] dark:text-[#E0DFDC]"
                : "text-[#6B6A65] hover:bg-[#EFECE6] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#282828] dark:hover:text-[#E0DFDC]"
            }`}
          >
            <span className="flex min-w-0 items-center gap-1">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={(e) => toggleOutlineNode(nodeKey, e)}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[#A3A19C] hover:bg-[#E2DFD7] dark:text-[#676662] dark:hover:bg-[#383838]"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3 rtl:rotate-180" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              ) : (
                <span className="inline-block w-4 shrink-0 text-center text-[9px] text-[#C7C5BF] dark:text-[#555555]">
                  •
                </span>
              )}
              <span className="truncate">{node.title}</span>
            </span>

            {node.pageNumber && (
              <span className="ms-2 shrink-0 font-mono text-[10.5px] tabular-nums text-[#A3A19C] dark:text-[#676662]">
                {node.pageNumber}
              </span>
            )}
          </div>
          {hasChildren &&
            !isCollapsed &&
            renderOutlineTree(node.items, depth + 1)}
        </div>
      );
    });
  };

  return (
    <aside className="flex h-full w-60 shrink-0 select-none flex-col border-e border-[#EAE9E4] bg-[#F7F6F3] text-[#37352F] transition-colors duration-200 dark:border-[#2E2E2E] dark:bg-[#202020] dark:text-[#D4D4D4]">
      <div className="flex-1 overflow-y-auto px-2.5 py-4 space-y-6">
        {/* Section 1: Papers */}
        <div>
          <div className="mb-1.5 flex items-center justify-between px-2">
            <span className="text-[11px] font-semibold text-[#918F8A] dark:text-[#7A7975]">
              {t("library.tabPapers")}
            </span>
            <div className="flex items-center gap-1">
              {papers.length > 2 && (
                <button
                  type="button"
                  onClick={() => setFilterVisible((p) => !p)}
                  title={t("library.filterPapers")}
                  className="rounded p-1 text-[#918F8A] transition hover:bg-[#ECEAE4] hover:text-[#37352F] dark:text-[#7A7975] dark:hover:bg-[#2C2C2C] dark:hover:text-[#D4D4D4]"
                >
                  <Search className="h-3 w-3" />
                </button>
              )}
              <button
                type="button"
                onClick={handleBatchImport}
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium text-[#787774] transition hover:bg-[#ECEAE4] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#2C2C2C] dark:hover:text-[#E0DFDC]"
              >
                <Plus className="h-3 w-3" />
                <span>{t("library.openShort", "Open")}</span>
              </button>
            </div>
          </div>

          {(filterVisible || librarySearchQuery.trim().length > 0) && (
            <div className="mb-2 px-1">
              <input
                type="text"
                dir="auto"
                value={librarySearchQuery}
                onChange={(e) => setLibrarySearchQuery(e.target.value)}
                placeholder={t("library.filterPapers")}
                className="w-full rounded-md border border-[#E4E3DE] bg-white px-2.5 py-1 text-[11.5px] text-[#37352F] placeholder:text-[#A3A19C] focus:border-[#C7C5BF] focus:outline-none dark:border-[#343434] dark:bg-[#262626] dark:text-[#D4D4D4] dark:placeholder:text-[#6B6B6B]"
              />
            </div>
          )}

          {filteredPapers.length === 0 ? (
            <div className="px-2 py-4 text-center">
              <p className="text-[11.5px] text-[#918F8A] dark:text-[#7A7975]">
                {t("library.noPapersTitle")}
              </p>
              <button
                type="button"
                onClick={handleLoadSample}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-[#E4E3DE] bg-white px-2.5 py-1 text-[11px] font-medium text-[#37352F] transition hover:bg-[#EFECE6] dark:border-[#343434] dark:bg-[#2A2A2A] dark:text-[#D4D4D4] dark:hover:bg-[#333333]"
              >
                <Sparkles className="h-3 w-3 text-[#5E7D6C] dark:text-[#8DC3A7]" />
                <span>{t("library.loadSamplePaper")}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-0.5">
              {filteredPapers.map((paper) => {
                const isSelected = paper.id === activePaperId;
                const paperDir = detectTextDirection(paper.title);
                return (
                  <div
                    key={paper.id}
                    onClick={() => selectPaper(paper.id)}
                    className={`group flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 transition ${
                      isSelected
                        ? "bg-[#ECEAE4] text-[#37352F] dark:bg-[#2C2C2C] dark:text-[#E0DFDC]"
                        : "text-[#5A5852] hover:bg-[#EFECE6] dark:text-[#9B9A97] dark:hover:bg-[#282828]"
                    }`}
                  >
                    <FileText
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                        isSelected
                          ? "text-[#37352F] dark:text-[#D4D4D4]"
                          : "text-[#918F8A] dark:text-[#7A7975]"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <h4
                        dir={paperDir}
                        className={`line-clamp-2 text-[12.5px] leading-snug ${
                          isSelected ? "font-semibold" : "font-medium"
                        } ${paperDir === "rtl" ? "font-arabic" : ""}`}
                      >
                        {paper.title}
                      </h4>
                      <div className="mt-0.5 text-[10.5px] text-[#918F8A] dark:text-[#6B6B68]">
                        {t("library.pagesCount", { count: paper.page_count })}
                      </div>
                    </div>

                    <button
                      type="button"
                      title={t("library.deletePaper")}
                      onClick={(e) => {
                        e.stopPropagation();
                        removePaper(paper.id);
                      }}
                      className="rounded p-1 text-[#918F8A] opacity-0 transition hover:bg-[#FDEBEC] hover:text-[#9E3F4B] group-hover:opacity-100 dark:text-[#7A7975] dark:hover:bg-[#42252A] dark:hover:text-[#E69FA8]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Section 2: Table of Contents */}
        <div>
          <div className="mb-1.5 px-2 text-[11px] font-semibold text-[#918F8A] dark:text-[#7A7975]">
            {t("library.tabOutline")}
          </div>

          {outline.length === 0 ? (
            <div className="px-2 py-2 text-[11.5px] text-[#A3A19C] dark:text-[#6B6B68]">
              {t("library.noOutline")}
            </div>
          ) : (
            <div className="space-y-0.5">{renderOutlineTree(outline)}</div>
          )}
        </div>
      </div>
    </aside>
  );
};
