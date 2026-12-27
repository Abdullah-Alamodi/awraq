import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderTree,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  formatTagPath,
  normalizeTagSegment,
  parseTagPath,
  renameTagPaths,
} from "../../services/annotationTypes";
import { useAppStore } from "../../store/useAppStore";
import { useLibraryStore } from "../../store/useLibraryStore";

interface TagDropdownSelectProps {
  selectedTags: string[];
  onChange: (nextTags: string[]) => void;
  placeholder?: string;
  compact?: boolean;
}

/**
 * Two-Level Hierarchical Tag Picker (`Main Category` -> `Sub-Tag`):
 * - Lets researchers assign high-level categories (e.g. "Research Questions") and
 *   specific sub-tags (e.g. "RQ1", "RQ2") or select a Main category on its own.
 * - Supports quick search, direct `"Main/Sub"` entry, and inline creation,
 *   renaming, deletion, and reset of both pre-added and custom categories/sub-tags
 *   persisted in `useAppStore.tagTaxonomy`.
 */
export const TagDropdownSelect: React.FC<TagDropdownSelectProps> = ({
  selectedTags,
  onChange,
  placeholder,
  compact = false,
}) => {
  const { t } = useTranslation();
  const tagTaxonomy = useAppStore((s) => s.tagTaxonomy);
  const addTagCategory = useAppStore((s) => s.addTagCategory);
  const renameTagCategory = useAppStore((s) => s.renameTagCategory);
  const deleteTagCategory = useAppStore((s) => s.deleteTagCategory);
  const renameSubTag = useAppStore((s) => s.renameSubTag);
  const deleteSubTag = useAppStore((s) => s.deleteSubTag);
  const resetTagTaxonomy = useAppStore((s) => s.resetTagTaxonomy);
  const setTagManagerOpen = useAppStore((s) => s.setTagManagerOpen);
  const renameTagAcrossActiveHighlights = useLibraryStore(
    (s) => s.renameTagAcrossActiveHighlights
  );

  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeMain, setActiveMain] = useState<string>(
    () => tagTaxonomy[0]?.main ?? ""
  );
  const [newMainInput, setNewMainInput] = useState("");
  const [newSubInput, setNewSubInput] = useState("");

  // Inline edit mode state
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingMainKey, setEditingMainKey] = useState<string | null>(null);
  const [editingMainDraft, setEditingMainDraft] = useState("");
  const [editingSubKey, setEditingSubKey] = useState<string | null>(null);
  const [editingSubDraft, setEditingSubDraft] = useState("");
  const [confirmingReset, setConfirmingReset] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearResetTimer = () => {
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearResetTimer();
  }, []);

  // Reset edit mode state when dropdown closes
  useEffect(() => {
    if (!isOpen) {
      setIsEditMode(false);
      setEditingMainKey(null);
      setEditingMainDraft("");
      setEditingSubKey(null);
      setEditingSubDraft("");
      setNewMainInput("");
      setNewSubInput("");
      setConfirmingReset(false);
      clearResetTimer();
    }
  }, [isOpen]);

  // Build picker categories strictly from persisted taxonomy so deleted presets disappear immediately
  const categories = useMemo(() => {
    const map = new Map<string, { main: string; subs: string[] }>();

    for (const cat of tagTaxonomy) {
      const main = normalizeTagSegment(cat.main);
      if (!main) continue;
      const key = main.toLowerCase();
      let entry = map.get(key);
      if (!entry) {
        entry = { main, subs: [] };
        map.set(key, entry);
      }
      for (const rawSub of cat.subs) {
        const sub = normalizeTagSegment(rawSub);
        if (
          sub &&
          !entry.subs.some((s) => s.toLowerCase() === sub.toLowerCase())
        ) {
          entry.subs.push(sub);
        }
      }
    }

    return Array.from(map.values());
  }, [tagTaxonomy]);

  // Keep activeMain valid if categories list updates
  useEffect(() => {
    if (categories.length === 0) {
      if (activeMain !== "") setActiveMain("");
      return;
    }
    if (
      !categories.some(
        (c) => c.main.toLowerCase() === activeMain.toLowerCase()
      )
    ) {
      setActiveMain(categories[0].main);
    }
  }, [categories, activeMain]);

  const normalizedSearch = searchQuery.trim().replace(/^#+/, "");
  const searchLower = normalizedSearch.toLowerCase();

  const filteredCategories = useMemo(() => {
    if (!searchLower || isEditMode) return categories;
    return categories.filter(
      (cat) =>
        cat.main.toLowerCase().includes(searchLower) ||
        cat.subs.some((s) => s.toLowerCase().includes(searchLower))
    );
  }, [categories, searchLower, isEditMode]);

  const activeCategoryObj = useMemo(() => {
    return (
      categories.find(
        (c) => c.main.toLowerCase() === activeMain.toLowerCase()
      ) ??
      filteredCategories[0] ??
      categories[0] ??
      null
    );
  }, [categories, filteredCategories, activeMain]);

  // Close dropdown on outside click (capture phase)
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDownCapture = (e: MouseEvent | TouchEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDownCapture, true);
    document.addEventListener("touchstart", handlePointerDownCapture, true);
    return () => {
      document.removeEventListener(
        "mousedown",
        handlePointerDownCapture,
        true
      );
      document.removeEventListener(
        "touchstart",
        handlePointerDownCapture,
        true
      );
    };
  }, [isOpen]);

  const applySelectedRename = (
    oldMain: string,
    newMain: string,
    oldSub?: string | null,
    newSub?: string | null
  ) => {
    const nextSelected = renameTagPaths(
      selectedTags,
      oldMain,
      newMain,
      oldSub,
      newSub
    );
    const changed =
      nextSelected.length !== selectedTags.length ||
      nextSelected.some((item, idx) => item !== selectedTags[idx]);
    if (changed) {
      onChange(nextSelected);
    }
  };

  const isTagSelected = (tagPath: string): boolean => {
    const lower = tagPath.toLowerCase();
    return selectedTags.some((tItem) => tItem.toLowerCase() === lower);
  };

  const toggleTagPath = (main: string, sub?: string | null) => {
    const path = formatTagPath(main, sub);
    if (!path) return;
    const lower = path.toLowerCase();

    if (selectedTags.some((item) => item.toLowerCase() === lower)) {
      onChange(selectedTags.filter((item) => item.toLowerCase() !== lower));
    } else {
      addTagCategory(main, sub);
      onChange([...selectedTags, path]);
    }
  };

  const removeTagPath = (rawTag: string) => {
    const lower = rawTag.toLowerCase();
    onChange(selectedTags.filter((item) => item.toLowerCase() !== lower));
  };

  const handleCreateFromSearch = () => {
    if (!normalizedSearch) return;
    const parsed = parseTagPath(normalizedSearch);
    if (!parsed) return;

    addTagCategory(parsed.main, parsed.sub);
    setActiveMain(parsed.main);

    if (!isTagSelected(parsed.name)) {
      onChange([...selectedTags, parsed.name]);
    }
    setSearchQuery("");
  };

  const handleAddMainCategory = (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const cleanMain = normalizeTagSegment(newMainInput);
    if (!cleanMain) return;
    addTagCategory(cleanMain);
    setActiveMain(cleanMain);
    setNewMainInput("");
  };

  const handleAddSubTag = (e?: React.FormEvent | React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!activeCategoryObj) return;
    const cleanSub = normalizeTagSegment(newSubInput);
    if (!cleanSub) return;

    addTagCategory(activeCategoryObj.main, cleanSub);
    if (!isEditMode) {
      const fullPath = formatTagPath(activeCategoryObj.main, cleanSub);
      if (!isTagSelected(fullPath)) {
        onChange([...selectedTags, fullPath]);
      }
    }
    setNewSubInput("");
  };

  const startMainRename = (main: string) => {
    setEditingMainKey(main.toLowerCase());
    setEditingMainDraft(main);
    setEditingSubKey(null);
    setEditingSubDraft("");
  };

  const cancelMainRename = () => {
    setEditingMainKey(null);
    setEditingMainDraft("");
  };

  const commitMainRename = (oldMain: string) => {
    const result = renameTagCategory(oldMain, editingMainDraft);
    cancelMainRename();
    if (!result) return;
    if (activeMain.toLowerCase() === result.oldMain.toLowerCase()) {
      setActiveMain(result.newMain);
    }
    applySelectedRename(result.oldMain, result.newMain);
    renameTagAcrossActiveHighlights(result.oldMain, result.newMain);
  };

  const handleDeleteMain = (main: string) => {
    if (editingMainKey === main.toLowerCase()) {
      cancelMainRename();
    }
    deleteTagCategory(main);
  };

  const startSubRename = (sub: string) => {
    setEditingSubKey(sub.toLowerCase());
    setEditingSubDraft(sub);
    setEditingMainKey(null);
    setEditingMainDraft("");
  };

  const cancelSubRename = () => {
    setEditingSubKey(null);
    setEditingSubDraft("");
  };

  const commitSubRename = (main: string, oldSub: string) => {
    const result = renameSubTag(main, oldSub, editingSubDraft);
    cancelSubRename();
    if (!result) return;
    applySelectedRename(result.main, result.main, result.oldSub, result.newSub);
    renameTagAcrossActiveHighlights(
      result.main,
      result.main,
      result.oldSub,
      result.newSub
    );
  };

  const handleDeleteSub = (main: string, sub: string) => {
    if (editingSubKey === sub.toLowerCase()) {
      cancelSubRename();
    }
    deleteSubTag(main, sub);
  };

  const handleResetClick = () => {
    if (!confirmingReset) {
      setConfirmingReset(true);
      clearResetTimer();
      resetTimerRef.current = setTimeout(() => {
        setConfirmingReset(false);
        resetTimerRef.current = null;
      }, 3000);
      return;
    }
    clearResetTimer();
    setConfirmingReset(false);
    cancelMainRename();
    cancelSubRename();
    resetTagTaxonomy();
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === "," || e.key === "،") {
      e.preventDefault();
      if (normalizedSearch) {
        handleCreateFromSearch();
      } else {
        setIsOpen((prev) => !prev);
      }
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setIsOpen(false);
      inputRef.current?.blur();
    }
  };

  const handleToggleOpen = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsOpen((prev) => {
      const next = !prev;
      if (!next) inputRef.current?.blur();
      return next;
    });
  };

  const exactMainExists = categories.some(
    (c) => c.main.toLowerCase() === searchLower
  );

  return (
    <div ref={containerRef} className="relative w-full">
      {/* Selected Two-Level Tag Chips + Trigger Input */}
      <div
        onClick={handleToggleOpen}
        className={`flex min-h-[30px] w-full cursor-pointer flex-wrap items-center justify-between gap-1.5 rounded-md border border-[#E4E3DE] bg-white px-2 py-1 text-xs transition hover:border-[#C7C5BF] dark:border-[#343434] dark:bg-[#262626] dark:hover:border-[#4A4A4A] ${
          compact
            ? "min-h-[26px] border-transparent bg-transparent py-0.5 px-1.5 hover:bg-[#EFECE6]/70 dark:hover:bg-[#2A2A2A]"
            : ""
        }`}
      >
        <div className="flex flex-1 flex-wrap items-center gap-1">
          <Tag className="h-3 w-3 shrink-0 text-[#918F8A] me-0.5 dark:text-[#7A7975]" />

          {selectedTags.map((rawTag) => {
            const parsed = parseTagPath(rawTag);
            const mainLabel = parsed?.main ?? rawTag;
            const subLabel = parsed?.sub ?? null;
            return (
              <span
                key={rawTag}
                dir="auto"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 rounded bg-[#DBEDDB] px-1.5 py-0.5 text-[10.5px] font-medium text-[#2B593F] dark:bg-[#283B32] dark:text-[#8DC3A7]"
              >
                <span>{mainLabel}</span>
                {subLabel && (
                  <>
                    <ChevronRight className="h-2.5 w-2.5 opacity-70 rtl:rotate-180" />
                    <span className="font-semibold">{subLabel}</span>
                  </>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeTagPath(rawTag);
                  }}
                  className="opacity-70 hover:opacity-100"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            );
          })}

          <input
            ref={inputRef}
            type="text"
            dir="auto"
            value={searchQuery}
            onClick={(e) => {
              e.stopPropagation();
              setIsOpen(true);
            }}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setIsOpen(true);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder={
              selectedTags.length === 0
                ? placeholder ||
                  t("popover.selectTagsDropdown", "Select Main › Sub tag...")
                : ""
            }
            className="min-w-[80px] flex-1 bg-transparent text-[11.5px] text-[#37352F] placeholder:text-[#A3A19C] focus:outline-none dark:text-[#D4D4D4] dark:placeholder:text-[#6B6B68]"
          />
        </div>

        <button
          type="button"
          onClick={handleToggleOpen}
          className="rounded p-0.5 text-[#918F8A] transition hover:bg-[#EFECE6] hover:text-[#37352F] dark:text-[#7A7975] dark:hover:bg-[#333333] dark:hover:text-[#D4D4D4]"
        >
          <ChevronDown
            className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
              isOpen ? "rotate-180 text-[#37352F] dark:text-[#D4D4D4]" : ""
            }`}
          />
        </button>
      </div>

      {/* Hierarchical Two-Column Main -> Sub Dropdown */}
      {isOpen && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute start-0 end-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-[#E4E3DE] bg-white shadow-xl dark:border-[#3A3A3A] dark:bg-[#262626]"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-[#EAE9E4] bg-[#F7F6F3] px-2.5 py-1.5 dark:border-[#343434] dark:bg-[#202020]">
            <span className="inline-flex min-w-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#787774] dark:text-[#9B9A97]">
              <FolderTree className="h-3 w-3 shrink-0 text-[#5E7D6C] dark:text-[#8DC3A7]" />
              <span className="truncate">
                {t("tags.hierarchyHeader", "Main Category › Sub-Tag")}
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setIsEditMode((prev) => {
                    const next = !prev;
                    if (!next) {
                      cancelMainRename();
                      cancelSubRename();
                      setConfirmingReset(false);
                      clearResetTimer();
                    }
                    return next;
                  });
                }}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                  isEditMode
                    ? "bg-[#DBEDDB] text-[#2B593F] dark:bg-[#283B32] dark:text-[#8DC3A7]"
                    : "text-[#787774] hover:bg-[#ECEAE4] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#333333] dark:hover:text-white"
                }`}
              >
                {isEditMode ? (
                  <>
                    <Check className="h-2.5 w-2.5" />
                    <span>{t("popover.done", "Done")}</span>
                  </>
                ) : (
                  <>
                    <Pencil className="h-2.5 w-2.5" />
                    <span>{t("tags.editLabels", "Edit")}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#787774] hover:bg-[#ECEAE4] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#333333] dark:hover:text-white"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 divide-x rtl:divide-x-reverse divide-[#EAE9E4] dark:divide-[#343434]">
            {/* Left Column: Main Categories */}
            <div className="flex max-h-56 flex-col justify-between bg-[#F7F6F3]/50 p-1.5 dark:bg-[#202020]/50">
              <div className="space-y-0.5 overflow-y-auto">
                <div className="px-1.5 pb-1 text-[9px] font-bold uppercase tracking-wider text-[#918F8A]">
                  {t("tags.mainCategory", "Main")}
                </div>

                {filteredCategories.length === 0 && !normalizedSearch && (
                  <p className="px-1.5 py-2 text-[10.5px] leading-relaxed text-[#918F8A] dark:text-[#7A7975]">
                    {t(
                      "tags.noCategories",
                      "No labels yet. Add one below or reset defaults."
                    )}
                  </p>
                )}

                {filteredCategories.map((cat) => {
                  const isActive =
                    activeCategoryObj?.main.toLowerCase() ===
                    cat.main.toLowerCase();
                  const isEditingThis =
                    isEditMode && editingMainKey === cat.main.toLowerCase();
                  const countSelectedInCat = selectedTags.filter((raw) => {
                    const p = parseTagPath(raw);
                    return p && p.main.toLowerCase() === cat.main.toLowerCase();
                  }).length;

                  if (isEditingThis) {
                    return (
                      <div
                        key={cat.main}
                        className="flex items-center gap-0.5 rounded-md bg-white px-1 py-0.5 ring-1 ring-[#5E7D6C]/60 dark:bg-[#262626]"
                      >
                        <input
                          type="text"
                          autoFocus
                          dir="auto"
                          value={editingMainDraft}
                          onChange={(e) => setEditingMainDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              e.stopPropagation();
                              commitMainRename(cat.main);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              e.stopPropagation();
                              cancelMainRename();
                            }
                          }}
                          className="min-w-0 flex-1 bg-transparent px-1 py-0.5 text-[11px] text-[#37352F] focus:outline-none dark:text-[#EFEFEF]"
                        />
                        <button
                          type="button"
                          title={t("popover.done", "Done")}
                          onClick={() => commitMainRename(cat.main)}
                          className="rounded p-0.5 text-[#2B593F] hover:bg-[#DBEDDB] dark:text-[#8DC3A7] dark:hover:bg-[#283B32]"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title={t("popover.cancel", "Cancel")}
                          onClick={cancelMainRename}
                          className="rounded p-0.5 text-[#918F8A] hover:bg-[#EFECE6] hover:text-[#37352F] dark:hover:bg-[#333333] dark:hover:text-[#EFEFEF]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  }

                  if (isEditMode) {
                    return (
                      <div
                        key={cat.main}
                        onClick={() => setActiveMain(cat.main)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-1 rounded-md px-1.5 py-1 text-start text-[11px] transition ${
                          isActive
                            ? "bg-[#ECEAE4] font-semibold text-[#37352F] dark:bg-[#353535] dark:text-[#EFEFEF]"
                            : "text-[#5A5852] hover:bg-[#F3F2EE] dark:text-[#B4B3AF] dark:hover:bg-[#2E2E2E]"
                        }`}
                      >
                        <span dir="auto" className="min-w-0 flex-1 truncate">
                          {cat.main}
                        </span>
                        <span className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            title={t("tags.rename", "Rename")}
                            onClick={(e) => {
                              e.stopPropagation();
                              startMainRename(cat.main);
                            }}
                            className="rounded p-0.5 text-[#787774] hover:bg-white hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#262626] dark:hover:text-white"
                          >
                            <Pencil className="h-2.5 w-2.5" />
                          </button>
                          <button
                            type="button"
                            title={t("tags.delete", "Delete")}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteMain(cat.main);
                            }}
                            className="rounded p-0.5 text-[#918F8A] hover:bg-[#FDEBEC] hover:text-[#9E3F4B] dark:hover:bg-[#42252A] dark:hover:text-[#E69FA8]"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      </div>
                    );
                  }

                  return (
                    <button
                      key={cat.main}
                      type="button"
                      dir="auto"
                      onClick={() => setActiveMain(cat.main)}
                      className={`flex w-full items-center justify-between gap-1 rounded-md px-2 py-1 text-start text-[11px] transition ${
                        isActive
                          ? "bg-[#ECEAE4] font-semibold text-[#37352F] dark:bg-[#353535] dark:text-[#EFEFEF]"
                          : "text-[#5A5852] hover:bg-[#F3F2EE] dark:text-[#B4B3AF] dark:hover:bg-[#2E2E2E]"
                      }`}
                    >
                      <span className="truncate">{cat.main}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        {countSelectedInCat > 0 && (
                          <span className="rounded-full bg-[#DBEDDB] px-1.5 text-[9px] font-bold text-[#2B593F] dark:bg-[#283B32] dark:text-[#8DC3A7]">
                            {countSelectedInCat}
                          </span>
                        )}
                        <ChevronRight className="h-3 w-3 opacity-60 rtl:rotate-180" />
                      </span>
                    </button>
                  );
                })}

                {!isEditMode && normalizedSearch && !exactMainExists && (
                  <button
                    type="button"
                    onClick={handleCreateFromSearch}
                    className="mt-1 flex w-full items-center gap-1 rounded-md border border-dashed border-[#5E7D6C]/60 bg-[#DBEDDB]/60 px-2 py-1 text-start text-[11px] font-medium text-[#2B593F] transition hover:bg-[#DBEDDB] dark:bg-[#283B32]/70 dark:text-[#8DC3A7]"
                  >
                    <Plus className="h-3 w-3 shrink-0" />
                    <span className="truncate">
                      {normalizedSearch.includes("/")
                        ? normalizedSearch
                        : `${t("tags.addMainCategory", "+ Main")}: ${normalizedSearch}`}
                    </span>
                  </button>
                )}
              </div>

              {/* Inline "+ Main label..." row */}
              <div className="mt-1.5 flex items-center gap-1 border-t border-[#EAE9E4] pt-1.5 dark:border-[#343434]">
                <input
                  type="text"
                  dir="auto"
                  value={newMainInput}
                  onChange={(e) => setNewMainInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      handleAddMainCategory();
                    }
                  }}
                  placeholder={t("tags.addMainPlaceholder", "+ Main label...")}
                  className="min-w-0 flex-1 rounded border border-[#E4E3DE] bg-white px-1.5 py-1 text-[11px] text-[#37352F] placeholder:text-[#A3A19C] focus:border-[#C7C5BF] focus:outline-none dark:border-[#3A3A3A] dark:bg-[#1F1F1F] dark:text-[#D4D4D4]"
                />
                <button
                  type="button"
                  onClick={handleAddMainCategory}
                  title={t("tags.addMain", "Add main label")}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#37352F] text-white transition hover:bg-[#2A2823] dark:bg-[#D4D4D4] dark:text-[#191919]"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            </div>

            {/* Right Column: Sub-Tags under active Main Category */}
            <div className="flex max-h-56 flex-col justify-between p-1.5">
              <div className="space-y-0.5 overflow-y-auto">
                <div className="px-1.5 pb-1 text-[9px] font-bold uppercase tracking-wider text-[#918F8A]">
                  {t("tags.subTag", "Sub-Tag")}
                </div>

                {!activeCategoryObj && (
                  <p className="px-1.5 py-2 text-[10.5px] leading-relaxed text-[#918F8A] dark:text-[#7A7975]">
                    {t(
                      "tags.selectMainFirst",
                      "Select or add a main label first."
                    )}
                  </p>
                )}

                {activeCategoryObj && (
                  <>
                    {/* Main-only selection option (normal mode) */}
                    {!isEditMode &&
                      (() => {
                        const mainOnlyChecked = isTagSelected(
                          activeCategoryObj.main
                        );
                        return (
                          <button
                            type="button"
                            onClick={() =>
                              toggleTagPath(activeCategoryObj.main)
                            }
                            className={`flex w-full items-center justify-between gap-1.5 rounded-md px-2 py-1 text-start text-[11px] transition ${
                              mainOnlyChecked
                                ? "bg-[#DBEDDB] font-semibold text-[#2B593F] dark:bg-[#283B32] dark:text-[#8DC3A7]"
                                : "text-[#5A5852] hover:bg-[#F3F2EE] dark:text-[#B4B3AF] dark:hover:bg-[#2E2E2E]"
                            }`}
                          >
                            <span className="truncate italic">
                              {t("tags.mainOnly", "(Main only)")}
                            </span>
                            <span
                              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                mainOnlyChecked
                                  ? "border-[#2B593F] bg-[#2B593F] text-white dark:border-[#8DC3A7] dark:bg-[#8DC3A7] dark:text-[#191919]"
                                  : "border-[#C7C5BF] dark:border-[#555555]"
                              }`}
                            >
                              {mainOnlyChecked && (
                                <Check className="h-2.5 w-2.5 stroke-[2.5]" />
                              )}
                            </span>
                          </button>
                        );
                      })()}

                    {isEditMode && activeCategoryObj.subs.length === 0 && (
                      <p className="px-1.5 py-2 text-[10.5px] leading-relaxed text-[#918F8A] dark:text-[#7A7975]">
                        {t("tags.noSubTags", "No sub-labels yet.")}
                      </p>
                    )}

                    {/* Sub-tag items */}
                    {activeCategoryObj.subs.map((subName) => {
                      const isEditingThisSub =
                        isEditMode && editingSubKey === subName.toLowerCase();

                      if (isEditingThisSub) {
                        return (
                          <div
                            key={subName}
                            className="flex items-center gap-0.5 rounded-md bg-[#F7F6F3] px-1 py-0.5 ring-1 ring-[#5E7D6C]/60 dark:bg-[#1F1F1F]"
                          >
                            <input
                              type="text"
                              autoFocus
                              dir="auto"
                              value={editingSubDraft}
                              onChange={(e) =>
                                setEditingSubDraft(e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  commitSubRename(
                                    activeCategoryObj.main,
                                    subName
                                  );
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  cancelSubRename();
                                }
                              }}
                              className="min-w-0 flex-1 bg-transparent px-1 py-0.5 text-[11px] text-[#37352F] focus:outline-none dark:text-[#EFEFEF]"
                            />
                            <button
                              type="button"
                              title={t("popover.done", "Done")}
                              onClick={() =>
                                commitSubRename(activeCategoryObj.main, subName)
                              }
                              className="rounded p-0.5 text-[#2B593F] hover:bg-[#DBEDDB] dark:text-[#8DC3A7] dark:hover:bg-[#283B32]"
                            >
                              <Check className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              title={t("popover.cancel", "Cancel")}
                              onClick={cancelSubRename}
                              className="rounded p-0.5 text-[#918F8A] hover:bg-[#EFECE6] hover:text-[#37352F] dark:hover:bg-[#333333] dark:hover:text-[#EFEFEF]"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      }

                      if (isEditMode) {
                        return (
                          <div
                            key={subName}
                            className="flex w-full items-center justify-between gap-1 rounded-md px-1.5 py-1 text-start text-[11px] text-[#37352F] hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#2E2E2E]"
                          >
                            <span dir="auto" className="min-w-0 flex-1 truncate">
                              {subName}
                            </span>
                            <span className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                title={t("tags.rename", "Rename")}
                                onClick={() => startSubRename(subName)}
                                className="rounded p-0.5 text-[#787774] hover:bg-white hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#202020] dark:hover:text-white"
                              >
                                <Pencil className="h-2.5 w-2.5" />
                              </button>
                              <button
                                type="button"
                                title={t("tags.delete", "Delete")}
                                onClick={() =>
                                  handleDeleteSub(
                                    activeCategoryObj.main,
                                    subName
                                  )
                                }
                                className="rounded p-0.5 text-[#918F8A] hover:bg-[#FDEBEC] hover:text-[#9E3F4B] dark:hover:bg-[#42252A] dark:hover:text-[#E69FA8]"
                              >
                                <Trash2 className="h-2.5 w-2.5" />
                              </button>
                            </span>
                          </div>
                        );
                      }

                      const fullPath = formatTagPath(
                        activeCategoryObj.main,
                        subName
                      );
                      const checked = isTagSelected(fullPath);
                      return (
                        <button
                          key={subName}
                          type="button"
                          onClick={() =>
                            toggleTagPath(activeCategoryObj.main, subName)
                          }
                          className={`flex w-full items-center justify-between gap-1.5 rounded-md px-2 py-1 text-start text-[11px] transition ${
                            checked
                              ? "bg-[#DBEDDB] font-semibold text-[#2B593F] dark:bg-[#283B32] dark:text-[#8DC3A7]"
                              : "text-[#37352F] hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#2E2E2E]"
                          }`}
                        >
                          <span dir="auto" className="truncate">
                            {subName}
                          </span>
                          <span
                            className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                              checked
                                ? "border-[#2B593F] bg-[#2B593F] text-white dark:border-[#8DC3A7] dark:bg-[#8DC3A7] dark:text-[#191919]"
                                : "border-[#C7C5BF] dark:border-[#555555]"
                            }`}
                          >
                            {checked && (
                              <Check className="h-2.5 w-2.5 stroke-[2.5]" />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>

              {/* Inline "+ Add sub-tag" row */}
              {activeCategoryObj && (
                <div className="mt-1.5 flex items-center gap-1 border-t border-[#EAE9E4] pt-1.5 dark:border-[#343434]">
                  <input
                    type="text"
                    dir="auto"
                    value={newSubInput}
                    onChange={(e) => setNewSubInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.stopPropagation();
                        handleAddSubTag();
                      }
                    }}
                    placeholder={t("tags.addSubTagPlaceholder", "+ Sub-tag...")}
                    className="min-w-0 flex-1 rounded border border-[#E4E3DE] bg-[#F7F6F3] px-1.5 py-1 text-[11px] text-[#37352F] placeholder:text-[#A3A19C] focus:border-[#C7C5BF] focus:bg-white focus:outline-none dark:border-[#3A3A3A] dark:bg-[#1F1F1F] dark:text-[#D4D4D4]"
                  />
                  <button
                    type="button"
                    onClick={handleAddSubTag}
                    title={t("tags.addSubTag", "Add sub-tag")}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#37352F] text-white transition hover:bg-[#2A2823] dark:bg-[#D4D4D4] dark:text-[#191919]"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Edit-mode footer */}
          {isEditMode && (
            <div className="flex items-center justify-between gap-2 border-t border-[#EAE9E4] bg-[#F7F6F3] px-2.5 py-1.5 dark:border-[#343434] dark:bg-[#202020]">
              <button
                type="button"
                onClick={handleResetClick}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                  confirmingReset
                    ? "bg-[#FDEBEC] text-[#9E3F4B] dark:bg-[#42252A] dark:text-[#E69FA8]"
                    : "text-[#787774] hover:bg-[#ECEAE4] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#333333] dark:hover:text-white"
                }`}
              >
                <RotateCcw className="h-2.5 w-2.5" />
                <span>
                  {confirmingReset
                    ? t("tags.confirmReset", "Confirm reset?")
                    : t("tags.resetDefaults", "Reset defaults")}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setTagManagerOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-[#5E7D6C] transition hover:bg-[#DBEDDB]/60 dark:text-[#8DC3A7] dark:hover:bg-[#283B32]/70"
              >
                <SlidersHorizontal className="h-2.5 w-2.5" />
                <span>{t("tags.openManager", "Manage all")}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
