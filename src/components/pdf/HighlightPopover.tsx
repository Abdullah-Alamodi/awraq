import React, { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  Highlighter,
  MessageSquare,
  Plus,
  StickyNote,
  Strikethrough,
  Type,
  Underline,
  X,
} from "lucide-react";
import type {
  AnnotationType,
  HighlightColor,
  NormalizedRect,
} from "../../services/annotationTypes";
import { detectTextDirection } from "../../services/arabicTextUtils";
import {
  DEFAULT_HIGHLIGHT_COLORS,
  useAppStore,
  type ColorSwatchOption,
} from "../../store/useAppStore";
import { TagDropdownSelect } from "../ui/TagDropdownSelect";

export { DEFAULT_HIGHLIGHT_COLORS as HIGHLIGHT_COLORS };

export interface PendingSelection {
  pageNumber: number;
  type: AnnotationType;
  textContent: string;
  prefixContext: string;
  suffixContext: string;
  rects: NormalizedRect[];
  anchorX: number;
  anchorY: number;
}

interface HighlightPopoverProps {
  selection: PendingSelection;
  selectedColor: HighlightColor;
  onColorChange: (color: HighlightColor) => void;
  onSave: (payload: {
    type: AnnotationType;
    textContent: string;
    color: HighlightColor;
    note: string;
    tagNames: string[];
  }) => Promise<void>;
  onCancel: () => void;
}

export const HighlightPopover: React.FC<HighlightPopoverProps> = ({
  selection,
  selectedColor,
  onColorChange,
  onSave,
  onCancel,
}) => {
  const { t } = useTranslation();
  const customColors = useAppStore((s) => s.customColors);
  const addCustomColor = useAppStore((s) => s.addCustomColor);

  const isPlacedAnnotation =
    selection.type === "note" || selection.type === "freetext";

  const [draftType, setDraftType] = useState<AnnotationType>(selection.type);
  const [freeTextBody, setFreeTextBody] = useState(
    selection.type === "freetext" ? selection.textContent : ""
  );
  const [note, setNote] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(isPlacedAnnotation);
  const [focusSection, setFocusSection] = useState<"note" | "tag">("note");
  const [saving, setSaving] = useState(false);
  const [draftCustomHex, setDraftCustomHex] = useState("#CDE0CA");
  const colorPickerInputRef = useRef<HTMLInputElement | null>(null);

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

  const quoteDirection = useMemo(
    () => detectTextDirection(selection.textContent),
    [selection.textContent]
  );

  const quickApply = async (
    targetType: AnnotationType,
    targetColor: HighlightColor
  ) => {
    setSaving(true);
    await onSave({
      type: targetType,
      textContent: selection.textContent,
      color: targetColor,
      note: "",
      tagNames: [],
    });
    setSaving(false);
  };

  const handleQuickColorClick = async (color: HighlightColor) => {
    onColorChange(color);
    if (!expanded && !isPlacedAnnotation) {
      await quickApply(draftType, color);
    }
  };

  const handleMarkupAction = async (type: "highlight" | "underline" | "strikeout") => {
    if (draftType === type && !expanded) {
      await quickApply(type, selectedColor);
    } else {
      setDraftType(type);
    }
  };

  const handleAddCustomColorCommit = (hexValue: string) => {
    const addedHex = addCustomColor(hexValue);
    onColorChange(addedHex);
  };

  const handleFullSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const finalText =
      draftType === "freetext"
        ? freeTextBody.trim() || "Text Note"
        : draftType === "note"
        ? note.trim().slice(0, 80) || "Sticky Note"
        : selection.textContent;

    await onSave({
      type: draftType,
      textContent: finalText,
      color: selectedColor,
      note,
      tagNames: tags,
    });
    setSaving(false);
  };

  const winWidth = typeof window !== "undefined" ? window.innerWidth : 1200;
  const winHeight = typeof window !== "undefined" ? window.innerHeight : 800;

  // Compact Notion Selection Bar (selection-only mode)
  if (!expanded && !isPlacedAnnotation) {
    const barEstWidth = 440;
    const left = Math.max(
      12,
      Math.min(winWidth - barEstWidth - 12, selection.anchorX - barEstWidth / 2)
    );
    const placeBelow = selection.anchorY < 105;
    const top = placeBelow
      ? Math.min(winHeight - 60, selection.anchorY + 18)
      : Math.max(52, selection.anchorY - 48);

    return (
      <div
        style={{ left: `${left}px`, top: `${top}px` }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="fixed z-50 flex max-w-[95vw] items-center gap-0.5 rounded-lg border border-[#E4E3DE] bg-white px-1.5 py-1 text-xs text-[#37352F] shadow-[0_10px_26px_rgba(15,15,15,0.10),0_2px_6px_rgba(15,15,15,0.05)] dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#D4D4D4] dark:shadow-[0_12px_28px_rgba(0,0,0,0.50)]"
      >
        <button
          type="button"
          disabled={saving}
          onClick={() => handleMarkupAction("highlight")}
          title={t("popover.quickHighlight", "Highlight")}
          className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition ${
            draftType === "highlight"
              ? "bg-[#EFECE6] text-[#37352F] font-semibold dark:bg-[#353535] dark:text-[#EFEFEF]"
              : "text-[#5A5852] hover:bg-[#F3F2EE] dark:text-[#B4B3AF] dark:hover:bg-[#303030]"
          }`}
        >
          <Highlighter className="h-3.5 w-3.5" />
          <span>{t("toolbar.highlight", "Highlight")}</span>
        </button>

        <button
          type="button"
          disabled={saving}
          onClick={() => handleMarkupAction("underline")}
          title={t("toolbar.underline", "Underline")}
          className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-xs font-semibold transition ${
            draftType === "underline"
              ? "bg-[#EFECE6] text-[#37352F] dark:bg-[#353535] dark:text-[#EFEFEF]"
              : "text-[#5A5852] hover:bg-[#F3F2EE] dark:text-[#B4B3AF] dark:hover:bg-[#303030]"
          }`}
        >
          <Underline className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          disabled={saving}
          onClick={() => handleMarkupAction("strikeout")}
          title={t("toolbar.strikeout", "Strikeout")}
          className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-xs font-semibold transition ${
            draftType === "strikeout"
              ? "bg-[#EFECE6] text-[#37352F] dark:bg-[#353535] dark:text-[#EFEFEF]"
              : "text-[#5A5852] hover:bg-[#F3F2EE] dark:text-[#B4B3AF] dark:hover:bg-[#303030]"
          }`}
        >
          <Strikethrough className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-4 w-px bg-[#EAE9E4] dark:bg-[#3A3A3A]" />

        <div className="flex items-center gap-1.5 px-1">
          {allSwatches.slice(0, 6).map((swatch) => {
            const isSelected =
              selectedColor.toLowerCase() === swatch.hex.toLowerCase();
            return (
              <button
                key={swatch.hex}
                type="button"
                disabled={saving}
                title={`${t("popover.quickHighlight")} (${swatch.label})`}
                onClick={() => handleQuickColorClick(swatch.hex)}
                style={{ backgroundColor: swatch.hex }}
                className={`h-3.5 w-3.5 rounded-full border border-[#37352F]/15 transition-transform hover:scale-125 dark:border-white/20 ${
                  isSelected
                    ? "ring-2 ring-[#37352F] ring-offset-1 ring-offset-white scale-110 dark:ring-[#D4D4D4] dark:ring-offset-[#262626]"
                    : ""
                }`}
              />
            );
          })}

          <input
            ref={colorPickerInputRef}
            type="color"
            value={draftCustomHex}
            onChange={(e) => {
              const nextHex = e.target.value;
              setDraftCustomHex(nextHex);
              handleAddCustomColorCommit(nextHex);
            }}
            className="sr-only"
          />
          <button
            type="button"
            onClick={() => colorPickerInputRef.current?.click()}
            title={t("popover.addCustomColor", "Add custom highlight color")}
            className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-dashed border-[#A3A19C] text-[#787774] transition hover:border-[#37352F] hover:text-[#37352F] dark:border-[#6B6B6B] dark:text-[#9B9A97] dark:hover:border-[#D4D4D4]"
          >
            <Plus className="h-2.5 w-2.5" />
          </button>
        </div>

        <div className="mx-1 h-4 w-px bg-[#EAE9E4] dark:bg-[#3A3A3A]" />

        <button
          type="button"
          onClick={() => {
            setFocusSection("note");
            setExpanded(true);
          }}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[#37352F] transition hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#303030]"
        >
          <MessageSquare className="h-3.5 w-3.5 text-[#787774] dark:text-[#9B9A97]" />
          <span>{t("popover.commentAction", "Comment")}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setFocusSection("tag");
            setExpanded(true);
          }}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[#37352F] transition hover:bg-[#F3F2EE] dark:text-[#D4D4D4] dark:hover:bg-[#303030]"
        >
          <span className="font-semibold text-[#787774] dark:text-[#9B9A97]">
            #
          </span>
          <span>{t("popover.tagAction", "Tag")}</span>
        </button>
      </div>
    );
  }

  // Expanded Note + Hierarchical Tags Popover (or Sticky Note / FreeText placement)
  const popoverWidth = 376;
  const left = Math.max(
    16,
    Math.min(winWidth - popoverWidth - 16, selection.anchorX - popoverWidth / 2)
  );
  const estimatedHeight = 320;
  const placeBelow = selection.anchorY < estimatedHeight + 80;
  const top = placeBelow
    ? Math.min(winHeight - estimatedHeight - 16, selection.anchorY + 24)
    : Math.max(58, selection.anchorY - estimatedHeight);

  const isTextMarkup =
    draftType === "highlight" ||
    draftType === "underline" ||
    draftType === "strikeout";

  return (
    <div
      style={{ left: `${left}px`, top: `${top}px`, width: `${popoverWidth}px` }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 rounded-xl border border-[#E4E3DE] bg-white p-3.5 text-[#37352F] shadow-[0_14px_34px_rgba(15,15,15,0.12)] transition-all duration-150 dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#D4D4D4] dark:shadow-[0_16px_38px_rgba(0,0,0,0.60)]"
    >
      {/* Header Row: Colors + Markup Type Switcher + Close */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {allSwatches.map((swatch) => {
            const isSelected =
              selectedColor.toLowerCase() === swatch.hex.toLowerCase();
            return (
              <button
                key={swatch.hex}
                type="button"
                disabled={saving}
                title={swatch.label}
                onClick={() => onColorChange(swatch.hex)}
                style={{ backgroundColor: swatch.hex }}
                className={`flex h-[18px] w-[18px] items-center justify-center rounded-full border border-[#37352F]/15 transition-transform hover:scale-110 dark:border-white/20 ${
                  isSelected
                    ? "ring-2 ring-[#37352F] ring-offset-1 ring-offset-white scale-110 dark:ring-[#D4D4D4] dark:ring-offset-[#262626]"
                    : ""
                }`}
              >
                {isSelected && (
                  <Check className="h-2.5 w-2.5 text-[#37352F] stroke-[2.5]" />
                )}
              </button>
            );
          })}

          <div className="relative inline-flex items-center">
            <input
              ref={colorPickerInputRef}
              type="color"
              value={draftCustomHex}
              onChange={(e) => {
                const nextHex = e.target.value;
                setDraftCustomHex(nextHex);
                handleAddCustomColorCommit(nextHex);
              }}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => colorPickerInputRef.current?.click()}
              title={t("popover.addCustomColor", "Add custom highlight color")}
              className="flex h-[18px] w-[18px] items-center justify-center rounded-full border border-dashed border-[#A3A19C] bg-[#F7F6F3] text-[#787774] transition hover:scale-110 hover:border-[#37352F] dark:border-[#5C5C5C] dark:bg-[#1F1F1F] dark:text-[#9B9A97]"
            >
              <Plus className="h-2.5 w-2.5" />
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onCancel}
          title={t("popover.cancel")}
          className="rounded-md p-1 text-[#918F8A] transition hover:bg-[#EFECE6] hover:text-[#37352F] dark:hover:bg-[#333333] dark:hover:text-[#E0DFDC]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Markup Style Switcher (Highlight / Underline / StrikeOut) OR Placed Badge */}
      <div className="mt-2.5 flex items-center justify-between gap-2">
        {isTextMarkup ? (
          <div className="inline-flex items-center gap-0.5 rounded-lg bg-[#F2F1EE] p-0.5 dark:bg-[#1F1F1F]">
            {(
              [
                {
                  type: "highlight",
                  icon: Highlighter,
                  label: t("toolbar.highlight", "Highlight"),
                },
                {
                  type: "underline",
                  icon: Underline,
                  label: t("toolbar.underline", "Underline"),
                },
                {
                  type: "strikeout",
                  icon: Strikethrough,
                  label: t("toolbar.strikeout", "Strikeout"),
                },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = draftType === opt.type;
              return (
                <button
                  key={opt.type}
                  type="button"
                  onClick={() => setDraftType(opt.type)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                    active
                      ? "bg-white text-[#37352F] font-semibold shadow-sm dark:bg-[#333333] dark:text-[#EFEFEF]"
                      : "text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-[#E0DFDC]"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 rounded-md bg-[#F2F1EE] px-2 py-1 text-[11px] font-semibold text-[#37352F] dark:bg-[#1F1F1F] dark:text-[#D4D4D4]">
            {draftType === "note" ? (
              <StickyNote className="h-3.5 w-3.5 text-[#5E7D6C] dark:text-[#8DC3A7]" />
            ) : (
              <Type className="h-3.5 w-3.5 text-[#5E7D6C] dark:text-[#8DC3A7]" />
            )}
            <span>
              {draftType === "note"
                ? t("toolbar.note", "Sticky Note")
                : t("toolbar.freetext", "Add Text")}
            </span>
          </div>
        )}
      </div>

      {/* Quote Snippet Preview */}
      {isTextMarkup && (
        <div
          dir={quoteDirection}
          style={{ borderInlineStartColor: selectedColor }}
          className={`mt-2.5 line-clamp-2 rounded-md border-s-[3px] bg-[#F7F6F3] px-2.5 py-1.5 text-xs text-[#5A5852] dark:bg-[#1F1F1F] dark:text-[#B4B3AF] ${
            quoteDirection === "rtl"
              ? "font-arabic leading-[1.85] text-right"
              : "font-sans leading-relaxed text-left"
          }`}
        >
          “{selection.textContent}”
        </div>
      )}

      {/* Note, FreeText Body & Hierarchical Main -> Sub Tag Selector */}
      <form onSubmit={handleFullSave} className="mt-2.5 space-y-2.5">
        {draftType === "freetext" && (
          <textarea
            rows={2}
            autoFocus
            dir="auto"
            value={freeTextBody}
            onChange={(e) => setFreeTextBody(e.target.value)}
            placeholder={t(
              "popover.freeTextPlaceholder",
              "Enter text to place directly on PDF..."
            )}
            className="w-full rounded-lg border border-[#E4E3DE] bg-[#F7F6F3] px-2.5 py-1.5 text-xs leading-relaxed text-[#37352F] placeholder:text-[#A3A19C] focus:border-[#C7C5BF] focus:bg-white focus:outline-none dark:border-[#373737] dark:bg-[#1F1F1F] dark:text-[#D4D4D4] dark:placeholder:text-[#6B6B6B]"
          />
        )}

        <textarea
          rows={2}
          autoFocus={draftType !== "freetext" && focusSection === "note"}
          dir="auto"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("popover.notePlaceholder")}
          className="w-full rounded-lg border border-[#E4E3DE] bg-[#F7F6F3] px-2.5 py-1.5 text-xs leading-relaxed text-[#37352F] placeholder:text-[#A3A19C] focus:border-[#C7C5BF] focus:bg-white focus:outline-none dark:border-[#373737] dark:bg-[#1F1F1F] dark:text-[#D4D4D4] dark:placeholder:text-[#6B6B6B]"
        />

        <div
          className={
            focusSection === "tag"
              ? "rounded-lg ring-1 ring-[#448361]/40 dark:ring-[#67A885]/40"
              : ""
          }
        >
          <TagDropdownSelect
            selectedTags={tags}
            onChange={setTags}
            placeholder={t(
              "popover.selectTagsDropdown",
              "Select Main › Sub tag..."
            )}
          />
        </div>

        <div className="flex items-center justify-end gap-1.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md px-2.5 py-1 text-xs font-medium text-[#787774] transition hover:bg-[#EFECE6] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-[#333333]"
          >
            {t("popover.cancel")}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3 py-1 text-xs font-medium text-white transition hover:bg-[#2A2823] disabled:opacity-50 dark:bg-[#D4D4D4] dark:text-[#191919] dark:hover:bg-white"
          >
            <Check className="h-3 w-3" />
            <span>{t("popover.saveHighlight")}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
