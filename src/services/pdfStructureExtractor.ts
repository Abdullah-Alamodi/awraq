import * as pdfjsLib from "pdfjs-dist";
import { containsArabicText, normalizeExtractedPdfText } from "./arabicTextUtils";

export interface ExtractedBlock {
  type: "title" | "heading" | "subheading" | "table" | "paragraph";
  align: "center" | "left" | "right" | "justify";
  isRtl: boolean;
  content: string; // Plain text or table markup
  tableRows?: string[][]; // For tables
  rawLines: string[];
}

export interface ExtractedPageModel {
  pageNumber: number;
  width: number;
  height: number;
  blocks: ExtractedBlock[];
}

interface RawTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

interface ExtractedWord {
  minX: number;
  maxX: number;
  text: string;
}

interface ExtractedLine {
  y: number;
  height: number;
  minX: number;
  maxX: number;
  isArabic: boolean;
  words: ExtractedWord[];
  text: string;
  align: "center" | "left" | "right" | "justify";
  items: RawTextItem[];
}

interface SubSegment {
  str: string;
  startX: number;
  endX: number;
  isArabic: boolean;
}

interface ColumnCluster {
  minX: number;
  maxX: number;
  text: string;
}

interface ColumnBand {
  index: number;
  name: string;
  minX: number;
  maxX: number;
  colMinX: number;
  colMaxX: number;
}

const NEW_STRUCTURED_LINE_REGEX =
  /^(?:•|[-–—*]\s+|\d{1,2}[.)]\s+|RQ\d+:|Fig\.\s*\d+|Tab\.\s*\d+|Table\s+\d+|Appendix\s+[A-Z]\b|Source:|المصدر:|Keywords:)/i;

const NUMBERED_HEADING_PREFIX_REGEX =
  /^(?:\d+(?:\.\d+)*|[IVX]+|[A-Z]\.\d+)\.?\s+/;

/**
 * Normalizes text and repairs broken Arabic ligatures, currency glyphs, and duplicate tokens.
 */
function cleanExtractedText(raw: string): string {
  const text = raw
    .replace(/[\uE000-\uF8FF]+/g, " ر.س ")
    .replace(/رضيبة/g, "ضريبة")
    .replace(/المحاسيب/g, "المحاسبي")
    .replace(/\b(\d{3,6})\s+\1\b/g, "$1")
    .replace(/(?<=[\u0600-\u06FF])ى(?=[\u0600-\u06FF])/g, "ي")
    .replace(/ص\s+لا\s+ح/g, "صلاح")
    .replace(/[اإأآ]\s+لا\s*طراف/g, "أطراف")
    .replace(/[اإأآ]\s+لا\s*سم/g, "الاسم");
  return normalizeExtractedPdfText(text);
}

/**
 * Determines whether a visual line is predominantly Arabic (RTL) rather than
 * an English (LTR) sentence that merely quotes one or two Arabic words.
 */
function isLinePredominantlyArabic(items: RawTextItem[]): boolean {
  let arabicCount = 0;
  let latinCount = 0;

  for (const item of items) {
    for (const ch of item.str) {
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
  }

  return arabicCount > 0 && arabicCount >= latinCount;
}

/**
 * Breaks a RawTextItem into non-whitespace sub-segments with proportional
 * horizontal bounds [startX, endX] derived from the PDF glyph run width.
 */
function splitItemIntoSubSegments(
  item: RawTextItem,
  fallbackHeight: number
): SubSegment[] {
  const rawStr = item.str;
  if (!rawStr || !rawStr.trim()) return [];

  const x = item.transform[4] ?? 0;
  const h = Math.max(
    Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0) ||
      Math.abs(item.height || fallbackHeight || 10),
    6
  );
  const w =
    Math.abs(item.width || 0) > 0
      ? Math.abs(item.width)
      : rawStr.length * h * 0.45;
  const totalLen = Math.max(1, rawStr.length);
  const itemHasArabic = containsArabicText(rawStr);

  if (itemHasArabic) {
    const toks = rawStr.trim().split(/\s+/);
    const singleChars = toks.filter((t) => t.length === 1).length;
    if (toks.length > 1 && singleChars >= 2) {
      return [
        {
          str: rawStr.trim(),
          startX: x,
          endX: x + w,
          isArabic: true,
        },
      ];
    }
  }

  const segments: SubSegment[] = [];
  const tokenRegex = /\S+/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(rawStr)) !== null) {
    const tok = match[0];
    const idxStart = match.index;
    const idxEnd = idxStart + tok.length;

    const startX = itemHasArabic
      ? x + ((totalLen - idxEnd) / totalLen) * w
      : x + (idxStart / totalLen) * w;
    const endX = itemHasArabic
      ? x + ((totalLen - idxStart) / totalLen) * w
      : x + (idxEnd / totalLen) * w;

    segments.push({
      str: tok,
      startX,
      endX: Math.max(startX + 0.5, endX),
      isArabic: containsArabicText(tok),
    });
  }

  return segments;
}

/**
 * Groups raw PDF text items into semantic words using real glyph bounding intervals
 * [startX, endX] so kerning splits merge cleanly without bogus spaces or column gaps.
 */
function assembleLineWords(
  items: RawTextItem[],
  lineHeight: number
): ExtractedWord[] {
  const allSegments: SubSegment[] = [];
  for (const it of items) {
    allSegments.push(...splitItemIntoSubSegments(it, lineHeight));
  }
  if (allSegments.length === 0) return [];

  allSegments.sort((a, b) => a.startX - b.startX);

  const spaceThreshold = Math.max(lineHeight * 0.18, 1.8);
  const words: ExtractedWord[] = [];
  let currentGroup: SubSegment[] = [];
  let groupMinX = 0;
  let groupMaxX = 0;

  const flushGroup = () => {
    if (currentGroup.length === 0) return;
    const isWordAr = currentGroup.some((s) => s.isArabic);
    const ordered = isWordAr
      ? [...currentGroup].sort((a, b) => b.startX - a.startX)
      : [...currentGroup].sort((a, b) => a.startX - b.startX);
    const joined = ordered.map((s) => s.str).join("");
    const cleanWord = cleanExtractedText(joined);
    if (cleanWord) {
      words.push({
        minX: groupMinX,
        maxX: groupMaxX,
        text: cleanWord,
      });
    }
    currentGroup = [];
  };

  for (const seg of allSegments) {
    if (currentGroup.length === 0) {
      currentGroup.push(seg);
      groupMinX = seg.startX;
      groupMaxX = seg.endX;
      continue;
    }

    const gap = seg.startX - groupMaxX;
    if (gap <= spaceThreshold) {
      currentGroup.push(seg);
      groupMinX = Math.min(groupMinX, seg.startX);
      groupMaxX = Math.max(groupMaxX, seg.endX);
    } else {
      flushGroup();
      currentGroup.push(seg);
      groupMinX = seg.startX;
      groupMaxX = seg.endX;
    }
  }
  flushGroup();

  return words;
}

/**
 * Reverses contiguous sub-runs matching `predicate` of length >= 2 in place.
 * Preserves logical reading order for embedded Arabic runs inside LTR lines
 * and embedded English/number runs inside RTL lines.
 */
function reverseSubRuns(
  words: ExtractedWord[],
  predicate: (w: ExtractedWord) => boolean
): ExtractedWord[] {
  const result: ExtractedWord[] = [];
  let run: ExtractedWord[] = [];

  const flushRun = () => {
    if (run.length > 1) {
      result.push(...run.reverse());
    } else if (run.length === 1) {
      result.push(run[0]);
    }
    run = [];
  };

  for (const w of words) {
    if (predicate(w)) {
      run.push(w);
    } else {
      flushRun();
      result.push(w);
    }
  }
  flushRun();

  return result;
}

/**
 * Assembles words of a visual line into proper reading order while keeping
 * embedded opposite-direction phrases in logical order.
 */
function assembleLineText(words: ExtractedWord[], isArabic: boolean): string {
  if (words.length === 0) return "";
  const sortedWords = [...words].sort((a, b) =>
    isArabic ? b.minX - a.minX : a.minX - b.minX
  );

  const orderedWords = isArabic
    ? reverseSubRuns(
        sortedWords,
        (w) => /[A-Za-z0-9]/.test(w.text) && !containsArabicText(w.text)
      )
    : reverseSubRuns(
        sortedWords,
        (w) => containsArabicText(w.text) && !/[A-Za-z]/.test(w.text)
      );

  return cleanExtractedText(orderedWords.map((w) => w.text).join(" "));
}

function computeLineColumnClusters(
  words: ExtractedWord[],
  isRtl: boolean,
  colGapThreshold = 24
): ColumnCluster[] {
  const sorted = [...words].sort((a, b) =>
    isRtl ? b.minX - a.minX : a.minX - b.minX
  );
  const columns: ColumnCluster[] = [];

  for (const w of sorted) {
    if (columns.length === 0) {
      columns.push({ minX: w.minX, maxX: w.maxX, text: w.text });
      continue;
    }
    const lastCol = columns[columns.length - 1];
    const gap = isRtl ? lastCol.minX - w.maxX : w.minX - lastCol.maxX;
    if (gap < colGapThreshold) {
      lastCol.minX = Math.min(lastCol.minX, w.minX);
      lastCol.maxX = Math.max(lastCol.maxX, w.maxX);
      lastCol.text += " " + w.text;
    } else {
      columns.push({ minX: w.minX, maxX: w.maxX, text: w.text });
    }
  }

  return columns;
}

function bandsFromClusters(
  columns: ColumnCluster[],
  isRtl: boolean
): ColumnBand[] {
  const bands: ColumnBand[] = [];
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    let minBound = -Infinity;
    let maxBound = Infinity;

    if (isRtl) {
      if (i > 0) {
        const prevCol = columns[i - 1];
        maxBound = (col.maxX + prevCol.minX) / 2;
      }
      if (i < columns.length - 1) {
        const nextCol = columns[i + 1];
        minBound = (col.minX + nextCol.maxX) / 2;
      }
    } else {
      if (i > 0) {
        const prevCol = columns[i - 1];
        minBound = (col.minX + prevCol.maxX) / 2;
      }
      if (i < columns.length - 1) {
        const nextCol = columns[i + 1];
        maxBound = (col.maxX + nextCol.minX) / 2;
      }
    }

    bands.push({
      index: i,
      name: col.text,
      minX: minBound,
      maxX: maxBound,
      colMinX: col.minX,
      colMaxX: col.maxX,
    });
  }

  return bands;
}

function buildColumnBands(
  words: ExtractedWord[],
  isRtl: boolean,
  colGapThreshold = 24
): ColumnBand[] {
  return bandsFromClusters(
    computeLineColumnClusters(words, isRtl, colGapThreshold),
    isRtl
  );
}

/**
 * Refines column split boundaries using full-row column clusters across the table
 * so narrow header labels (e.g., "Item") do not slice wide cells in data rows.
 */
function refineBandsAcrossRows(
  initialBands: ColumnBand[],
  rows: ExtractedLine[],
  isRtl: boolean,
  colGapThreshold: number,
  denseGapThreshold: number
): ColumnBand[] {
  const tryGap = (
    gapThreshold: number
  ): { bands: ColumnBand[]; matched: number } | null => {
    const aggMin = initialBands.map((b) => b.colMinX);
    const aggMax = initialBands.map((b) => b.colMaxX);
    let matchedFullRows = 0;

    for (const row of rows) {
      const clusters = computeLineColumnClusters(
        row.words,
        isRtl,
        gapThreshold
      );
      if (clusters.length === initialBands.length) {
        matchedFullRows++;
        for (let c = 0; c < clusters.length; c++) {
          aggMin[c] = Math.min(aggMin[c], clusters[c].minX);
          aggMax[c] = Math.max(aggMax[c], clusters[c].maxX);
        }
      }
    }

    if (matchedFullRows === 0) return null;

    // Ensure adjacent aggregated columns remain horizontally disjoint
    for (let c = 0; c < initialBands.length - 1; c++) {
      if (isRtl) {
        if (aggMin[c] <= aggMax[c + 1]) return null;
      } else if (aggMax[c] >= aggMin[c + 1]) {
        return null;
      }
    }

    const refinedClusters: ColumnCluster[] = initialBands.map((b, c) => ({
      minX: aggMin[c],
      maxX: aggMax[c],
      text: b.name,
    }));

    return {
      bands: bandsFromClusters(refinedClusters, isRtl),
      matched: matchedFullRows,
    };
  };

  const denseRes = tryGap(denseGapThreshold);
  const wideRes = tryGap(colGapThreshold);
  if (denseRes && (!wideRes || denseRes.matched >= wideRes.matched)) {
    return denseRes.bands;
  }
  return wideRes?.bands ?? initialBands;
}

function isStandalonePageNumberLine(
  line: ExtractedLine,
  pageHeight: number
): boolean {
  if (line.y >= pageHeight * 0.12 && line.y <= pageHeight * 0.88) {
    return false;
  }
  const trimmed = line.text.trim();
  if (/^[-–—]?\s*\d{1,4}\s*[-–—]?$/.test(trimmed)) {
    return true;
  }
  const inner = trimmed.replace(/^[-–—\s]+|[-–—\s]+$/g, "");
  return (
    inner.length >= 1 &&
    inner.length <= 7 &&
    /^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/i.test(
      inner
    )
  );
}

function isProseLikeLine(
  line: ExtractedLine,
  denseGapThreshold: number,
  pageWidth: number
): boolean {
  const lineBands = buildColumnBands(
    line.words,
    line.isArabic,
    denseGapThreshold
  );
  return lineBands.length <= 1 && line.maxX - line.minX > pageWidth * 0.55;
}

/**
 * Advanced Layout & Element Analyzer for Academic & Financial PDFs:
 * - Uses majority-character RTL detection and preserves embedded opposite-direction phrases
 * - Strips numeric and Roman-numeral page footers
 * - Detects genuine 2+ column tables with multi-row gutter refinement
 * - Coalesces wrapped headings, hanging-indent Bibliography citations, and body paragraphs
 */
export async function extractStructuredPageModels(
  pdfDoc: pdfjsLib.PDFDocumentProxy
): Promise<Record<number, ExtractedPageModel>> {
  const result: Record<number, ExtractedPageModel> = {};

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    try {
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const pageWidth = viewport.width;
      const pageHeight = viewport.height;

      const textContent = await page.getTextContent();
      const rawItems = (textContent.items as unknown[]).filter(
        (item): item is RawTextItem =>
          Boolean(
            item &&
              typeof item === "object" &&
              "str" in item &&
              typeof (item as { str: unknown }).str === "string"
          )
      );

      if (rawItems.length === 0) {
        result[pageNum] = {
          pageNumber: pageNum,
          width: pageWidth,
          height: pageHeight,
          blocks: [],
        };
        continue;
      }

      const lineMap: {
        y: number;
        height: number;
        items: RawTextItem[];
      }[] = [];

      for (const item of rawItems) {
        if (!item.str || !item.str.trim()) continue;
        const y = item.transform[5] ?? 0;
        const h = Math.max(
          Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0) ||
            Math.abs(item.height || 10),
          6
        );

        const target = lineMap.find(
          (l) => Math.abs(l.y - y) <= Math.max(l.height, h) * 0.45
        );
        if (target) {
          target.height = Math.max(target.height, h);
          target.items.push(item);
        } else {
          lineMap.push({
            y,
            height: h,
            items: [item],
          });
        }
      }

      lineMap.sort((a, b) => b.y - a.y);

      const sortedHeights = lineMap.map((l) => l.height).sort((a, b) => a - b);
      const medianH = sortedHeights[Math.floor(sortedHeights.length / 2)] || 10;

      const processedLines: ExtractedLine[] = lineMap
        .map((line) => {
          const isArabic = isLinePredominantlyArabic(line.items);
          const words = assembleLineWords(line.items, line.height);
          const text = assembleLineText(words, isArabic);
          const minX =
            words.length > 0 ? Math.min(...words.map((w) => w.minX)) : 0;
          const maxX =
            words.length > 0 ? Math.max(...words.map((w) => w.maxX)) : 0;

          const lineWidth = maxX - minX;
          const lineMidX = (minX + maxX) / 2;
          const pageMidX = pageWidth / 2;
          const centerOffset = Math.abs(lineMidX - pageMidX);

          let align: "center" | "left" | "right" | "justify" = isArabic
            ? "right"
            : "left";
          if (lineWidth < pageWidth * 0.58 && centerOffset < 20) {
            align = "center";
          }

          return {
            y: line.y,
            height: line.height,
            minX,
            maxX,
            isArabic,
            words,
            text,
            align,
            items: line.items,
          };
        })
        .filter(
          (l) =>
            l.text.trim().length > 0 &&
            !isStandalonePageNumberLine(l, pageHeight)
        );

      const bodyCandidateLines = processedLines.filter(
        (l) => l.height / medianH < 1.15 && l.maxX - l.minX > pageWidth * 0.35
      );
      let bodyMinX = 0;
      let bodyMaxX = pageWidth;
      let typicalBodyWidth = 0;

      if (bodyCandidateLines.length > 0) {
        const sortedMins = bodyCandidateLines
          .map((l) => l.minX)
          .sort((a, b) => a - b);
        const sortedMaxs = bodyCandidateLines
          .map((l) => l.maxX)
          .sort((a, b) => a - b);
        bodyMinX = sortedMins[Math.floor(sortedMins.length * 0.15)];
        bodyMaxX = sortedMaxs[Math.floor(sortedMaxs.length * 0.85)];
        typicalBodyWidth = Math.max(0, bodyMaxX - bodyMinX);

        // Symmetric centering check prevents hanging-indent lines from triggering center align
        for (const l of processedLines) {
          const w = l.maxX - l.minX;
          const leftGap = l.minX - bodyMinX;
          const rightGap = bodyMaxX - l.maxX;
          const centerOff = Math.abs((l.minX + l.maxX) / 2 - pageWidth / 2);
          if (
            w < typicalBodyWidth * 0.82 &&
            leftGap > 24 &&
            rightGap > 24 &&
            Math.abs(leftGap - rightGap) < 24 &&
            centerOff < 20
          ) {
            l.align = "center";
          } else {
            l.align = l.isArabic ? "right" : "left";
          }
        }
      }

      const colGapThreshold = Math.max(24, medianH * 2.2);
      const denseGapThreshold = Math.max(8, medianH * 0.72);
      const blocks: ExtractedBlock[] = [];
      let lastLineMeta: {
        y: number;
        height: number;
        width: number;
        minX: number;
        maxX: number;
        isRtl: boolean;
        text: string;
      } | null = null;

      const tryEmitOrMergeHeading = (
        targetType: "title" | "heading" | "subheading",
        line: ExtractedLine,
        lineWidth: number
      ): void => {
        const prevBlock = blocks[blocks.length - 1];
        if (
          prevBlock &&
          prevBlock.type === targetType &&
          prevBlock.isRtl === line.isArabic &&
          lastLineMeta !== null &&
          lastLineMeta.y - line.y <=
            Math.max(lastLineMeta.height, line.height) * 2.0 &&
          !NUMBERED_HEADING_PREFIX_REGEX.test(line.text.trim())
        ) {
          prevBlock.content = `${prevBlock.content} ${line.text}`;
          prevBlock.rawLines.push(line.text);
        } else {
          blocks.push({
            type: targetType,
            align: line.align,
            isRtl: line.isArabic,
            content: line.text,
            rawLines: [line.text],
          });
        }
        lastLineMeta = {
          y: line.y,
          height: line.height,
          width: lineWidth,
          minX: line.minX,
          maxX: line.maxX,
          isRtl: line.isArabic,
          text: line.text,
        };
      };

      let i = 0;
      while (i < processedLines.length) {
        const line = processedLines[i];
        const fontRatio = line.height / medianH;
        const lineWidth = line.maxX - line.minX;

        if (
          line.text.includes("Page 1 of") ||
          line.text.includes("Page ") ||
          line.text.includes("Generated on")
        ) {
          blocks.push({
            type: "paragraph",
            align: "center",
            isRtl: line.isArabic,
            content: line.text,
            rawLines: [line.text],
          });
          lastLineMeta = null;
          i++;
          continue;
        }

        // Title detection (Page 1 prominent heading or centered title)
        if (
          pageNum === 1 &&
          (blocks.length === 0 || blocks[blocks.length - 1]?.type === "title") &&
          (fontRatio >= 1.15 ||
            (line.align === "center" && line.text.length < 140))
        ) {
          tryEmitOrMergeHeading("title", line, lineWidth);
          i++;
          continue;
        }

        // Section headings
        if (
          line.text.startsWith("معلومات اضافيه") ||
          line.text.startsWith("معلومات اضافية") ||
          fontRatio >= 1.25
        ) {
          tryEmitOrMergeHeading("heading", line, lineWidth);
          i++;
          continue;
        }

        const isMetadataLine =
          line.text.includes(":") &&
          (line.text.includes("التاريخ") ||
            line.text.includes("القيد") ||
            line.text.includes("الوصف") ||
            line.text.includes("Date") ||
            line.text.includes("Reference"));

        const isTocDottedLine = /\.{4,}/.test(line.text);
        const prevBlockText =
          blocks.length > 0 ? blocks[blocks.length - 1].content.trim() : "";
        const precededByTableCaption = /^(?:Tab\.|Table|جدول)\s*\d*/i.test(
          prevBlockText
        );

        // Strict Multi-Row Table Detection (2+ columns)
        const initialClusters = computeLineColumnClusters(
          line.words,
          line.isArabic,
          colGapThreshold
        );
        const bands = bandsFromClusters(initialClusters, line.isArabic);
        const nonEmptyBands = bands.filter((b) => b.name.trim().length > 0);

        const eligible2Col =
          bands.length === 2 &&
          (precededByTableCaption ||
            (line.text.includes("الاسم") && line.text.includes("القيمة")) ||
            initialClusters[0].maxX < pageWidth * 0.55);

        if (
          !isMetadataLine &&
          !isTocDottedLine &&
          nonEmptyBands.length >= 2 &&
          (bands.length >= 3 || eligible2Col)
        ) {
          let tableEnd = i + 1;
          while (tableEnd < processedLines.length) {
            const nextLine = processedLines[tableEnd];
            const prevLine = processedLines[tableEnd - 1];
            const nextTrim = nextLine.text.trim();
            if (
              nextLine.text.startsWith("معلومات") ||
              nextLine.text.includes("Page ") ||
              nextLine.text.includes("Generated on") ||
              /^(?:Source|المصدر)\s*:/i.test(nextTrim) ||
              /^(?:Fig\.|Figure|Tab\.|Table)\s+\d+/i.test(nextTrim) ||
              /\.{4,}/.test(nextTrim) ||
              nextLine.height / medianH >= 1.25 ||
              prevLine.y - nextLine.y > medianH * 3.2 ||
              isProseLikeLine(nextLine, denseGapThreshold, pageWidth)
            ) {
              break;
            }
            tableEnd++;
          }

          const rowSlice = processedLines.slice(i, tableEnd);
          const aligned2ColCount =
            bands.length === 2 && !precededByTableCaption
              ? rowSlice.filter((r) => {
                  const cs = computeLineColumnClusters(
                    r.words,
                    line.isArabic,
                    colGapThreshold
                  );
                  return (
                    cs.length === 2 &&
                    Math.abs(cs[1].minX - initialClusters[1].minX) <= 20
                  );
                }).length
              : rowSlice.length;

          const passes2ColCheck =
            bands.length >= 3 ||
            precededByTableCaption ||
            (line.text.includes("الاسم") && line.text.includes("القيمة")) ||
            aligned2ColCount >= 3;

          if (tableEnd - i >= 2 && passes2ColCheck) {
            const refinedBands = refineBandsAcrossRows(
              bands,
              rowSlice,
              line.isArabic,
              colGapThreshold,
              denseGapThreshold
            );

            let multiColRowCount = 0;
            const tableRows: string[][] = [];
            let currentRow: string[] = Array(refinedBands.length).fill("");

            for (const rLine of rowSlice) {
              const lineCols: string[] = Array(refinedBands.length).fill("");

              for (const w of rLine.words) {
                const midX = (w.minX + w.maxX) / 2;
                const band = refinedBands.find(
                  (b) => midX >= b.minX && midX < b.maxX
                );
                if (band) {
                  lineCols[band.index] =
                    (lineCols[band.index] ? lineCols[band.index] + " " : "") +
                    w.text;
                }
              }

              const populatedCols = lineCols.filter(Boolean).length;
              if (populatedCols >= 2) {
                multiColRowCount++;
              }

              const hasAnchor = Boolean(
                lineCols[0] ||
                  (refinedBands.length > 2 && lineCols[2]) ||
                  (refinedBands.length > 3 && lineCols[3])
              );
              if (hasAnchor) {
                if (currentRow.some((c) => c.length > 0)) {
                  tableRows.push(currentRow);
                }
                currentRow = [...lineCols];
              } else {
                for (let c = 0; c < refinedBands.length; c++) {
                  if (lineCols[c]) {
                    currentRow[c] =
                      (currentRow[c] ? currentRow[c] + "<br/>" : "") +
                      lineCols[c];
                  }
                }
              }
            }
            if (currentRow.some((c) => c.length > 0)) {
              tableRows.push(currentRow);
            }

            if (multiColRowCount >= 2 && tableRows.length >= 2) {
              blocks.push({
                type: "table",
                align: "center",
                isRtl: line.isArabic,
                content: tableRows.map((r) => r.join(" | ")).join("\n"),
                tableRows,
                rawLines: rowSlice.map((l) => l.text),
              });
              lastLineMeta = null;
              i = tableEnd;
              continue;
            }
          }
        }

        // Subtable (2 or 3 columns like "الاسم | القيمة")
        if (
          bands.length >= 2 &&
          line.text.includes("الاسم") &&
          line.text.includes("القيمة")
        ) {
          blocks.push({
            type: "table",
            align: "center",
            isRtl: line.isArabic,
            content: bands.map((b) => b.name).join(" | "),
            tableRows: [bands.map((b) => b.name)],
            rawLines: [line.text],
          });
          lastLineMeta = null;
          i++;
          continue;
        }

        // Subheading
        if (
          fontRatio >= 1.1 ||
          (/^(\d+(\.\d+)*|[IVX]+)\.?\s+[A-Z\u0600-\u06FF]/.test(line.text) &&
            line.text.length < 85 &&
            !isTocDottedLine)
        ) {
          tryEmitOrMergeHeading("subheading", line, lineWidth);
          i++;
          continue;
        }

        // Body paragraph: coalesce wrapped lines AND hanging-indent citations/items
        const lastBlock = blocks[blocks.length - 1];
        if (
          lastBlock &&
          lastBlock.type === "paragraph" &&
          lastBlock.isRtl === line.isArabic &&
          lastBlock.align !== "center" &&
          line.align !== "center" &&
          lastLineMeta !== null
        ) {
          const dy = lastLineMeta.y - line.y;
          const maxLineH = Math.max(lastLineMeta.height, line.height);
          const isSmallGap = dy <= maxLineH * 2.15;

          const prevText = lastLineMeta.text.trim();
          const currText = line.text.trim();
          const isDottedLeader =
            /\.{4,}/.test(prevText) || /\.{4,}/.test(currText);
          const isNewStructuredItem = NEW_STRUCTURED_LINE_REGEX.test(currText);

          const prevEndedShort =
            typicalBodyWidth > 0 &&
            lastLineMeta.width < typicalBodyWidth * 0.84 &&
            /[.!?؟:)"'»]$/.test(prevText);

          const prevIndent = lastLineMeta.isRtl
            ? Math.max(0, bodyMaxX - lastLineMeta.maxX)
            : Math.max(0, lastLineMeta.minX - bodyMinX);
          const currIndent = line.isArabic
            ? Math.max(0, bodyMaxX - line.maxX)
            : Math.max(0, line.minX - bodyMinX);

          const returnedToMargin =
            typicalBodyWidth > 0 &&
            prevIndent > medianH * 1.0 &&
            currIndent <= medianH * 0.7;

          const isFirstLineParagraphIndent =
            typicalBodyWidth > 0 &&
            prevIndent <= medianH * 0.8 &&
            currIndent > medianH * 1.0 &&
            lastLineMeta.width < typicalBodyWidth * 0.94 &&
            /[.!?؟:)"'»]$/.test(prevText) &&
            !/\b[A-Z]\.$/.test(prevText);

          if (
            isSmallGap &&
            !isDottedLeader &&
            !isNewStructuredItem &&
            !returnedToMargin &&
            !prevEndedShort &&
            !isFirstLineParagraphIndent
          ) {
            const endsWithHyphen =
              lastBlock.content.endsWith("-") &&
              !lastBlock.content.endsWith("--");
            lastBlock.content = endsWithHyphen
              ? `${lastBlock.content}${line.text}`
              : `${lastBlock.content} ${line.text}`;
            lastBlock.rawLines.push(line.text);
            lastLineMeta = {
              y: line.y,
              height: line.height,
              width: lineWidth,
              minX: line.minX,
              maxX: line.maxX,
              isRtl: line.isArabic,
              text: line.text,
            };
            i++;
            continue;
          }
        }

        blocks.push({
          type: "paragraph",
          align: line.align,
          isRtl: line.isArabic,
          content: line.text,
          rawLines: [line.text],
        });
        lastLineMeta = {
          y: line.y,
          height: line.height,
          width: lineWidth,
          minX: line.minX,
          maxX: line.maxX,
          isRtl: line.isArabic,
          text: line.text,
        };
        i++;
      }

      result[pageNum] = {
        pageNumber: pageNum,
        width: pageWidth,
        height: pageHeight,
        blocks,
      };
    } catch {
      result[pageNum] = {
        pageNumber: pageNum,
        width: 612,
        height: 792,
        blocks: [],
      };
    }
  }

  return result;
}
