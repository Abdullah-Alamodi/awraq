import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  FolderTree,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { normalizeTagSegment } from "../../services/annotationTypes";
import { useAppStore } from "../../store/useAppStore";
import { useLibraryStore } from "../../store/useLibraryStore";

/**
 * Dedicated modal for managing the reusable two-level Main -> Sub label taxonomy.
 * Supports adding, renaming, deleting, and resetting both pre-added and custom labels.
 * Renaming propagates across matching annotations in the currently open PDF.
 */
export const TagManagerModal: React.FC = () => {
  const { t } = useTranslation();
  const tagManagerOpen = useAppStore((s) => s.tagManagerOpen);
  const setTagManagerOpen = useAppStore((s) => s.setTagManagerOpen);
  const tagTaxonomy = useAppStore((s) => s.tagTaxonomy);
  const addTagCategory = useAppStore((s) => s.addTagCategory);
  const renameTagCategory = useAppStore((s) => s.renameTagCategory);
  const deleteTagCategory = useAppStore((s) => s.deleteTagCategory);
  const renameSubTag = useAppStore((s) => s.renameSubTag);
  const deleteSubTag = useAppStore((s) => s.deleteSubTag);
  const resetTagTaxonomy = useAppStore((s) => s.resetTagTaxonomy);
  const renameTagAcrossActiveHighlights = useLibraryStore(
    (s) => s.renameTagAcrossActiveHighlights
  );

  const [activeMain, setActiveMain] = useState<string>(
    () => tagTaxonomy[0]?.main ?? ""
  );
  const [newMainInput, setNewMainInput] = useState("");
  const [newSubInput, setNewSubInput] = useState("");
  const [editingMainKey, setEditingMainKey] = useState<string | null>(null);
  const [editingMainDraft, setEditingMainDraft] = useState("");
  const [editingSubKey, setEditingSubKey] = useState<string | null>(null);
  const [editingSubDraft, setEditingSubDraft] = useState("");
  const [confirmingReset, setConfirmingReset] = useState(false);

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

  // Reset transient inputs when modal closes or opens
  useEffect(() => {
    if (!tagManagerOpen) {
      setNewMainInput("");
      setNewSubInput("");
      setEditingMainKey(null);
      setEditingMainDraft("");
      setEditingSubKey(null);
      setEditingSubDraft("");
      setConfirmingReset(false);
      clearResetTimer();
    } else if (tagTaxonomy.length > 0) {
      setActiveMain((prev) =>
        tagTaxonomy.some((c) => c.main.toLowerCase() === prev.toLowerCase())
          ? prev
          : tagTaxonomy[0].main
      );
    }
  }, [tagManagerOpen, tagTaxonomy]);

  // Keep activeMain valid when categories change
  useEffect(() => {
    if (tagTaxonomy.length === 0) {
      if (activeMain !== "") setActiveMain("");
      return;
    }
    if (
      !tagTaxonomy.some((c) => c.main.toLowerCase() === activeMain.toLowerCase())
    ) {
      setActiveMain(tagTaxonomy[0].main);
    }
  }, [tagTaxonomy, activeMain]);

  // Close modal on Escape when no inline edit input is active
  useEffect(() => {
    if (!tagManagerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (editingMainKey !== null) {
        setEditingMainKey(null);
        setEditingMainDraft("");
        return;
      }
      if (editingSubKey !== null) {
        setEditingSubKey(null);
        setEditingSubDraft("");
        return;
      }
      setTagManagerOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [tagManagerOpen, editingMainKey, editingSubKey, setTagManagerOpen]);

  const activeCategoryObj = useMemo(() => {
    return (
      tagTaxonomy.find(
        (c) => c.main.toLowerCase() === activeMain.toLowerCase()
      ) ??
      tagTaxonomy[0] ??
      null
    );
  }, [tagTaxonomy, activeMain]);

  if (!tagManagerOpen) return null;

  const handleAddMain = () => {
    const cleanMain = normalizeTagSegment(newMainInput);
    if (!cleanMain) return;
    addTagCategory(cleanMain);
    setActiveMain(cleanMain);
    setNewMainInput("");
  };

  const handleAddSub = () => {
    if (!activeCategoryObj) return;
    const cleanSub = normalizeTagSegment(newSubInput);
    if (!cleanSub) return;
    addTagCategory(activeCategoryObj.main, cleanSub);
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
    renameTagAcrossActiveHighlights(result.oldMain, result.newMain);
  };

  const handleDeleteMain = (main: string) => {
    if (editingMainKey === main.toLowerCase()) cancelMainRename();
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
    renameTagAcrossActiveHighlights(
      result.main,
      result.main,
      result.oldSub,
      result.newSub
    );
  };

  const handleDeleteSub = (main: string, sub: string) => {
    if (editingSubKey === sub.toLowerCase()) cancelSubRename();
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

  return (
    <div
      onMouseDown={() => setTagManagerOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#37352F]/35 p-4 backdrop-blur-[2px] dark:bg-black/60"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("tags.manageLabelsTitle", "Manage Labels & Sub-Labels")}
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[#E4E3DE] bg-white text-[#37352F] shadow-2xl dark:border-[#363636] dark:bg-[#222222] dark:text-[#E0DFDC]"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#EAE9E4] bg-[#F7F6F3] px-4 py-3.5 dark:border-[#323232] dark:bg-[#1E1E1E]">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#DBEDDB] text-[#2B593F] dark:bg-[#283B32] dark:text-[#8DC3A7]">
              <FolderTree className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#37352F] dark:text-[#EFEFEF]">
                {t("tags.manageLabelsTitle", "Manage Labels & Sub-Labels")}
              </h2>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                {t(
                  "tags.manageLabelsSubtitle",
                  "Edit, rename, or delete pre-added and custom categories. Renaming also updates matching annotations in the open PDF."
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            title={t("popover.cancel", "Close")}
            onClick={() => setTagManagerOpen(false)}
            className="rounded-md p-1 text-[#787774] transition hover:bg-[#ECEAE4] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#333333] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Two-Column Body */}
        <div className="grid h-80 grid-cols-1 divide-y divide-[#EAE9E4] sm:grid-cols-2 sm:divide-x sm:divide-y-0 rtl:sm:divide-x-reverse dark:divide-[#323232]">
          {/* Left Column: Main Categories */}
          <div className="flex min-h-0 flex-col justify-between bg-[#FCFBF9] p-3 dark:bg-[#1F1F1F]">
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pe-1">
              <div className="px-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#918F8A]">
                {t("tags.mainCategory", "Main")}
              </div>

              {tagTaxonomy.length === 0 ? (
                <p className="px-1.5 py-4 text-xs leading-relaxed text-[#918F8A] dark:text-[#7A7975]">
                  {t(
                    "tags.noCategories",
                    "No labels yet. Add one below or reset defaults."
                  )}
                </p>
              ) : (
                tagTaxonomy.map((cat) => {
                  const isActive =
                    activeCategoryObj?.main.toLowerCase() ===
                    cat.main.toLowerCase();
                  const isEditingThis =
                    editingMainKey === cat.main.toLowerCase();

                  if (isEditingThis) {
                    return (
                      <div
                        key={cat.main}
                        className="flex items-center gap-1 rounded-md bg-white px-1.5 py-1 ring-1 ring-[#5E7D6C]/60 dark:bg-[#262626]"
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
                          className="min-w-0 flex-1 bg-transparent px-1 py-0.5 text-xs text-[#37352F] focus:outline-none dark:text-[#EFEFEF]"
                        />
                        <button
                          type="button"
                          title={t("popover.done", "Done")}
                          onClick={() => commitMainRename(cat.main)}
                          className="rounded p-1 text-[#2B593F] hover:bg-[#DBEDDB] dark:text-[#8DC3A7] dark:hover:bg-[#283B32]"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={t("popover.cancel", "Cancel")}
                          onClick={cancelMainRename}
                          className="rounded p-1 text-[#918F8A] hover:bg-[#EFECE6] hover:text-[#37352F] dark:hover:bg-[#333333] dark:hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={cat.main}
                      onClick={() => setActiveMain(cat.main)}
                      className={`group flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs transition ${
                        isActive
                          ? "bg-[#ECEAE4] font-semibold text-[#37352F] dark:bg-[#333333] dark:text-[#EFEFEF]"
                          : "text-[#5A5852] hover:bg-[#F3F2EE] dark:text-[#B4B3AF] dark:hover:bg-[#2B2B2B]"
                      }`}
                    >
                      <span dir="auto" className="min-w-0 flex-1 truncate">
                        {cat.main}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="rounded-full bg-[#EFECE6] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#787774] dark:bg-[#2A2A2A] dark:text-[#9B9A97]">
                          {cat.subs.length}
                        </span>
                        <button
                          type="button"
                          title={t("tags.rename", "Rename")}
                          onClick={(e) => {
                            e.stopPropagation();
                            startMainRename(cat.main);
                          }}
                          className="rounded p-1 text-[#787774] opacity-70 transition hover:bg-white hover:text-[#37352F] hover:opacity-100 dark:text-[#9B9A97] dark:hover:bg-[#222222] dark:hover:text-white"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title={t("tags.delete", "Delete")}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteMain(cat.main);
                          }}
                          className="rounded p-1 text-[#918F8A] opacity-70 transition hover:bg-[#FDEBEC] hover:text-[#9E3F4B] hover:opacity-100 dark:hover:bg-[#42252A] dark:hover:text-[#E69FA8]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Add Main Label Input */}
            <div className="mt-2.5 flex items-center gap-1.5 border-t border-[#EAE9E4] pt-2.5 dark:border-[#323232]">
              <input
                type="text"
                dir="auto"
                value={newMainInput}
                onChange={(e) => setNewMainInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    handleAddMain();
                  }
                }}
                placeholder={t("tags.addMainPlaceholder", "+ Main label...")}
                className="min-w-0 flex-1 rounded-md border border-[#E4E3DE] bg-white px-2.5 py-1.5 text-xs text-[#37352F] placeholder:text-[#A3A19C] focus:border-[#C7C5BF] focus:outline-none dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#E0DFDC]"
              />
              <button
                type="button"
                title={t("tags.addMain", "Add main label")}
                onClick={handleAddMain}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#37352F] text-white transition hover:bg-[#2A2823] dark:bg-[#D4D4D4] dark:text-[#191919] dark:hover:bg-white"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Right Column: Sub-Tags under active Main Category */}
          <div className="flex min-h-0 flex-col justify-between p-3">
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pe-1">
              <div className="flex items-center justify-between gap-2 px-1.5 pb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#918F8A]">
                  {t("tags.subTag", "Sub-Tag")}
                </span>
                {activeCategoryObj && (
                  <span
                    dir="auto"
                    className="truncate text-[10.5px] font-medium text-[#5E7D6C] dark:text-[#8DC3A7]"
                  >
                    {activeCategoryObj.main}
                  </span>
                )}
              </div>

              {!activeCategoryObj ? (
                <p className="px-1.5 py-4 text-xs leading-relaxed text-[#918F8A] dark:text-[#7A7975]">
                  {t(
                    "tags.selectMainFirst",
                    "Select or add a main label first."
                  )}
                </p>
              ) : activeCategoryObj.subs.length === 0 ? (
                <p className="px-1.5 py-4 text-xs leading-relaxed text-[#918F8A] dark:text-[#7A7975]">
                  {t("tags.noSubTags", "No sub-labels yet.")}
                </p>
              ) : (
                activeCategoryObj.subs.map((subName) => {
                  const isEditingThisSub =
                    editingSubKey === subName.toLowerCase();

                  if (isEditingThisSub) {
                    return (
                      <div
                        key={subName}
                        className="flex items-center gap-1 rounded-md bg-[#F7F6F3] px-1.5 py-1 ring-1 ring-[#5E7D6C]/60 dark:bg-[#1B1B1B]"
                      >
                        <input
                          type="text"
                          autoFocus
                          dir="auto"
                          value={editingSubDraft}
                          onChange={(e) => setEditingSubDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              e.stopPropagation();
                              commitSubRename(activeCategoryObj.main, subName);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              e.stopPropagation();
                              cancelSubRename();
                            }
                          }}
                          className="min-w-0 flex-1 bg-transparent px-1 py-0.5 text-xs text-[#37352F] focus:outline-none dark:text-[#EFEFEF]"
                        />
                        <button
                          type="button"
                          title={t("popover.done", "Done")}
                          onClick={() =>
                            commitSubRename(activeCategoryObj.main, subName)
                          }
                          className="rounded p-1 text-[#2B593F] hover:bg-[#DBEDDB] dark:text-[#8DC3A7] dark:hover:bg-[#283B32]"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={t("popover.cancel", "Cancel")}
                          onClick={cancelSubRename}
                          className="rounded p-1 text-[#918F8A] hover:bg-[#EFECE6] hover:text-[#37352F] dark:hover:bg-[#333333] dark:hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={subName}
                      className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs text-[#37352F] transition hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#2B2B2B]"
                    >
                      <span dir="auto" className="min-w-0 flex-1 truncate">
                        {subName}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          title={t("tags.rename", "Rename")}
                          onClick={() => startSubRename(subName)}
                          className="rounded p-1 text-[#787774] opacity-70 transition hover:bg-white hover:text-[#37352F] hover:opacity-100 dark:text-[#9B9A97] dark:hover:bg-[#1E1E1E] dark:hover:text-white"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title={t("tags.delete", "Delete")}
                          onClick={() =>
                            handleDeleteSub(activeCategoryObj.main, subName)
                          }
                          className="rounded p-1 text-[#918F8A] opacity-70 transition hover:bg-[#FDEBEC] hover:text-[#9E3F4B] hover:opacity-100 dark:hover:bg-[#42252A] dark:hover:text-[#E69FA8]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Add Sub-Tag Input */}
            <div className="mt-2.5 flex items-center gap-1.5 border-t border-[#EAE9E4] pt-2.5 dark:border-[#323232]">
              <input
                type="text"
                dir="auto"
                disabled={!activeCategoryObj}
                value={newSubInput}
                onChange={(e) => setNewSubInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    handleAddSub();
                  }
                }}
                placeholder={t("tags.addSubTagPlaceholder", "+ Sub-tag...")}
                className="min-w-0 flex-1 rounded-md border border-[#E4E3DE] bg-[#F7F6F3] px-2.5 py-1.5 text-xs text-[#37352F] placeholder:text-[#A3A19C] focus:border-[#C7C5BF] focus:bg-white focus:outline-none disabled:opacity-50 dark:border-[#3A3A3A] dark:bg-[#1B1B1B] dark:text-[#E0DFDC]"
              />
              <button
                type="button"
                disabled={!activeCategoryObj}
                title={t("tags.addSubTag", "Add sub-tag")}
                onClick={handleAddSub}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#37352F] text-white transition hover:bg-[#2A2823] disabled:opacity-40 dark:bg-[#D4D4D4] dark:text-[#191919] dark:hover:bg-white"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-[#EAE9E4] bg-[#F7F6F3] px-4 py-2.5 dark:border-[#323232] dark:bg-[#1E1E1E]">
          <button
            type="button"
            onClick={handleResetClick}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
              confirmingReset
                ? "bg-[#FDEBEC] text-[#9E3F4B] dark:bg-[#42252A] dark:text-[#E69FA8]"
                : "text-[#787774] hover:bg-[#ECEAE4] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#333333] dark:hover:text-white"
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>
              {confirmingReset
                ? t("tags.confirmReset", "Confirm reset?")
                : t("tags.resetDefaults", "Reset defaults")}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setTagManagerOpen(false)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#2A2823] dark:bg-[#D4D4D4] dark:text-[#191919] dark:hover:bg-white"
          >
            <Check className="h-3.5 w-3.5" />
            <span>{t("popover.done", "Done")}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
