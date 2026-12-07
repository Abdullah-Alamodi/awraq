import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
} from "pdf-lib";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import type * as pdfjsLib from "pdfjs-dist";
import {
  dedupeTags,
  formatTagPath,
  generateId,
  isTauriRuntime,
  isWritableDiskPath,
  parseTagPath,
  type AnnotationType,
  type HighlightColor,
  type HighlightRecord,
  type NormalizedPoint,
  type NormalizedRect,
  type PaperRecord,
  type TagRecord,
} from "./annotationTypes";
import {
  containsArabicText,
  normalizeExtractedPdfText,
} from "./arabicTextUtils";
import { cachePdfBinary, loadPaperBinary } from "./pdfManager";

const MANAGED_PDF_SUBTYPES = new Set([
  "Highlight",
  "Underline",
  "StrikeOut",
  "Text",
  "FreeText",
  "Ink",
]);

const GENERIC_PDF_SUBJECTS = new Set([
  "highlight",
  "highlight text",
  "text highlight",
  "underline",
  "underline text",
  "strikeout",
  "strikeout text",
  "strikethrough",
  "cross-out",
  "squiggly",
  "squiggly underline",
  "sticky note",
  "note",
  "text",
  "freetext",
  "free text",
  "text box",
  "pop-up note",
  "popup note",
  "callout",
  "typewriter",
  "comment",
  "pencil",
  "pencil drawing",
  "freehand",
  "ink",
  "ink annotation",
  "drawing",
  "caret",
]);

interface AwraqMetadataPayload {
  v: number;
  id: string;
  type: AnnotationType;
  quote: string;
  note: string | null;
  tags: { main: string; sub: string | null }[];
  prefix: string | null;
  suffix: string | null;
  fontSize?: number;
  strokeWidth?: number;
  createdAt: string;
}

/**
 * Converts a hex color string (#rrggbb or #rgb) to RGB [r, g, b] in 0.0 - 1.0.
 */
export function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return [r, g, b];
  }
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [
    Number.isFinite(r) ? r : 1,
    Number.isFinite(g) ? g : 0.85,
    Number.isFinite(b) ? b : 0.2,
  ];
}

function rgbArrayToHex(nums: number[]): HighlightColor {
  if (nums.length < 3) return "#fde047";
  const scale = nums[0] > 1 || nums[1] > 1 || nums[2] > 1 ? 1 : 255;
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * scale)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(nums[0])}${toHex(nums[1])}${toHex(nums[2])}`;
}

function formatPdfDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const yr = d.getUTCFullYear();
  const mo = pad(d.getUTCMonth() + 1);
  const da = pad(d.getUTCDate());
  const hr = pad(d.getUTCHours());
  const mi = pad(d.getUTCMinutes());
  const se = pad(d.getUTCSeconds());
  return `D:${yr}${mo}${da}${hr}${mi}${se}Z`;
}

function parsePdfDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.match(
    /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/
  );
  if (!m) return null;
  const yr = Number(m[1]);
  const mo = Number(m[2] ?? "01") - 1;
  const da = Number(m[3] ?? "01");
  const hr = Number(m[4] ?? "00");
  const mi = Number(m[5] ?? "00");
  const se = Number(m[6] ?? "00");
  const d = new Date(Date.UTC(yr, mo, da, hr, mi, se));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function decodePdfText(obj: unknown): string {
  if (!obj) return "";
  if (obj instanceof PDFHexString || obj instanceof PDFString) {
    try {
      return obj.decodeText();
    } catch {
      return obj.asString();
    }
  }
  if (typeof obj === "string") return obj;
  return "";
}

function stripRichContentsHtml(rcRaw: string): string {
  const trimmed = (rcRaw || "").trim();
  if (!trimmed) return "";
  return trimmed
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function readAnnotationContentsOrRc(
  dict: PDFDict,
  context: PDFDocument["context"]
): string {
  const contentsKey = PDFName.of("Contents");
  const rcKey = PDFName.of("RC");
  const popupKey = PDFName.of("Popup");

  const directContents = decodePdfText(context.lookup(dict.get(contentsKey))).trim();
  if (directContents) return directContents;

  const directRc = stripRichContentsHtml(decodePdfText(context.lookup(dict.get(rcKey))));
  if (directRc) return directRc;

  const popupVal = context.lookup(dict.get(popupKey));
  if (popupVal instanceof PDFDict) {
    const popupContents = decodePdfText(
      context.lookup(popupVal.get(contentsKey))
    ).trim();
    if (popupContents) return popupContents;

    const popupRc = stripRichContentsHtml(
      decodePdfText(context.lookup(popupVal.get(rcKey)))
    );
    if (popupRc) return popupRc;
  }

  return "";
}

function pdfRefKey(ref: PDFRef): string {
  return `${ref.objectNumber}:${ref.generationNumber}`;
}

function readPdfNumberArray(
  pdfDoc: PDFDocument,
  val: unknown
): number[] | null {
  const arr =
    val instanceof PDFArray
      ? val
      : val instanceof PDFRef
      ? pdfDoc.context.lookup(val)
      : null;
  if (!(arr instanceof PDFArray)) return null;
  const nums: number[] = [];
  for (let i = 0; i < arr.size(); i++) {
    const item = pdfDoc.context.lookup(arr.get(i));
    if (item instanceof PDFNumber) {
      nums.push(item.asNumber());
    }
  }
  return nums;
}

/**
 * Formats annotation `/Contents` so Adobe Acrobat, Xodo, and Firefox render clean
 * researcher notes & hierarchical tags without polluting FreeText box contents.
 */
export function formatPdfContents(hl: HighlightRecord): string {
  if (hl.type === "freetext") {
    return hl.text_content || "";
  }
  const noteText = hl.note?.trim() ?? "";
  const tagLine =
    hl.tags && hl.tags.length > 0
      ? `[Tags: ${hl.tags.map((t) => `#${t.name}`).join(", ")}]`
      : "";

  if (noteText && tagLine) {
    return `${noteText}\n\n${tagLine}`;
  }
  if (noteText) {
    return noteText;
  }
  return tagLine;
}

/**
 * Splits a formatted `/Contents` string back into single note + hierarchical tags.
 */
export function parsePdfContents(raw: string): {
  note: string;
  tags: TagRecord[];
} {
  const trimmed = (raw || "").trim();
  if (!trimmed) {
    return { note: "", tags: [] };
  }

  const tagBlockRegex = /^(?:([\s\S]*?)\r?\n\r?\n)?\[Tags:\s*([^\]]+)\]\s*$/;
  const match = tagBlockRegex.exec(trimmed);
  if (match) {
    const notePart = (match[1] ?? "").trim();
    const rawTags = match[2]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      note: notePart,
      tags: dedupeTags(rawTags),
    };
  }

  return {
    note: trimmed,
    tags: [],
  };
}

function parseSubjectTags(subjRaw: string): TagRecord[] {
  const trimmed = subjRaw.trim();
  if (!trimmed) return [];
  const parts = trimmed
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !GENERIC_PDF_SUBJECTS.has(s.toLowerCase()));
  return dedupeTags(parts);
}

function buildAwraqPayload(hl: HighlightRecord): AwraqMetadataPayload {
  return {
    v: 1,
    id: hl.id,
    type: hl.type,
    quote: hl.text_content,
    note: hl.note ?? null,
    tags: hl.tags.map((t) => ({ main: t.main, sub: t.sub })),
    prefix: hl.prefix_context ?? null,
    suffix: hl.suffix_context ?? null,
    ...(hl.fontSize !== undefined ? { fontSize: hl.fontSize } : {}),
    ...(hl.strokeWidth !== undefined ? { strokeWidth: hl.strokeWidth } : {}),
    createdAt: hl.created_at,
  };
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

function getPageBox(page: ReturnType<PDFDocument["getPage"]>): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const crop = page.getCropBox();
  if (crop && crop.width > 0 && crop.height > 0) {
    return crop;
  }
  const media = page.getMediaBox();
  if (media && media.width > 0 && media.height > 0) {
    return media;
  }
  const size = page.getSize();
  return { x: 0, y: 0, width: size.width, height: size.height };
}

/**
 * Embeds all Awraq annotations into a PDF binary buffer using standard ISO 32000-1
 * annotation dictionaries (`/Highlight`, `/Underline`, `/StrikeOut`, `/Text`,
 * `/FreeText`, `/Ink`) and cleanly replaces previously embedded managed annotations
 * so repeated saves never create duplicates and deletions persist natively.
 */
export async function embedAnnotationsInPdf(
  rawPdfBytes: Uint8Array,
  highlights: HighlightRecord[],
  paperMeta?: { title?: string; authors?: string | null }
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(rawPdfBytes, {
    ignoreEncryption: true,
  });
  const context = pdfDoc.context;
  const pageCount = pdfDoc.getPageCount();

  if (paperMeta?.title?.trim()) {
    pdfDoc.setTitle(paperMeta.title.trim());
  }
  if (paperMeta?.authors !== undefined) {
    pdfDoc.setAuthor(paperMeta.authors?.trim() || "");
  }

  // Group annotations by 1-indexed page number
  const highlightsByPage = new Map<number, HighlightRecord[]>();
  for (const hl of highlights) {
    const list = highlightsByPage.get(hl.page_number) ?? [];
    list.push(hl);
    highlightsByPage.set(hl.page_number, list);
  }

  const annotsKey = PDFName.of("Annots");
  const subtypeKey = PDFName.of("Subtype");
  const awraqKey = PDFName.of("AwraqData");
  const nmKey = PDFName.of("NM");
  const parentKey = PDFName.of("Parent");

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = pdfDoc.getPage(pageNum - 1);
    const { x: boxX, y: boxY, width, height } = getPageBox(page);

    // 1. Inspect existing /Annots and preserve non-managed entries (/Link, /Widget, etc.)
    const preservedEntries: (PDFRef | PDFDict)[] = [];
    const existingAnnotsVal = page.node.get(annotsKey);
    let existingAnnotsArr: PDFArray | null = null;
    if (existingAnnotsVal instanceof PDFArray) {
      existingAnnotsArr = existingAnnotsVal;
    } else if (existingAnnotsVal instanceof PDFRef) {
      const looked = context.lookup(existingAnnotsVal);
      if (looked instanceof PDFArray) {
        existingAnnotsArr = looked;
      }
    }

    if (existingAnnotsArr) {
      const rawItems = existingAnnotsArr.asArray();
      const removedRefKeys = new Set<string>();

      const isManagedAnnotDict = (dict: PDFDict): boolean => {
        const subVal = context.lookup(dict.get(subtypeKey));
        const subName =
          subVal instanceof PDFName ? subVal.decodeText() : "";
        if (MANAGED_PDF_SUBTYPES.has(subName)) return true;
        if (dict.has(awraqKey)) return true;
        const nmStr = decodePdfText(context.lookup(dict.get(nmKey)));
        if (nmStr.startsWith("awraq-")) return true;
        return false;
      };

      for (const item of rawItems) {
        if (item instanceof PDFRef) {
          const looked = context.lookup(item);
          if (looked instanceof PDFDict && isManagedAnnotDict(looked)) {
            removedRefKeys.add(pdfRefKey(item));
          }
        }
      }

      for (const item of rawItems) {
        if (item instanceof PDFRef) {
          if (removedRefKeys.has(pdfRefKey(item))) continue;
          const looked = context.lookup(item);
          if (looked instanceof PDFDict) {
            const subVal = context.lookup(looked.get(subtypeKey));
            const subName =
              subVal instanceof PDFName ? subVal.decodeText() : "";
            if (subName === "Popup") {
              const pRef = looked.get(parentKey);
              if (pRef instanceof PDFRef && removedRefKeys.has(pdfRefKey(pRef))) {
                continue;
              }
            }
            const irtRef = looked.get(PDFName.of("IRT"));
            if (irtRef instanceof PDFRef && removedRefKeys.has(pdfRefKey(irtRef))) {
              continue;
            }
          }
          preservedEntries.push(item);
        } else if (item instanceof PDFDict) {
          if (!isManagedAnnotDict(item)) {
            preservedEntries.push(item);
          }
        }
      }
    }

    // 2. Build fresh ISO 32000-1 annotations for this page
    const pageHighlights = highlightsByPage.get(pageNum) ?? [];
    const newAnnotRefs: PDFRef[] = [];

    for (const hl of pageHighlights) {
      const [r, g, b] = hexToRgb01(hl.color || "#fde047");
      const contentsStr = formatPdfContents(hl);
      const subjStr = hl.tags.map((t) => t.name).join(", ");
      const createdDate = new Date(hl.created_at || Date.now());
      const validDate = Number.isNaN(createdDate.getTime())
        ? new Date()
        : createdDate;
      const pdfDateStr = formatPdfDate(validDate);
      const payloadJson = JSON.stringify(buildAwraqPayload(hl));

      const commonFields: Record<string, unknown> = {
        Type: "Annot",
        C: context.obj([r, g, b]),
        Contents: PDFHexString.fromText(contentsStr),
        T: PDFHexString.fromText(hl.author || "Awraq"),
        NM: PDFString.of(`awraq-${hl.id}`),
        M: PDFString.of(pdfDateStr),
        CreationDate: PDFString.of(pdfDateStr),
        AwraqData: PDFHexString.fromText(payloadJson),
        F: 4,
      };
      if (subjStr) {
        commonFields.Subj = PDFHexString.fromText(subjStr);
      }

      if (hl.type === "ink") {
        const strokes = hl.inkStrokes ?? [];
        if (strokes.length === 0) continue;

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        const inkListPdf: PDFArray[] = [];

        for (const stroke of strokes) {
          if (!stroke || stroke.length === 0) continue;
          const pts: number[] = [];
          for (const pt of stroke) {
            const px = boxX + clamp01(pt.x) * width;
            const py = boxY + (1 - clamp01(pt.y)) * height;
            pts.push(px, py);
            minX = Math.min(minX, px);
            maxX = Math.max(maxX, px);
            minY = Math.min(minY, py);
            maxY = Math.max(maxY, py);
          }
          if (pts.length >= 2) {
            inkListPdf.push(context.obj(pts));
          }
        }

        if (inkListPdf.length === 0 || !Number.isFinite(minX)) continue;
        const strokeWidth = hl.strokeWidth ?? 2.5;
        const pad = strokeWidth + 2;

        const annotDict = context.obj({
          ...commonFields,
          Subtype: "Ink",
          Rect: context.obj([
            Math.max(boxX, minX - pad),
            Math.max(boxY, minY - pad),
            Math.min(boxX + width, maxX + pad),
            Math.min(boxY + height, maxY + pad),
          ]),
          InkList: context.obj(inkListPdf),
          BS: context.obj({ W: strokeWidth, S: "S" }),
          CA: 0.9,
        });
        newAnnotRefs.push(context.register(annotDict));
        continue;
      }

      if (!hl.rects || hl.rects.length === 0) continue;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const quadPointsNums: number[] = [];

      for (const rect of hl.rects) {
        const x1 = boxX + clamp01(rect.x) * width;
        const x2 = boxX + clamp01(rect.x + rect.width) * width;
        const yTop = boxY + (1 - clamp01(rect.y)) * height;
        const yBottom = boxY + (1 - clamp01(rect.y + rect.height)) * height;

        const left = Math.min(x1, x2);
        const right = Math.max(x1, x2);
        const bottom = Math.min(yBottom, yTop);
        const top = Math.max(yBottom, yTop);

        minX = Math.min(minX, left);
        maxX = Math.max(maxX, right);
        minY = Math.min(minY, bottom);
        maxY = Math.max(maxY, top);

        quadPointsNums.push(left, top, right, top, left, bottom, right, bottom);
      }

      if (!Number.isFinite(minX) || !Number.isFinite(maxX)) continue;

      if (hl.type === "note") {
        const iconSize = 24;
        const left = Math.min(boxX + width - iconSize, Math.max(boxX, minX));
        const top = Math.max(boxY + iconSize, Math.min(boxY + height, maxY));
        const annotDict = context.obj({
          ...commonFields,
          Subtype: "Text",
          Rect: context.obj([left, top - iconSize, left + iconSize, top]),
          Name: "Comment",
          Open: PDFBool.False,
        });
        newAnnotRefs.push(context.register(annotDict));
        continue;
      }

      if (hl.type === "freetext") {
        const fontSize = hl.fontSize ?? 13;
        const rectLeft = Math.max(boxX, minX);
        const rectBottom = Math.max(boxY, minY);
        const rectRight = Math.max(rectLeft + 24, Math.min(boxX + width, maxX));
        const rectTop = Math.max(
          rectBottom + 18,
          Math.min(boxY + height, maxY)
        );
        const annotDict = context.obj({
          ...commonFields,
          Subtype: "FreeText",
          Rect: context.obj([rectLeft, rectBottom, rectRight, rectTop]),
          DA: PDFString.of(`/Helv ${fontSize} Tf 0.06 0.09 0.16 rg`),
          BS: context.obj({ W: 1 }),
        });
        newAnnotRefs.push(context.register(annotDict));
        continue;
      }

      // Text markup annotations: highlight, underline, strikeout
      const subtypeMap: Record<
        "highlight" | "underline" | "strikeout",
        string
      > = {
        highlight: "Highlight",
        underline: "Underline",
        strikeout: "StrikeOut",
      };
      const markupKind =
        hl.type === "underline" || hl.type === "strikeout"
          ? hl.type
          : "highlight";

      const annotDict = context.obj({
        ...commonFields,
        Subtype: subtypeMap[markupKind],
        Rect: context.obj([minX, minY, maxX, maxY]),
        QuadPoints: context.obj(quadPointsNums),
        CA: markupKind === "highlight" ? 0.75 : 1,
      });
      newAnnotRefs.push(context.register(annotDict));
    }

    const combined = [...preservedEntries, ...newAnnotRefs];
    if (combined.length === 0) {
      page.node.delete(annotsKey);
    } else {
      page.node.set(annotsKey, context.obj(combined));
    }
  }

  return await pdfDoc.save();
}

interface PageTextItemBox {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

async function extractPageTextBoxes(
  page: pdfjsLib.PDFPageProxy,
  box: { x: number; y: number; width: number; height: number }
): Promise<PageTextItemBox[]> {
  const textContent = await page.getTextContent();
  return textContent.items
    .filter(
      (it): it is typeof it & { str: string; transform: number[]; width: number; height: number } =>
        "str" in it && typeof it.str === "string" && it.str.length > 0
    )
    .map((it) => {
      const tx = it.transform[4] ?? 0;
      const ty = it.transform[5] ?? 0;
      const w = it.width || 0;
      const h =
        it.height || Math.hypot(it.transform[2] ?? 0, it.transform[3] ?? 0) || 10;
      const normX = (tx - box.x) / box.width;
      const normY = (box.y + box.height - (ty + h)) / box.height;
      const normW = w / box.width;
      const normH = h / box.height;
      return {
        str: it.str,
        x: normX,
        y: normY,
        width: normW,
        height: normH,
      };
    });
}

function matchOverlappingText(
  textItems: PageTextItemBox[],
  normRects: NormalizedRect[]
): string {
  const overlapping = textItems.filter((item) => {
    const itemRight = item.x + item.width;
    const itemBottom = item.y + item.height;
    const itemMidX = item.x + item.width / 2;

    return normRects.some((r) => {
      const rRight = r.x + r.width;
      const rBottom = r.y + r.height;
      const overlapY =
        Math.min(itemBottom, rBottom) - Math.max(item.y, r.y);
      if (overlapY < Math.max(item.height, 0.001) * 0.35) {
        return false;
      }
      const overlapX = Math.min(itemRight, rRight) - Math.max(item.x, r.x);
      return (
        overlapX > 0 ||
        (itemMidX >= r.x - 0.002 && itemMidX <= rRight + 0.002)
      );
    });
  });

  if (overlapping.length === 0) return "";

  interface VisualLine {
    y: number;
    height: number;
    items: PageTextItemBox[];
  }
  const lines: VisualLine[] = [];

  for (const item of overlapping) {
    const target = lines.find(
      (line) =>
        Math.abs(line.y - item.y) <= Math.max(line.height, item.height) * 0.55
    );
    if (target) {
      target.items.push(item);
      target.y = (target.y + item.y) / 2;
      target.height = Math.max(target.height, item.height);
    } else {
      lines.push({ y: item.y, height: item.height, items: [item] });
    }
  }

  lines.sort((a, b) => a.y - b.y);

  const lineStrings: string[] = [];
  for (const line of lines) {
    let arabicCount = 0;
    let latinCount = 0;
    for (const it of line.items) {
      const arMatches = it.str.match(
        /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g
      );
      const latMatches = it.str.match(/[A-Za-z]/g);
      arabicCount += arMatches ? arMatches.length : 0;
      latinCount += latMatches ? latMatches.length : 0;
    }

    const isRtl =
      arabicCount > latinCount &&
      line.items.some((it) => containsArabicText(it.str));

    const sortedItems = [...line.items].sort((a, b) =>
      isRtl ? b.x - a.x : a.x - b.x
    );

    let lineAcc = "";
    let prev: PageTextItemBox | null = null;
    for (const item of sortedItems) {
      if (!prev) {
        lineAcc = item.str;
        prev = item;
        continue;
      }
      const gap = isRtl
        ? prev.x - (item.x + item.width)
        : item.x - (prev.x + prev.width);
      const avgCharW = Math.max(
        prev.width / Math.max(prev.str.length, 1),
        item.width / Math.max(item.str.length, 1),
        0.003
      );
      if (
        gap > avgCharW * 0.25 &&
        !lineAcc.endsWith(" ") &&
        !item.str.startsWith(" ")
      ) {
        lineAcc += " ";
      }
      lineAcc += item.str;
      prev = item;
    }

    const trimmedLine = lineAcc.trim();
    if (trimmedLine) {
      lineStrings.push(trimmedLine);
    }
  }

  let joined = "";
  for (const lineStr of lineStrings) {
    if (!joined) {
      joined = lineStr;
      continue;
    }
    if (
      joined.endsWith("-") &&
      !joined.endsWith("--") &&
      /^[\p{L}]/u.test(lineStr)
    ) {
      joined = `${joined}${lineStr}`;
    } else {
      joined = `${joined} ${lineStr}`;
    }
  }

  return normalizeExtractedPdfText(joined);
}

function normalizeBoxFromPdfRect(
  nums: number[],
  box: { x: number; y: number; width: number; height: number }
): NormalizedRect | null {
  if (nums.length < 4 || box.width <= 0 || box.height <= 0) return null;
  const rLeft = Math.min(nums[0], nums[2]);
  const rRight = Math.max(nums[0], nums[2]);
  const rBottom = Math.min(nums[1], nums[3]);
  const rTop = Math.max(nums[1], nums[3]);

  const nX = clamp01((rLeft - box.x) / box.width);
  const nW = clamp01((rRight - rLeft) / box.width);
  const nY = clamp01((box.y + box.height - rTop) / box.height);
  const nH = clamp01((rTop - rBottom) / box.height);

  if (nW <= 0.001 && nH <= 0.001) return null;
  return {
    x: Number(nX.toFixed(5)),
    y: Number(nY.toFixed(5)),
    width: Number(nW.toFixed(5)),
    height: Number(nH.toFixed(5)),
  };
}

function rectsFromQuadPoints(
  qpArray: number[],
  box: { x: number; y: number; width: number; height: number }
): NormalizedRect[] {
  const rects: NormalizedRect[] = [];
  const numQuads = Math.floor(qpArray.length / 8);
  for (let q = 0; q < numQuads; q++) {
    const xs = [
      qpArray[q * 8 + 0],
      qpArray[q * 8 + 2],
      qpArray[q * 8 + 4],
      qpArray[q * 8 + 6],
    ];
    const ys = [
      qpArray[q * 8 + 1],
      qpArray[q * 8 + 3],
      qpArray[q * 8 + 5],
      qpArray[q * 8 + 7],
    ];
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    const nX = clamp01((minX - box.x) / box.width);
    const nW = clamp01((maxX - minX) / box.width);
    const nY = clamp01((box.y + box.height - maxY) / box.height);
    const nH = clamp01((maxY - minY) / box.height);

    if (nW > 0.002 && nH > 0.002) {
      rects.push({
        x: Number(nX.toFixed(5)),
        y: Number(nY.toFixed(5)),
        width: Number(nW.toFixed(5)),
        height: Number(nH.toFixed(5)),
      });
    }
  }
  return rects;
}

/**
 * Extracts all ISO 32000-1 annotations (`Highlight`, `Underline`, `StrikeOut`,
 * `Text`, `FreeText`, `Ink`) directly from the PDF binary so the PDF file itself
 * acts as the single source of truth across Awraq, Adobe Acrobat, Xodo, and Firefox.
 */
export async function extractPdfAnnotations(
  rawPdfBytes: Uint8Array,
  pdfDoc: pdfjsLib.PDFDocumentProxy | null,
  paperId: string
): Promise<HighlightRecord[]> {
  try {
    const pdfDocLib = await PDFDocument.load(rawPdfBytes, {
      ignoreEncryption: true,
    });
    const context = pdfDocLib.context;
    const pageCount = pdfDocLib.getPageCount();
    const results: HighlightRecord[] = [];

    const annotsKey = PDFName.of("Annots");
    const subtypeKey = PDFName.of("Subtype");
    const awraqKey = PDFName.of("AwraqData");
    const contentsKey = PDFName.of("Contents");
    const subjKey = PDFName.of("Subj");
    const titleKey = PDFName.of("T");
    const nmKey = PDFName.of("NM");
    const colorKey = PDFName.of("C");
    const rectKey = PDFName.of("Rect");
    const quadKey = PDFName.of("QuadPoints");
    const inkListKey = PDFName.of("InkList");
    const daKey = PDFName.of("DA");
    const bsKey = PDFName.of("BS");
    const modDateKey = PDFName.of("M");
    const createDateKey = PDFName.of("CreationDate");

    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      const page = pdfDocLib.getPage(pageNum - 1);
      const box = getPageBox(page);
      const rawAnnots = page.node.get(annotsKey);
      const annotsArr =
        rawAnnots instanceof PDFArray
          ? rawAnnots
          : rawAnnots instanceof PDFRef
          ? context.lookup(rawAnnots)
          : null;

      if (!(annotsArr instanceof PDFArray) || annotsArr.size() === 0) {
        continue;
      }

      let cachedPageTextBoxes: PageTextItemBox[] | null = null;
      const getPageTextBoxes = async (): Promise<PageTextItemBox[]> => {
        if (cachedPageTextBoxes !== null) return cachedPageTextBoxes;
        if (!pdfDoc) {
          cachedPageTextBoxes = [];
          return cachedPageTextBoxes;
        }
        try {
          const pdfJsPage = await pdfDoc.getPage(pageNum);
          cachedPageTextBoxes = await extractPageTextBoxes(pdfJsPage, box);
        } catch {
          cachedPageTextBoxes = [];
        }
        return cachedPageTextBoxes;
      };

      const subtypeToType: Record<string, AnnotationType> = {
        Highlight: "highlight",
        Underline: "underline",
        StrikeOut: "strikeout",
        Text: "note",
        FreeText: "freetext",
        Ink: "ink",
      };

      // Pre-scan for managed annotation refs and /IRT ("In Reply To") child replies
      const managedRefKeys = new Set<string>();
      for (let i = 0; i < annotsArr.size(); i++) {
        const rawEntry = annotsArr.get(i);
        if (!(rawEntry instanceof PDFRef)) continue;
        const looked = context.lookup(rawEntry);
        if (!(looked instanceof PDFDict)) continue;
        const subVal = context.lookup(looked.get(subtypeKey));
        const subName = subVal instanceof PDFName ? subVal.decodeText() : "";
        if (subtypeToType[subName]) {
          managedRefKeys.add(pdfRefKey(rawEntry));
        }
      }

      const irtKey = PDFName.of("IRT");
      const rtKey = PDFName.of("RT");
      const repliesByParentRefKey = new Map<string, string[]>();
      const consumedReplyIndices = new Set<number>();

      for (let i = 0; i < annotsArr.size(); i++) {
        const looked = context.lookup(annotsArr.get(i));
        if (!(looked instanceof PDFDict)) continue;
        const irtVal = looked.get(irtKey);
        if (!(irtVal instanceof PDFRef)) continue;
        const parentKey = pdfRefKey(irtVal);
        if (!managedRefKeys.has(parentKey)) continue;

        const rtVal = context.lookup(looked.get(rtKey));
        const rtName = rtVal instanceof PDFName ? rtVal.decodeText() : "R";
        if (rtName !== "R") continue;

        const replyText = readAnnotationContentsOrRc(looked, context);
        if (replyText) {
          const list = repliesByParentRefKey.get(parentKey) ?? [];
          list.push(replyText);
          repliesByParentRefKey.set(parentKey, list);
        }
        consumedReplyIndices.add(i);
      }

      for (let i = 0; i < annotsArr.size(); i++) {
        if (consumedReplyIndices.has(i)) continue;
        const rawEntry = annotsArr.get(i);
        const looked = context.lookup(rawEntry);
        if (!(looked instanceof PDFDict)) continue;

        const subVal = context.lookup(looked.get(subtypeKey));
        const subtypeName =
          subVal instanceof PDFName ? subVal.decodeText() : "";

        const mappedType = subtypeToType[subtypeName];
        if (!mappedType) continue;

        const rawPayloadStr = decodePdfText(context.lookup(looked.get(awraqKey)));
        let awraqData: AwraqMetadataPayload | null = null;
        if (rawPayloadStr) {
          try {
            const parsed = JSON.parse(rawPayloadStr) as AwraqMetadataPayload;
            if (parsed && typeof parsed === "object" && parsed.v === 1) {
              awraqData = parsed;
            }
          } catch {
            awraqData = null;
          }
        }

        const contentsRaw = readAnnotationContentsOrRc(looked, context);
        const replyNotes =
          rawEntry instanceof PDFRef
            ? repliesByParentRefKey.get(pdfRefKey(rawEntry)) ?? []
            : [];
        const subjRaw = decodePdfText(context.lookup(looked.get(subjKey)));
        const authorRaw = decodePdfText(context.lookup(looked.get(titleKey)));
        const nmRaw = decodePdfText(context.lookup(looked.get(nmKey)));
        const modDateRaw = decodePdfText(
          context.lookup(looked.get(modDateKey))
        );
        const createDateRaw = decodePdfText(
          context.lookup(looked.get(createDateKey))
        );

        const colorNums = readPdfNumberArray(pdfDocLib, looked.get(colorKey));
        const color: HighlightColor = colorNums
          ? rgbArrayToHex(colorNums)
          : "#fde047";

        // Geometry extraction
        const normRects: NormalizedRect[] = [];
        let inkStrokes: NormalizedPoint[][] | undefined;

        if (mappedType === "ink") {
          const inkVal = context.lookup(looked.get(inkListKey));
          if (inkVal instanceof PDFArray) {
            inkStrokes = [];
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;

            for (let sIdx = 0; sIdx < inkVal.size(); sIdx++) {
              const strokeNums = readPdfNumberArray(pdfDocLib, inkVal.get(sIdx));
              if (!strokeNums || strokeNums.length < 2) continue;
              const pts: NormalizedPoint[] = [];
              for (let p = 0; p + 1 < strokeNums.length; p += 2) {
                const nx = Number(
                  clamp01((strokeNums[p] - box.x) / box.width).toFixed(5)
                );
                const ny = Number(
                  clamp01(
                    (box.y + box.height - strokeNums[p + 1]) / box.height
                  ).toFixed(5)
                );
                pts.push({ x: nx, y: ny });
                minX = Math.min(minX, nx);
                maxX = Math.max(maxX, nx);
                minY = Math.min(minY, ny);
                maxY = Math.max(maxY, ny);
              }
              if (pts.length > 0) {
                inkStrokes.push(pts);
              }
            }

            if (inkStrokes.length > 0 && Number.isFinite(minX)) {
              normRects.push({
                x: minX,
                y: minY,
                width: Math.max(0.015, Number((maxX - minX).toFixed(5))),
                height: Math.max(0.015, Number((maxY - minY).toFixed(5))),
              });
            }
          }
          if (normRects.length === 0) {
            const rectNums = readPdfNumberArray(pdfDocLib, looked.get(rectKey));
            const fallbackRect = rectNums
              ? normalizeBoxFromPdfRect(rectNums, box)
              : null;
            if (fallbackRect) normRects.push(fallbackRect);
          }
          if (normRects.length === 0) continue;
        } else {
          const qpNums = readPdfNumberArray(pdfDocLib, looked.get(quadKey));
          if (qpNums && qpNums.length >= 8) {
            normRects.push(...rectsFromQuadPoints(qpNums, box));
          }
          if (normRects.length === 0) {
            const rectNums = readPdfNumberArray(pdfDocLib, looked.get(rectKey));
            const boxRect = rectNums
              ? normalizeBoxFromPdfRect(rectNums, box)
              : null;
            if (boxRect) {
              normRects.push(boxRect);
            }
          }
          if (normRects.length === 0) continue;
        }

        // Font size / stroke width extraction
        let fontSize = awraqData?.fontSize;
        if (fontSize === undefined && mappedType === "freetext") {
          const daRaw = decodePdfText(context.lookup(looked.get(daKey)));
          const m = daRaw.match(/(\d+(?:\.\d+)?)\s+Tf/);
          if (m) fontSize = Number(m[1]);
        }

        let strokeWidth = awraqData?.strokeWidth;
        if (strokeWidth === undefined && mappedType === "ink") {
          const bsDict = context.lookup(looked.get(bsKey));
          if (bsDict instanceof PDFDict) {
            const wNum = context.lookup(bsDict.get(PDFName.of("W")));
            if (wNum instanceof PDFNumber) {
              strokeWidth = wNum.asNumber();
            }
          }
        }

        // Metadata / Contents reconciliation (supports edits made in Adobe Acrobat / Xodo / Firefox!)
        let textContent = "";
        let note: string | null = null;
        let tags: TagRecord[] = [];
        let prefixContext: string | null = null;
        let suffixContext: string | null = null;

        const mergeReplies = (baseNote: string | null): string | null => {
          const parts: string[] = [];
          if (baseNote && baseNote.trim()) {
            parts.push(baseNote.trim());
          }
          for (const r of replyNotes) {
            const rt = r.trim();
            if (rt && !parts.includes(rt)) {
              parts.push(rt);
            }
          }
          return parts.length > 0 ? parts.join("\n") : null;
        };

        if (awraqData) {
          const payloadTags = dedupeTags(
            (awraqData.tags ?? []).map((t) => formatTagPath(t.main, t.sub))
          );

          if (mappedType === "freetext") {
            const cleanedContents = contentsRaw.trim();
            textContent =
              cleanedContents && cleanedContents !== awraqData.quote
                ? cleanedContents
                : awraqData.quote || cleanedContents || "Text Note";
            note = mergeReplies(awraqData.note ?? null);
            tags = payloadTags;
          } else {
            const parsedContents = parsePdfContents(contentsRaw);
            const payloadNote = (awraqData.note ?? "").trim();
            const hasExternalContentEdit =
              contentsRaw.trim().length > 0 &&
              parsedContents.note !== payloadNote;

            note = mergeReplies(
              hasExternalContentEdit
                ? parsedContents.note || null
                : awraqData.note ?? null
            );

            tags = dedupeTags([
              ...payloadTags,
              ...parsedContents.tags,
              ...parseSubjectTags(subjRaw),
            ]);

            textContent = awraqData.quote;
            if (!textContent) {
              if (
                mappedType === "highlight" ||
                mappedType === "underline" ||
                mappedType === "strikeout"
              ) {
                const boxes = await getPageTextBoxes();
                textContent =
                  matchOverlappingText(boxes, normRects) ||
                  note ||
                  "Annotation";
              } else if (mappedType === "note") {
                textContent = note ? note.slice(0, 80) : "Sticky Note";
              } else {
                textContent = note ? note.slice(0, 80) : "Drawing";
              }
            }
          }

          prefixContext = awraqData.prefix ?? null;
          suffixContext = awraqData.suffix ?? null;
        } else {
          // Pure external annotation from Acrobat / Xodo / Firefox
          if (mappedType === "freetext") {
            textContent = contentsRaw.trim() || "Text Note";
            note = mergeReplies(null);
            tags = parseSubjectTags(subjRaw);
          } else {
            const parsedContents = parsePdfContents(contentsRaw);
            note = mergeReplies(parsedContents.note || null);
            tags = dedupeTags([
              ...parsedContents.tags,
              ...parseSubjectTags(subjRaw),
            ]);

            if (
              mappedType === "highlight" ||
              mappedType === "underline" ||
              mappedType === "strikeout"
            ) {
              const boxes = await getPageTextBoxes();
              const extracted = matchOverlappingText(boxes, normRects);
              textContent = extracted || note || "Annotation";
              if (note && note === textContent) {
                note = null;
              }
            } else if (mappedType === "note") {
              textContent = note ? note.slice(0, 80) : "Sticky Note";
            } else {
              textContent = note ? note.slice(0, 80) : "Drawing";
            }
          }
        }

        const stableId =
          awraqData?.id ||
          (nmRaw.startsWith("awraq-") && nmRaw.length > 6
            ? nmRaw.slice(6)
            : generateId());

        const createdAt =
          awraqData?.createdAt ||
          parsePdfDate(createDateRaw) ||
          parsePdfDate(modDateRaw) ||
          new Date().toISOString();

        results.push({
          id: stableId,
          paper_id: paperId,
          page_number: pageNum,
          type: awraqData?.type ?? mappedType,
          text_content: textContent,
          prefix_context: prefixContext,
          suffix_context: suffixContext,
          rects_json: JSON.stringify(normRects),
          rects: normRects,
          ...(inkStrokes ? { inkStrokes } : {}),
          ...(fontSize !== undefined ? { fontSize } : {}),
          ...(strokeWidth !== undefined ? { strokeWidth } : {}),
          color,
          note,
          tags,
          author: authorRaw || "Awraq",
          created_at: createdAt,
        });
      }
    }

    return results;
  } catch (err) {
    console.warn(
      "[Awraq PDF Annotator] Falling back to PDF.js annotation reader:",
      err
    );
    if (!pdfDoc) return [];
    return await extractViaPdfJsFallback(pdfDoc, paperId);
  }
}

async function extractViaPdfJsFallback(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  paperId: string
): Promise<HighlightRecord[]> {
  const result: HighlightRecord[] = [];

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    try {
      const page = await pdfDoc.getPage(pageNum);
      const annots = await page.getAnnotations({ intent: "display" });
      if (!annots || annots.length === 0) continue;

      const viewport = page.getViewport({ scale: 1.0 });
      const box = {
        x: 0,
        y: 0,
        width: viewport.width,
        height: viewport.height,
      };
      const textBoxes = await extractPageTextBoxes(page, box);

      for (const annot of annots) {
        const subtypeMap: Record<string, AnnotationType> = {
          Highlight: "highlight",
          Underline: "underline",
          StrikeOut: "strikeout",
          Text: "note",
          FreeText: "freetext",
          Ink: "ink",
        };
        const mappedType = subtypeMap[annot.subtype];
        if (!mappedType) continue;

        const normRects: NormalizedRect[] = [];
        const qp = annot.quadPoints;
        if (qp && (Array.isArray(qp) || typeof qp === "object")) {
          const qpArray: number[] = Array.isArray(qp)
            ? qp
            : Object.values(qp as Record<string, number>);
          normRects.push(...rectsFromQuadPoints(qpArray, box));
        }
        if (normRects.length === 0 && annot.rect && annot.rect.length === 4) {
          const rect = normalizeBoxFromPdfRect(annot.rect, box);
          if (rect) normRects.push(rect);
        }
        if (normRects.length === 0) continue;

        let color: HighlightColor = "#fde047";
        if (
          annot.color &&
          (Array.isArray(annot.color) || typeof annot.color === "object")
        ) {
          const cArr: number[] = Array.isArray(annot.color)
            ? annot.color
            : Object.values(annot.color as Record<string, number>);
          color = rgbArrayToHex(cArr);
        }

        const contentsRaw = annot.contentsObj?.str || annot.contents || "";
        const parsedContents = parsePdfContents(contentsRaw);
        const extracted = matchOverlappingText(textBoxes, normRects);
        const textContent =
          mappedType === "freetext"
            ? contentsRaw.trim() || "Text Note"
            : extracted || parsedContents.note || "Annotation";
        const note =
          mappedType === "freetext"
            ? null
            : parsedContents.note && parsedContents.note !== textContent
            ? parsedContents.note
            : null;

        result.push({
          id: generateId(),
          paper_id: paperId,
          page_number: pageNum,
          type: mappedType,
          text_content: textContent,
          prefix_context: null,
          suffix_context: null,
          rects_json: JSON.stringify(normRects),
          rects: normRects,
          color,
          note,
          tags: parsedContents.tags,
          author: annot.titleObj?.str || "Awraq",
          created_at: new Date().toISOString(),
        });
      }
    } catch {
      // Ignore single-page failure
    }
  }

  return result;
}

/**
 * Saves an annotated PDF copy to a user-chosen destination using the native file dialog
 * (or browser download fallback).
 */
export async function saveAnnotatedPdfToFile(
  paper: PaperRecord,
  highlights: HighlightRecord[]
): Promise<{ saved: boolean; targetPath?: string; bytes?: Uint8Array }> {
  const rawBytes = await loadPaperBinary(paper);
  const annotatedBytes = await embedAnnotationsInPdf(rawBytes, highlights, {
    title: paper.title,
    authors: paper.authors,
  });

  const safeBaseName = paper.title
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
    .replace(/\s+/g, "_")
    .slice(0, 80);

  const defaultFileName = `${safeBaseName || "awraq"}_annotated.pdf`;

  if (isTauriRuntime()) {
    const targetPath = await save({
      defaultPath: isWritableDiskPath(paper.file_path)
        ? paper.file_path
        : defaultFileName,
      filters: [{ name: "PDF Document", extensions: ["pdf"] }],
    });

    if (!targetPath) return { saved: false };
    await writeFile(targetPath, annotatedBytes);
    cachePdfBinary(paper.id, annotatedBytes);
    return { saved: true, targetPath, bytes: annotatedBytes };
  }

  // Browser download fallback
  const blob = new Blob([annotatedBytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = defaultFileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  cachePdfBinary(paper.id, annotatedBytes);
  return { saved: true, bytes: annotatedBytes };
}

/**
 * Saves annotations directly back into the source PDF file (`paper.file_path`)
 * when running on desktop with a disk path, updating the in-memory binary cache.
 */
export async function saveAnnotationsDirectlyToOriginalPdf(
  paper: PaperRecord,
  highlights: HighlightRecord[]
): Promise<{ savedToDisk: boolean; bytes: Uint8Array }> {
  const rawBytes = await loadPaperBinary(paper);
  const annotatedBytes = await embedAnnotationsInPdf(rawBytes, highlights, {
    title: paper.title,
    authors: paper.authors,
  });

  if (isWritableDiskPath(paper.file_path)) {
    await writeFile(paper.file_path, annotatedBytes);
    cachePdfBinary(paper.id, annotatedBytes);
    return { savedToDisk: true, bytes: annotatedBytes };
  }

  cachePdfBinary(paper.id, annotatedBytes);
  return { savedToDisk: false, bytes: annotatedBytes };
}
