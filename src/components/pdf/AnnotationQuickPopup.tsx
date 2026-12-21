import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  Highlighter,
  PenTool,
  Plus,
  StickyNote,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  X,
} from "lucide-react";
import type {
  AnnotationType,
  HighlightColor,
  HighlightRecord,
} from "../../services/annotationTypes";
import { detectTextDirection } from "../../services/arabicTextUtils";
import {
  DEFAULT_HIGHLIGHT_COLORS,
  useAppStore,
  type ColorSwatchOption,
} from "../../store/useAppStore";
import { TagDropdownSelect } from "../ui/TagDropdownSelect";

interface AnnotationQuickPopupProps {
  highlight: HighlightRecord;
  anchor: { x: number; y: number };
  onUpdate: (
    highlightId: string,
    updates: {
      type?: AnnotationType;
      text_content?: string;
      color?: HighlightColor;
      note?: string | null;
      tagNames?: string[];
      fontSize?: number;
    }
  ) => Promise<void>;
  onDelete: (highlightId: string) => Promise<void>;
  onClose: () => void;
}

const MARKUP_TYPES: {
  type: "highlight" | "underline" | "strikeout";
  icon: React.ComponentType<{ className?: string }>;
  labelKey: string;
  fallback: string;
}[] = [
  {
    type: "highlight",
    icon: Highlighter,
    labelKey: "toolbar.highlight",
    fallback: "Highlight",
  },
  {
    type: "underline",
    icon: Underline,
    labelKey: "toolbar.underline",
    fallback: "Underline",
  },
  {
    type: "strikeout",
    icon: Strikethrough,
    labelKey: "toolbar.strikeout",
    fallback: "Strikeout",
  },
];

/**
 * Acrobat / Xodo / Firefox style on-page annotation popup for inspecting and editing
 * any existing annotation's color, markup style, single note, or Main -> Sub tags.
 */
export const AnnotationQuickPopup: React.FC<AnnotationQuickPopupProps> = ({
  highlight,
  anchor,
  onUpdate,
  onDelete,
  onClose,
}) => {
  const { t } = useTranslation();
  const customColors = useAppStore((s) => s.customColors);
  const addCustomColor = useAppStore((s) => s.addCustomColor);

  const [noteDraft, setNoteDraft] = useState(highlight.note ?? "");
  const [freeTextDraft, setFreeTextDraft] = useState(highlight.text_content);
  const [draftCustomHex, setDraftCustomHex] = useState("#a7f3d0");
  const colorPickerRef = useRef<HTMLInputElement | null>(null);
  const deletedRef = useRef(false);
  const latestRef = useRef({ noteDraft, freeTextDraft, highlight, onUpdate });

  useEffect(() => {
    latestRef.current = { noteDraft, freeTextDraft, highlight, onUpdate };
  }, [noteDraft, freeTextDraft, highlight, onUpdate]);

  useEffect(() => {
    setNoteDraft(highlight.note ?? "");
    setFreeTextDraft(highlight.text_content);
    deletedRef.current = false;
  }, [highlight.id, highlight.note, highlight.text_content]);

  useEffect(() => {
    return () => {
      if (deletedRef.current) return;
      const {
        noteDraft: latestNote,
        freeTextDraft: latestText,
        highlight: latestHl,
        onUpdate: latestUpdate,
      } = latestRef.current;
      const trimmedNote = latestNote.trim();
      const updates: { note?: string | null; text_content?: string } = {};
      if (trimmedNote !== (latestHl.note ?? "")) {
        updates.note = trimmedNote || null;
      }
      if (latestHl.type === "freetext") {
        const nextText = latestText.trim() || "Text Note";
        if (nextText !== latestHl.text_content) {
          updates.text_content = nextText;
        }
      }
      if (Object.keys(updates).length > 0) {
        void latestUpdate(latestHl.id, updates);
      }
    };
  }, []);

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

  const quoteDir = detectTextDirection(highlight.text_content);
  const isTextMarkup =
    highlight.type === "highlight" ||
    highlight.type === "underline" ||
    highlight.type === "strikeout";

  const popupWidth = 368;
  const left = Math.max(
    16,
    Math.min(
      typeof window !== "undefined"
        ? window.innerWidth - popupWidth - 16
        : 600,
      anchor.x - popupWidth / 2
    )
  );
  const estimatedHeight = 320;
  const placeBelow = anchor.y < estimatedHeight + 70;
  const top = placeBelow
    ? Math.min(
        (typeof window !== "undefined" ? window.innerHeight : 800) -
          estimatedHeight -
          16,
        anchor.y + 20
      )
    : Math.max(88, anchor.y - estimatedHeight);

  const commitNoteAndText = async () => {
    const trimmedNote = noteDraft.trim();
    const updates: { note?: string | null; text_content?: string } = {};

    if (trimmedNote !== (highlight.note ?? "")) {
      updates.note = trimmedNote || null;
    }
    if (highlight.type === "freetext") {
      const nextText = freeTextDraft.trim() || "Text Note";
      if (nextText !== highlight.text_content) {
        updates.text_content = nextText;
      }
    }
    if (Object.keys(updates).length > 0) {
      await onUpdate(highlight.id, updates);
    }
  };

  const TypeBadgeIcon =
    highlight.type === "underline"
      ? Underline
      : highlight.type === "strikeout"
      ? Strikethrough
      : highlight.type === "note"
      ? StickyNote
      : highlight.type === "freetext"
      ? Type
      : highlight.type === "ink"
      ? PenTool
      : Highlighter;

  return (
    <div
      style={{ left: `${left}px`, top: `${top}px`, width: `${popupWidth}px` }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 rounded-xl border border-[#E4E3DE] bg-white p-3.5 text-[#37352F] shadow-[0_14px_34px_rgba(15,15,15,0.12)] dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#D4D4D4] dark:shadow-[0_16px_38px_rgba(0,0,0,0.60)]"
    >
      {/* Top Row: Type / Markup Switcher + Page Badge + Delete + Close */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {isTextMarkup ? (
            <div className="flex items-center gap-0.5 rounded-lg bg-[#F2F1EE] p-0.5 dark:bg-[#1F1F1F]">
              {MARKUP_TYPES.map((m) => {
                const MIcon = m.icon;
                const active = highlight.type === m.type;
                return (
                  <button
                    key={m.type}
                    type="button"
                    title={t(m.labelKey, m.fallback)}
                    onClick={() => onUpdate(highlight.id, { type: m.type })}
                    className={`rounded-md p-1 transition ${
                      active
                        ? "bg-white text-[#37352F] shadow-sm dark:bg-[#333333] dark:text-[#EFEFEF]"
                        : "text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-[#E0DFDC]"
                    }`}
                  >
                    <MIcon className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md bg-[#F2F1EE] px-2 py-1 text-[11px] font-semibold text-[#37352F] dark:bg-[#1F1F1F] dark:text-[#D4D4D4]">
              <TypeBadgeIcon className="h-3.5 w-3.5 text-[#5E7D6C] dark:text-[#8DC3A7]" />
              <span>
                {t(`toolbar.${highlight.type}`, highlight.type)}
              </span>
            </span>
          )}

          <span className="rounded bg-[#EFEEE9] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#787774] dark:bg-[#1F1F1F] dark:text-[#9B9A97]">
            {t("inspector.pageBadge", { page: highlight.page_number })}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            title={t("inspector.deleteAnnotation")}
            onClick={() => {
              deletedRef.current = true;
              void onDelete(highlight.id);
            }}
            className="rounded-md p-1.5 text-[#918F8A] transition hover:bg-[#FDEBEC] hover:text-[#9E3F4B] dark:hover:bg-[#42252A] dark:hover:text-[#E69FA8]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title={t("popover.cancel")}
            onClick={async () => {
              await commitNoteAndText();
              onClose();
            }}
            className="rounded-md p-1.5 text-[#918F8A] transition hover:bg-[#EFECE6] hover:text-[#37352F] dark:hover:bg-[#333333] dark:hover:text-[#E0DFDC]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Color Swatches */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {allSwatches.map((swatch) => {
          const isCurrent =
            highlight.color.toLowerCase() === swatch.hex.toLowerCase();
          return (
            <button
              key={swatch.hex}
              type="button"
              title={swatch.label}
              onClick={() => onUpdate(highlight.id, { color: swatch.hex })}
              style={{ backgroundColor: swatch.hex }}
              className={`flex h-[18px] w-[18px] items-center justify-center rounded-full border border-[#37352F]/15 transition hover:scale-110 dark:border-white/20 ${
                isCurrent
                  ? "ring-2 ring-[#37352F] ring-offset-1 ring-offset-white scale-110 dark:ring-[#D4D4D4] dark:ring-offset-[#262626]"
                  : ""
              }`}
            >
              {isCurrent && (
                <Check className="h-2.5 w-2.5 text-[#37352F] stroke-[2.5]" />
              )}
            </button>
          );
        })}

        <input
          ref={colorPickerRef}
          type="color"
          value={draftCustomHex}
          onChange={(e) => {
            const next = e.target.value;
            setDraftCustomHex(next);
            const added = addCustomColor(next);
            void onUpdate(highlight.id, { color: added });
          }}
          className="sr-only"
        />
        <button
          type="button"
          onClick={() => colorPickerRef.current?.click()}
          title={t("popover.addCustomColor", "Add custom highlight color")}
          className="flex h-[18px] w-[18px] items-center justify-center rounded-full border border-dashed border-[#A3A19C] bg-[#F7F6F3] text-[#787774] transition hover:scale-110 dark:border-[#5C5C5C] dark:bg-[#1F1F1F] dark:text-[#9B9A97]"
        >
          <Plus className="h-2.5 w-2.5" />
        </button>
      </div>

      {/* Quote Preview OR Editable FreeText Box Content */}
      {highlight.type === "freetext" ? (
        <div className="mt-2.5 space-y-1.5">
          <textarea
            rows={2}
            dir="auto"
            value={freeTextDraft}
            onChange={(e) => setFreeTextDraft(e.target.value)}
            onBlur={commitNoteAndText}
            placeholder={t("popover.freeTextPlaceholder", "Enter PDF text...")}
            className="w-full rounded-lg border border-[#E4E3DE] bg-[#F7F6F3] px-2.5 py-1.5 text-xs text-[#37352F] focus:border-[#C7C5BF] focus:bg-white focus:outline-none dark:border-[#373737] dark:bg-[#1F1F1F] dark:text-[#D4D4D4]"
          />
          <div className="flex items-center gap-1 text-[10px] text-[#787774] dark:text-[#9B9A97]">
            <span>{t("toolbar.fontSize", "Size")}:</span>
            {[11, 13, 16, 20].map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => onUpdate(highlight.id, { fontSize: sz })}
                className={`rounded px-1.5 py-0.5 font-mono font-semibold ${
                  (highlight.fontSize ?? 13) === sz
                    ? "bg-[#37352F] text-white dark:bg-[#D4D4D4] dark:text-[#191919]"
                    : "bg-[#EFECE6] text-[#5A5852] dark:bg-[#1F1F1F] dark:text-[#9B9A97]"
                }`}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>
      ) : (
        isTextMarkup && (
          <div
            dir={quoteDir}
            style={{ borderInlineStartColor: highlight.color }}
            className={`mt-2.5 line-clamp-2 rounded-md border-s-[3px] bg-[#F7F6F3] px-2.5 py-1.5 text-xs text-[#5A5852] dark:bg-[#1F1F1F] dark:text-[#B4B3AF] ${
              quoteDir === "rtl"
                ? "font-arabic leading-[1.85] text-right"
                : "font-sans leading-relaxed text-left"
            }`}
          >
            “{highlight.text_content}”
          </div>
        )
      )}

      {/* Single Researcher Note Field */}
      <div className="mt-2.5">
        <textarea
          rows={2}
          dir="auto"
          value={noteDraft}
          onChange={(e) => setNoteDraft(e.target.value)}
          onBlur={commitNoteAndText}
          placeholder={t("popover.notePlaceholder")}
          className="w-full rounded-lg border border-[#E4E3DE] bg-[#F7F6F3] px-2.5 py-1.5 text-xs leading-relaxed text-[#37352F] placeholder:text-[#A3A19C] focus:border-[#C7C5BF] focus:bg-white focus:outline-none dark:border-[#373737] dark:bg-[#1F1F1F] dark:text-[#D4D4D4] dark:placeholder:text-[#6B6B6B]"
        />
      </div>

      {/* Hierarchical Main -> Sub Tag Picker */}
      <div className="mt-2">
        <TagDropdownSelect
          compact
          selectedTags={highlight.tags.map((tItem) => tItem.name)}
          onChange={(nextTags) =>
            onUpdate(highlight.id, { tagNames: nextTags })
          }
          placeholder={t("popover.selectTagsDropdown", "Select Main › Sub tag...")}
        />
      </div>

      {/* Done / Save Row */}
      <div className="mt-2.5 flex justify-end gap-1.5">
        <button
          type="button"
          onClick={async () => {
            await commitNoteAndText();
            onClose();
          }}
          className="inline-flex items-center gap-1 rounded-md bg-[#37352F] px-3 py-1 text-xs font-medium text-white transition hover:bg-[#2A2823] dark:bg-[#D4D4D4] dark:text-[#191919] dark:hover:bg-white"
        >
          <Check className="h-3 w-3" />
          <span>{t("popover.done", "Done")}</span>
        </button>
      </div>
    </div>
  );
};
