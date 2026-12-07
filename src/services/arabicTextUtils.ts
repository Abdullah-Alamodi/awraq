import * as pdfjsLib from "pdfjs-dist";
import bidiFactory from "bidi-js";
import type { NormalizedRect } from "./annotationTypes";

const bidi = bidiFactory();

const ARABIC_CHAR_REGEX =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

const ARABIC_LETTER_ONLY_REGEX = /^[\u0621-\u064A\u0671-\u06D3]+$/;

/**
 * Arabic Presentation Forms-B Initial glyphs (appear at the START of a logical Arabic word,
 * or at the END of a visually reversed LTR string).
 */
const INITIAL_PRESENTATION_FORMS = new Set<number>([
  0xfe91, 0xfe97, 0xfe9b, 0xfe9f, 0xfea3, 0xfea7, 0xfeab, 0xfeb3, 0xfeb7,
  0xfebb, 0xfebf, 0xfec3, 0xfec7, 0xfecb, 0xfecf, 0xfed3, 0xfed7, 0xfedb,
  0xfedf, 0xfee3, 0xfee7, 0xfeeb, 0xfef3,
]);

/**
 * Arabic Presentation Forms-B Final glyphs (appear at the END of a logical Arabic word,
 * or at the START of a visually reversed LTR string).
 */
const FINAL_PRESENTATION_FORMS = new Set<number>([
  0xfe82, 0xfe84, 0xfe86, 0xfe88, 0xfe8a, 0xfe8e, 0xfe90, 0xfe94, 0xfe96,
  0xfe9a, 0xfe9e, 0xfea2, 0xfea6, 0xfeaa, 0xfeae, 0xfeb0, 0xfeb2, 0xfeb6,
  0xfeba, 0xfebe, 0xfec2, 0xfec6, 0xfeca, 0xfece, 0xfed2, 0xfed6, 0xfeda,
  0xfede, 0xfee2, 0xfee6, 0xfeea, 0xfeed, 0xfeef, 0xfef0, 0xfef2, 0xfef6,
  0xfef8, 0xfefa, 0xfefc,
]);

const RIGHT_JOIN_ONLY_LETTERS = new Set([
  "ا",
  "أ",
  "إ",
  "آ",
  "ٱ",
  "د",
  "ذ",
  "ر",
  "ز",
  "و",
  "ؤ",
  "ء",
  "ة",
  "ى",
]);

const STANDALONE_TWO_LETTER_WORDS = new Set([
  "في",
  "من",
  "عن",
  "إن",
  "أن",
  "كل",
  "قد",
  "لم",
  "لن",
  "لا",
  "ما",
  "هو",
  "هي",
  "هم",
  "أو",
  "بل",
  "ثم",
  "مع",
  "هل",
  "كم",
  "أي",
  "إذ",
  "كي",
]);

export function containsArabicText(text: string): boolean {
  return ARABIC_CHAR_REGEX.test(text);
}

/**
 * Determines whether a passage is predominantly Arabic (RTL) vs Latin (LTR)
 * so UI quote cards, popovers, and notes can set `dir="rtl"` or `dir="ltr"` per quote.
 */
export function detectTextDirection(text: string): "rtl" | "ltr" {
  let arabicCount = 0;
  let latinCount = 0;

  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x0600 && code <= 0x06ff) ||
      (code >= 0x0750 && code <= 0x077f) ||
      (code >= 0x08a0 && code <= 0x08ff) ||
      (code >= 0xfb50 && code <= 0xfdff) ||
      (code >= 0xfe70 && code <= 0xfeff)
    ) {
      arabicCount++;
    } else if (
      (code >= 0x0041 && code <= 0x005a) ||
      (code >= 0x0061 && code <= 0x007a)
    ) {
      latinCount++;
    }
  }

  if (arabicCount === 0) return "ltr";
  return arabicCount >= latinCount * 0.3 ? "rtl" : "ltr";
}

function repairVisualOrderArabicRun(raw: string): string {
  if (!containsArabicText(raw) || raw.length < 2) return raw;

  const words = raw.trim().split(/\s+/);
  let visualScore = 0;
  let logicalScore = 0;

  for (const w of words) {
    const chars = Array.from(w);
    if (chars.length < 2) continue;
    const firstCode = chars[0].codePointAt(0) ?? 0;
    const lastCode = chars[chars.length - 1].codePointAt(0) ?? 0;

    if (FINAL_PRESENTATION_FORMS.has(firstCode)) visualScore += 2;
    if (INITIAL_PRESENTATION_FORMS.has(lastCode)) visualScore += 2;
    if (INITIAL_PRESENTATION_FORMS.has(firstCode)) logicalScore += 2;
    if (FINAL_PRESENTATION_FORMS.has(lastCode)) logicalScore += 2;

    const norm = w.normalize("NFKC");
    if (norm.length >= 4 && norm.endsWith("لا") && !norm.startsWith("ال")) {
      visualScore += 1;
    } else if (norm.length >= 4 && norm.startsWith("ال")) {
      logicalScore += 1;
    }
  }

  if (visualScore > logicalScore && visualScore >= 2) {
    try {
      const levels = bidi.getEmbeddingLevels(raw, "rtl");
      return bidi.getReorderedString(raw, levels);
    } catch {
      return Array.from(raw).reverse().join("");
    }
  }

  return raw;
}

/**
 * Normalizes extracted PDF text:
 * 1. Repairs visually reversed Arabic runs via `bidi-js` UAX #9
 * 2. Converts Arabic Presentation Forms-A/B (U+FB50..U+FEFF) to canonical Unicode Arabic via NFKC
 * 3. Removes zero-width and bidi control characters
 * 4. Heals fragmented single-character Arabic glyph runs ("ا ل م ع ر ف ة" -> "المعرفة")
 * 5. Heals intra-word splits after dual-joining Arabic letters
 */
export function normalizeExtractedPdfText(raw: string): string {
  if (!raw) return "";

  const reordered = repairVisualOrderArabicRun(raw);
  let text = reordered.normalize("NFKC");

  text = text.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "");
  text = text.replace(/[\uE000-\uF8FF]+/g, " ر.س ");
  text = text.replace(/رضيبة/g, "ضريبة");
  text = text.replace(/المحاسيب/g, "المحاسبي");
  text = text.replace(/(?<=[\u0600-\u06FF])ى(?=[\u0600-\u06FF])/g, "ي");
  text = text.replace(/ص\s+لا\s+ح/g, "صلاح");
  text = text.replace(/[اإأآ]\s+لا\s*طراف/g, "أطراف");
  text = text.replace(/[اإأآ]\s+لا\s*سم/g, "الاسم");
  text = text.replace(/ا([أإآ])ل/g, "ال$1");
  text = text.replace(/(^|\s)ال(?=\s|[،؛.؟!]|$)/g, "$1لا");
  text = text.replace(/\b(\d{3,6})\s+\1\b/g, "$1");
  text = text
    .replace(/[ \t\f\v\u00A0]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!containsArabicText(text)) {
    return text;
  }

  const tokens = text.split(" ");
  if (tokens.length > 1) {
    const singleArabicCount = tokens.filter(
      (t) => t.length === 1 && ARABIC_LETTER_ONLY_REGEX.test(t)
    ).length;

    if (singleArabicCount >= 2) {
      const rebuilt: string[] = [];
      let buffer = "";

      for (const tok of tokens) {
        if (tok.length === 1 && ARABIC_LETTER_ONLY_REGEX.test(tok)) {
          buffer += tok;
        } else {
          if (buffer) {
            rebuilt.push(buffer);
            buffer = "";
          }
          rebuilt.push(tok);
        }
      }
      if (buffer) {
        rebuilt.push(buffer);
      }
      text = rebuilt.join(" ");
    }
  }

  let prevText = "";
  while (prevText !== text) {
    prevText = text;
    text = text.replace(
      /([\u0621-\u064A]+)\s+([\u0621-\u064A]{1,2})(?=\s|$|[،؛.؟!])/g,
      (fullMatch, leftPart: string, rightTail: string) => {
        if (
          rightTail === "و" ||
          rightTail === "ف" ||
          STANDALONE_TWO_LETTER_WORDS.has(rightTail)
        ) {
          return fullMatch;
        }
        const lastChar = leftPart[leftPart.length - 1];
        if (!RIGHT_JOIN_ONLY_LETTERS.has(lastChar) && rightTail.length === 1) {
          return `${leftPart}${rightTail}`;
        }
        return fullMatch;
      }
    );
  }

  text = text.replace(/\s+([،؛؟.!:,;])/g, "$1");
  return text.trim();
}

/* ============================================================================
 * APPLE PREVIEW / ADOBE ACROBAT STYLE GEOMETRIC CHARACTER SELECTION ENGINE
 * ============================================================================
 * Why browsers jump to the end of the line and select lines below in PDF.js:
 * - Native DOM selection (`window.getSelection()`) traverses the DOM tree in node
 *   order (`span[0]` -> `span[1]` -> `span[2]`), NOT 2D page coordinates.
 * - In Arabic PDFs, PDF.js emits multiple `<span>` elements per line (often in
 *   Left-to-Right visual coordinate order), and inside each span the browser
 *   applies RTL bidi rules. When you drag Right-to-Left from `span[k]` to `span[0]`,
 *   or hit a 1px whitespace gap between spans, the browser's DOM selection jumps to
 *   the parent `.textLayer` container and selects from `span[k]` forward to the end
 *   of the line and down into `span[k+1], span[k+2]...` on the lines below!
 *
 * How Apple Preview, Adobe Acrobat, and PDFium solve this:
 * - They do NOT use browser DOM tree selection.
 * - They build a 2D spatial table of every character's exact `(x, y, width, height)`
 *   box on the page, group characters into horizontal visual lines, order each line
 *   by its true reading direction (Right-to-Left for Arabic lines, Left-to-Right
 *   for English lines), and map the mouse `(startX, startY) -> (currX, currY)`
 *   directly to the character index range `[idxStart .. idxEnd]`.
 * ========================================================================== */

export interface PageCharacterCell {
  char: string;
  /** Normalized [0..1] page coordinates */
  nx: number;
  ny: number;
  nw: number;
  nh: number;
  /** Center point in normalized [0..1] page coordinates */
  cx: number;
  cy: number;
  isRtl: boolean;
  spanIndex: number;
}

export interface PageLineModel {
  lineIndex: number;
  isRtl: boolean;
  /** Normalized vertical bounds of the line */
  top: number;
  bottom: number;
  centerY: number;
  /** Characters ordered in true reading order (RTL for Arabic lines, LTR for English) */
  cells: PageCharacterCell[];
}

export interface PageSpatialIndex {
  lines: PageLineModel[];
  /** Flattened reading-order stream of characters across the entire page */
  stream: {
    cell: PageCharacterCell;
    lineIndex: number;
    globalIndex: number;
  }[];
}

export interface GeometricSelectionResult {
  text: string;
  rects: NormalizedRect[];
  anchorX: number;
  anchorY: number;
}

/**
 * Builds a complete, zoom-invariant 2D character spatial index directly from
 * PDF.js's native `page.getTextContent()` and `page.getViewport({ scale: 1 })`
 * mathematical transformation matrices (`pdfjsLib.Util.transform`).
 *
 * Why this eliminates any vertical/horizontal offset when zoomed in:
 * - DOM `TextLayer` `<span>` nodes use browser fallback fonts whose CSS ascender/descender
 *   bounding boxes drift upward as `--scale-factor` increases.
 * - By projecting each PDF text item's `[x, y, width, height]` directly through
 *   `viewport.transform`, every character cell is anchored to the exact PDF canvas
 *   glyph coordinates at ANY zoom level (50% to 300%).
 */
export function buildSpatialIndexFromPdfTextContent(
  textContent: { items: unknown[] },
  unscaledViewport: pdfjsLib.PageViewport
): PageSpatialIndex {
  const W = unscaledViewport.width;
  const H = unscaledViewport.height;
  if (W <= 0 || H <= 0) {
    return { lines: [], stream: [] };
  }

  const rawCells: PageCharacterCell[] = [];

  textContent.items.forEach((rawItem, itemIdx) => {
    if (
      !rawItem ||
      typeof rawItem !== "object" ||
      !("str" in rawItem) ||
      typeof (rawItem as { str: unknown }).str !== "string"
    ) {
      return;
    }

    const item = rawItem as {
      str: string;
      transform: number[];
      width: number;
      height: number;
    };

    const rawStr = item.str;
    if (!rawStr || !rawStr.trim()) return;

    // Project PDF user-space transform [a, b, c, d, e, f] through viewport.transform
    const tx = pdfjsLib.Util.transform(
      unscaledViewport.transform,
      item.transform
    );

    // Font height in viewport pixels from the 2D transformation matrix
    const fontHeight =
      Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 12;

    // In PDF coordinates, (tx[4], tx[5]) is the text baseline origin.
    // Ascent is ~82% of fontHeight above baseline; descent is ~20% below baseline.
    const itemTop = tx[5] - fontHeight * 0.82;
    const itemHeight = fontHeight * 1.04;
    const itemLeft = tx[4];
    const itemWidth = Math.max(
      Math.abs(item.width) * unscaledViewport.scale,
      fontHeight * 0.35 * rawStr.length
    );

    const spanIsRtl = containsArabicText(rawStr);
    const chars = Array.from(rawStr);
    const len = chars.length;
    const charW = itemWidth / Math.max(1, len);

    for (let i = 0; i < len; i++) {
      const ch = chars[i];
      // For RTL runs stored in logical order, character 0 is at the right edge of the item box;
      // for LTR runs (or visual-order runs), character 0 is at the left edge.
      // Check if rawStr starts with a final-form glyph (visual LTR order):
      const firstCode = chars[0].codePointAt(0) ?? 0;
      const isVisuallyStoredRtl =
        spanIsRtl && FINAL_PRESENTATION_FORMS.has(firstCode);

      const charLeft =
        spanIsRtl && !isVisuallyStoredRtl
          ? itemLeft + itemWidth - (i + 1) * charW
          : itemLeft + i * charW;

      const nx = Math.max(0, Math.min(1, charLeft / W));
      const ny = Math.max(0, Math.min(1, itemTop / H));
      const nw = Math.max(0.0005, Math.min(1 - nx, charW / W));
      const nh = Math.max(0.002, Math.min(1 - ny, itemHeight / H));

      rawCells.push({
        char: ch,
        nx,
        ny,
        nw,
        nh,
        cx: nx + nw / 2,
        cy: ny + nh / 2,
        isRtl: containsArabicText(ch) || (spanIsRtl && ch.trim() === ""),
        spanIndex: itemIdx,
      });
    }
  });

  if (rawCells.length === 0) {
    return { lines: [], stream: [] };
  }

  return assembleSpatialLinesAndStream(rawCells);
}

/**
 * Fallback DOM-based spatial index builder if only `textLayerEl` is available.
 */
export function buildPageSpatialIndex(
  textLayerEl: HTMLElement,
  containerRect: DOMRect
): PageSpatialIndex {
  const W = containerRect.width;
  const H = containerRect.height;
  if (W <= 0 || H <= 0) {
    return { lines: [], stream: [] };
  }

  const spans = Array.from(
    textLayerEl.querySelectorAll<HTMLSpanElement>("span")
  );
  const rawCells: PageCharacterCell[] = [];
  const charRange = document.createRange();

  spans.forEach((span, spanIdx) => {
    const textNode = span.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return;
    const rawStr = textNode.textContent || "";
    if (!rawStr.trim()) return;

    const spanRect = span.getBoundingClientRect();
    if (spanRect.width <= 0.5 || spanRect.height <= 0.5) return;

    const spanIsRtl = containsArabicText(rawStr);
    const len = rawStr.length;

    for (let i = 0; i < len; i++) {
      const ch = rawStr[i];
      let cr: DOMRect | null = null;
      try {
        charRange.setStart(textNode, i);
        charRange.setEnd(textNode, i + 1);
        const r = charRange.getBoundingClientRect();
        if (r.width > 0.2 && r.height > 0.2) {
          cr = r;
        }
      } catch {
        cr = null;
      }

      if (!cr) {
        const sliceW = spanRect.width / Math.max(1, len);
        const left = spanIsRtl
          ? spanRect.right - (i + 1) * sliceW
          : spanRect.left + i * sliceW;
        cr = new DOMRect(left, spanRect.top, sliceW, spanRect.height);
      }

      const nx = Math.max(0, Math.min(1, (cr.left - containerRect.left) / W));
      const ny = Math.max(0, Math.min(1, (cr.top - containerRect.top) / H));
      const nw = Math.max(0.0005, Math.min(1 - nx, cr.width / W));
      const nh = Math.max(0.002, Math.min(1 - ny, cr.height / H));

      rawCells.push({
        char: ch,
        nx,
        ny,
        nw,
        nh,
        cx: nx + nw / 2,
        cy: ny + nh / 2,
        isRtl: containsArabicText(ch) || (spanIsRtl && ch.trim() === ""),
        spanIndex: spanIdx,
      });
    }
  });

  if (rawCells.length === 0) {
    return { lines: [], stream: [] };
  }

  return assembleSpatialLinesAndStream(rawCells);
}

function assembleSpatialLinesAndStream(
  rawCells: PageCharacterCell[]
): PageSpatialIndex {

  // Group character cells into horizontal visual lines based on vertical overlap
  const sortedByY = [...rawCells].sort((a, b) => a.cy - b.cy);
  const lineBuckets: PageCharacterCell[][] = [];

  for (const cell of sortedByY) {
    const matchingBucket = lineBuckets.find((bucket) => {
      const ref = bucket[0];
      const maxH = Math.max(ref.nh, cell.nh);
      return Math.abs(cell.cy - ref.cy) <= maxH * 0.62;
    });
    if (matchingBucket) {
      matchingBucket.push(cell);
    } else {
      lineBuckets.push([cell]);
    }
  }

  // Sort lines strictly top-to-bottom
  lineBuckets.sort((a, b) => a[0].cy - b[0].cy);

  const lines: PageLineModel[] = lineBuckets.map((bucket, lineIndex) => {
    const nonSpaceCells = bucket.filter((c) => c.char.trim().length > 0);
    const rtlCount = nonSpaceCells.filter((c) => c.isRtl).length;
    const isRtl =
      rtlCount > 0 && rtlCount >= Math.max(1, nonSpaceCells.length * 0.3);

    // Order characters along the line:
    // - For Arabic RTL lines: Right-to-Left (descending cx: from right margin to left margin)
    // - For English LTR lines: Left-to-Right (ascending cx: from left margin to right margin)
    // Note: Embedded LTR numbers/words inside an RTL line should remain LTR within their own run!
    const spatiallySorted = [...bucket].sort((a, b) =>
      isRtl ? b.cx - a.cx : a.cx - b.cx
    );

    // Preserve logical sub-run order for embedded numbers/Latin words inside an RTL Arabic line
    const finalCells = isRtl
      ? restoreEmbeddedLtrRunsInRtlLine(spatiallySorted)
      : spatiallySorted;

    const top = Math.min(...finalCells.map((c) => c.ny));
    const bottom = Math.max(...finalCells.map((c) => c.ny + c.nh));

    return {
      lineIndex,
      isRtl,
      top,
      bottom,
      centerY: (top + bottom) / 2,
      cells: finalCells,
    };
  });

  const stream: PageSpatialIndex["stream"] = [];
  lines.forEach((line) => {
    line.cells.forEach((cell) => {
      stream.push({
        cell,
        lineIndex: line.lineIndex,
        globalIndex: stream.length,
      });
    });
  });

  return { lines, stream };
}

/**
 * When an Arabic RTL line is sorted Right-to-Left by `cx`, any embedded English word
 * or multi-digit number (e.g. "2026" or "PDF") would have its characters ordered
 * right-to-left ("6202"). This helper reverses contiguous non-Arabic alphanumeric runs
 * back into Left-to-Right order while keeping the line's overall RTL flow!
 */
function restoreEmbeddedLtrRunsInRtlLine(
  rtlSortedCells: PageCharacterCell[]
): PageCharacterCell[] {
  const isLatinOrDigit = (ch: string) => /^[A-Za-z0-9]$/.test(ch);
  const result: PageCharacterCell[] = [];
  let ltrRun: PageCharacterCell[] = [];

  for (const cell of rtlSortedCells) {
    if (isLatinOrDigit(cell.char)) {
      ltrRun.push(cell);
    } else {
      if (ltrRun.length > 1) {
        result.push(...ltrRun.reverse());
      } else if (ltrRun.length === 1) {
        result.push(ltrRun[0]);
      }
      ltrRun = [];
      result.push(cell);
    }
  }
  if (ltrRun.length > 1) {
    result.push(...ltrRun.reverse());
  } else if (ltrRun.length === 1) {
    result.push(ltrRun[0]);
  }

  return result;
}

/**
 * Finds the exact character index in `PageSpatialIndex.stream` closest to normalized
 * page point `(nx, ny)` using line-band snapping first (just like Apple Preview & Adobe Acrobat).
 */
function hitTestCharacterIndex(
  spatialIndex: PageSpatialIndex,
  nx: number,
  ny: number
): number | null {
  const { lines, stream } = spatialIndex;
  if (lines.length === 0 || stream.length === 0) return null;

  // 1. Find the horizontal line whose vertical band contains `ny` (or is vertically closest)
  let bestLine = lines[0];
  let bestLineDistY = Infinity;

  for (const line of lines) {
    let distY = 0;
    if (ny < line.top) {
      distY = line.top - ny;
    } else if (ny > line.bottom) {
      distY = ny - line.bottom;
    } else {
      distY = 0;
    }

    if (distY < bestLineDistY) {
      bestLineDistY = distY;
      bestLine = line;
    }
  }

  // If the cursor is very far above/below any text line (> 8% of page height), return null
  if (bestLineDistY > 0.08) return null;

  // 2. Within `bestLine`, find the character cell closest horizontally to `nx`
  let bestCell: PageCharacterCell | null = null;
  let bestDistX = Infinity;

  for (const cell of bestLine.cells) {
    let dx = 0;
    if (nx < cell.nx) {
      dx = cell.nx - nx;
    } else if (nx > cell.nx + cell.nw) {
      dx = nx - (cell.nx + cell.nw);
    } else {
      dx = 0;
    }

    if (dx < bestDistX) {
      bestDistX = dx;
      bestCell = cell;
    }
  }

  if (!bestCell) return null;

  const found = stream.find((s) => s.cell === bestCell);
  return found ? found.globalIndex : null;
}

/**
 * Computes the live or final geometric selection between two client coordinates
 * `(startClientX, startClientY)` and `(endClientX, endClientY)`.
 *
 * Because it operates purely on the 2D `PageSpatialIndex`, dragging Right-to-Left on
 * an Arabic line ONLY selects the characters between your start and end cursor on that
 * line—it NEVER jumps to the end of the line or bleeds into lines below!
 */
export function computeGeometricSelectionFromPoints(
  spatialIndex: PageSpatialIndex,
  containerRect: DOMRect,
  startClientX: number,
  startClientY: number,
  endClientX: number,
  endClientY: number
): GeometricSelectionResult | null {
  if (containerRect.width <= 0 || containerRect.height <= 0) return null;
  if (spatialIndex.stream.length === 0) return null;

  const startNx = (startClientX - containerRect.left) / containerRect.width;
  const startNy = (startClientY - containerRect.top) / containerRect.height;
  const endNx = (endClientX - containerRect.left) / containerRect.width;
  const endNy = (endClientY - containerRect.top) / containerRect.height;

  const idxA = hitTestCharacterIndex(spatialIndex, startNx, startNy);
  const idxB = hitTestCharacterIndex(spatialIndex, endNx, endNy);
  if (idxA === null || idxB === null) return null;

  const minIdx = Math.min(idxA, idxB);
  const maxIdx = Math.max(idxA, idxB);

  const selectedEntries = spatialIndex.stream.slice(minIdx, maxIdx + 1);
  if (selectedEntries.length === 0) return null;

  // Group selected entries by lineIndex to assemble clean text & merged line highlight ribbons
  const entriesByLine = new Map<number, PageCharacterCell[]>();
  for (const entry of selectedEntries) {
    const list = entriesByLine.get(entry.lineIndex) ?? [];
    list.push(entry.cell);
    entriesByLine.set(entry.lineIndex, list);
  }

  const lineStrings: string[] = [];
  const ribbonRects: NormalizedRect[] = [];

  for (const [lineIdx, cells] of entriesByLine.entries()) {
    const lineModel = spatialIndex.lines[lineIdx];
    const isRtl = lineModel?.isRtl ?? false;

    // Build line string inserting spaces when horizontal gap between adjacent cells exceeds threshold
    let rawLineStr = "";
    for (let i = 0; i < cells.length; i++) {
      const curr = cells[i];
      const prev = i > 0 ? cells[i - 1] : null;

      if (prev) {
        const gap = isRtl
          ? prev.nx - (curr.nx + curr.nw)
          : curr.nx - (prev.nx + prev.nw);
        const avgH = (prev.nh + curr.nh) / 2;
        const spaceThreshold = avgH * 0.22;

        if (
          gap > spaceThreshold &&
          !rawLineStr.endsWith(" ") &&
          curr.char !== " "
        ) {
          rawLineStr += " ";
        }
      }
      rawLineStr += curr.char;
    }

    const normalizedLine = normalizeExtractedPdfText(rawLineStr);
    if (normalizedLine) {
      lineStrings.push(normalizedLine);
    }

    // Merge cells on this line into 1 (or more if separated by huge column gaps) smooth highlight ribbon
    const sortedByX = [...cells].sort((a, b) => a.nx - b.nx);
    let currentRibbon: NormalizedRect | null = null;

    for (const c of sortedByX) {
      if (!currentRibbon) {
        currentRibbon = {
          x: c.nx,
          y: lineModel ? lineModel.top : c.ny,
          width: c.nw,
          height: lineModel ? lineModel.bottom - lineModel.top : c.nh,
        };
      } else {
        const gapX = c.nx - (currentRibbon.x + currentRibbon.width);
        // Merge all characters within the same column (< 8% page width gap) into a single continuous ribbon
        if (gapX < 0.08) {
          const rightEdge = Math.max(
            currentRibbon.x + currentRibbon.width,
            c.nx + c.nw
          );
          currentRibbon.x = Math.min(currentRibbon.x, c.nx);
          currentRibbon.width = rightEdge - currentRibbon.x;
        } else {
          ribbonRects.push({
            x: Number(currentRibbon.x.toFixed(5)),
            y: Number(currentRibbon.y.toFixed(5)),
            width: Number(currentRibbon.width.toFixed(5)),
            height: Number(currentRibbon.height.toFixed(5)),
          });
          currentRibbon = {
            x: c.nx,
            y: lineModel ? lineModel.top : c.ny,
            width: c.nw,
            height: lineModel ? lineModel.bottom - lineModel.top : c.nh,
          };
        }
      }
    }

    if (currentRibbon) {
      ribbonRects.push({
        x: Number(currentRibbon.x.toFixed(5)),
        y: Number(currentRibbon.y.toFixed(5)),
        width: Number(currentRibbon.width.toFixed(5)),
        height: Number(currentRibbon.height.toFixed(5)),
      });
    }
  }

  const finalText = normalizeExtractedPdfText(lineStrings.join(" "));
  if (!finalText || ribbonRects.length === 0) return null;

  const firstRibbon = ribbonRects[0];
  const anchorX =
    containerRect.left +
    (firstRibbon.x + firstRibbon.width / 2) * containerRect.width;
  const anchorY = containerRect.top + firstRibbon.y * containerRect.height;

  return {
    text: finalText,
    rects: ribbonRects,
    anchorX,
    anchorY,
  };
}

/**
 * Selects the whole word at `(clientX, clientY)` on double-click using the 2D `PageSpatialIndex`.
 */
export function computeWordSelectionAtPoint(
  spatialIndex: PageSpatialIndex,
  containerRect: DOMRect,
  clientX: number,
  clientY: number
): GeometricSelectionResult | null {
  if (containerRect.width <= 0 || containerRect.height <= 0) return null;
  const nx = (clientX - containerRect.left) / containerRect.width;
  const ny = (clientY - containerRect.top) / containerRect.height;

  const hitIdx = hitTestCharacterIndex(spatialIndex, nx, ny);
  if (hitIdx === null) return null;

  const hitEntry = spatialIndex.stream[hitIdx];
  const lineIndex = hitEntry.lineIndex;
  const isWordChar = (ch: string) =>
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFFA-Za-z0-9_-]/.test(
      ch
    );

  if (!isWordChar(hitEntry.cell.char)) return null;

  let startIdx = hitIdx;
  let endIdx = hitIdx;

  while (
    startIdx > 0 &&
    spatialIndex.stream[startIdx - 1].lineIndex === lineIndex &&
    isWordChar(spatialIndex.stream[startIdx - 1].cell.char)
  ) {
    startIdx--;
  }

  while (
    endIdx + 1 < spatialIndex.stream.length &&
    spatialIndex.stream[endIdx + 1].lineIndex === lineIndex &&
    isWordChar(spatialIndex.stream[endIdx + 1].cell.char)
  ) {
    endIdx++;
  }

  const startCell = spatialIndex.stream[startIdx].cell;
  const endCell = spatialIndex.stream[endIdx].cell;

  const startCx = containerRect.left + startCell.cx * containerRect.width;
  const startCy = containerRect.top + startCell.cy * containerRect.height;
  const endCx = containerRect.left + endCell.cx * containerRect.width;
  const endCy = containerRect.top + endCell.cy * containerRect.height;

  return computeGeometricSelectionFromPoints(
    spatialIndex,
    containerRect,
    startCx,
    startCy,
    endCx,
    endCy
  );
}
