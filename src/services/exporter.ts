import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import {
  isTauriRuntime,
  type HighlightRecord,
  type PaperRecord,
} from "./annotationTypes";
import { extractFileName } from "./pdfManager";
import { detectTextDirection } from "./arabicTextUtils";
import type { ExtractedBlock, ExtractedPageModel } from "./pdfStructureExtractor";

export type ExportFormat = "markdown" | "html" | "xml";

/**
 * Escapes characters that could break XML/HTML tag attributes or element bodies.
 */
function escapeXml(value: string): string {
  return value
    .replace(/[\uE000-\uF8FF]+/g, " ر.س ")
    .replace(/رضيبة/g, "ضريبة")
    .replace(/المحاسيب/g, "المحاسبي")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function renderCellHtml(value: string): string {
  return escapeXml(value).replace(/&lt;br\s*\/?&gt;/gi, "<br/>");
}

function indentMultiline(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => `${pad}${line}`)
    .join("\n");
}

/**
 * Builds a flexible regex that matches Arabic words despite variations in
 * alef/hamza (أ، إ، آ، ا), yaa/alef maksura (ي، ى), taa marbuta/haa (ة، ه),
 * tatweel (ـ), and diacritics/tashkeel.
 */
function buildArabicFlexibleRegex(phrase: string): RegExp | null {
  const normalizedPhrase = phrase
    .trim()
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+([.,;:!?)])/g, "$1");
  const words = normalizedPhrase.split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;

  const wordPatterns = words.map((w) => {
    let pat = "";
    for (const ch of w) {
      if (ch === "-") {
        pat += "\\s*-\\s*";
        continue;
      }
      if (/[.,;:!?)]/.test(ch)) {
        pat += `\\s*\\${ch}`;
        continue;
      }
      if (/[أإآا]/.test(ch)) {
        pat += "[أإآا]";
      } else if (/[يى]/.test(ch)) {
        pat += "[يى]";
      } else if (/[ةه]/.test(ch)) {
        pat += "[ةه]";
      } else if (ch === "ـ") {
        pat += "ـ*";
      } else {
        pat += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      }
      pat += "[\u064B-\u065F\u0670]*";
    }
    return pat;
  });

  try {
    return new RegExp(
      `(?<=^|[\\s\\p{P}<>|])${wordPatterns.join("[\\s\\r\\n]+")}(?=[\\s\\p{P}<>|]|$)`,
      "gui"
    );
  } catch {
    return new RegExp(wordPatterns.join("[\\s\\r\\n]+"), "gi");
  }
}

function collapseForMatch(input: string, skipHtmlMarkup = false): {
  collapsed: string;
  indexMap: number[];
} {
  let collapsed = "";
  const indexMap: number[] = [];
  let inTag = false;
  let markDepth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (skipHtmlMarkup) {
      if (input.startsWith("<mark", i)) {
        markDepth++;
      } else if (input.startsWith("</mark>", i) && markDepth > 0) {
        markDepth--;
        i += 6;
        continue;
      }
      if (ch === "<") {
        inTag = true;
        continue;
      }
      if (ch === ">" && inTag) {
        inTag = false;
        continue;
      }
      if (inTag || markDepth > 0) {
        continue;
      }
    }

    if (/\s/.test(ch) || /[\u064B-\u065F\u0670\u0640]/.test(ch)) {
      continue;
    }

    let norm = ch.toLowerCase();
    if (norm === "أ" || norm === "إ" || norm === "آ") norm = "ا";
    else if (norm === "ى") norm = "ي";
    else if (norm === "ة") norm = "ه";

    collapsed += norm;
    indexMap.push(i);
  }

  return { collapsed, indexMap };
}

/**
 * Matches `rawQuote` against `text` ignoring intra-word kerning spaces and line breaks,
 * returning exact [start, end) slice indices in `text`.
 */
function findCollapsedSpan(
  text: string,
  rawQuote: string,
  skipHtmlMarkup = false
): { start: number; end: number } | null {
  const quoteCollapsed = collapseForMatch(rawQuote, false).collapsed;
  if (quoteCollapsed.length < 4) return null;

  const { collapsed: textCollapsed, indexMap } = collapseForMatch(
    text,
    skipHtmlMarkup
  );

  let searchFrom = 0;
  while (searchFrom <= textCollapsed.length - quoteCollapsed.length) {
    const pos = textCollapsed.indexOf(quoteCollapsed, searchFrom);
    if (pos === -1) return null;

    const start = indexMap[pos];
    const end = indexMap[pos + quoteCollapsed.length - 1] + 1;

    if (quoteCollapsed.length < 12) {
      const charBefore = start > 0 ? text[start - 1] : "";
      const charAfter = end < text.length ? text[end] : "";
      const boundaryBefore = !charBefore || !/[\p{L}\p{N}]/u.test(charBefore);
      const boundaryAfter = !charAfter || !/[\p{L}\p{N}]/u.test(charAfter);
      if (!boundaryBefore || !boundaryAfter) {
        searchFrom = pos + 1;
        continue;
      }
    }

    return { start, end };
  }

  return null;
}

function findCrossBlockCollapsedSpan<T extends { isTable: boolean }>(
  entries: T[],
  quoteCollapsed: string,
  getBody: (entry: T) => string,
  skipHtmlMarkup: boolean
): {
  startBlockIdx: number;
  startCharIdx: number;
  endBlockIdx: number;
  endCharIdx: number;
} | null {
  if (quoteCollapsed.length < 12) return null;

  let runStart = 0;
  while (runStart < entries.length) {
    if (entries[runStart].isTable) {
      runStart++;
      continue;
    }
    let runEnd = runStart;
    while (runEnd < entries.length && !entries[runEnd].isTable) {
      runEnd++;
    }

    let combinedCollapsed = "";
    const charRefs: { blockIdx: number; charIdx: number }[] = [];
    for (let bIdx = runStart; bIdx < runEnd; bIdx++) {
      const { collapsed, indexMap } = collapseForMatch(
        getBody(entries[bIdx]),
        skipHtmlMarkup
      );
      for (let k = 0; k < collapsed.length; k++) {
        combinedCollapsed += collapsed[k];
        charRefs.push({ blockIdx: bIdx, charIdx: indexMap[k] });
      }
    }

    const pos = combinedCollapsed.indexOf(quoteCollapsed);
    if (pos !== -1) {
      const startRef = charRefs[pos];
      const endRef = charRefs[pos + quoteCollapsed.length - 1];
      if (startRef.blockIdx < endRef.blockIdx) {
        return {
          startBlockIdx: startRef.blockIdx,
          startCharIdx: startRef.charIdx,
          endBlockIdx: endRef.blockIdx,
          endCharIdx: endRef.charIdx,
        };
      }
    }

    runStart = runEnd;
  }

  return null;
}

function computeTotalExportPages(
  paper: PaperRecord,
  sortedHighlights: HighlightRecord[],
  pageTexts: Record<number, string>,
  structuredPages: Record<number, ExtractedPageModel>
): number {
  const maxPageFromTexts = Math.max(
    ...Object.keys(pageTexts).map((k) => Number(k) || 0),
    ...Object.keys(structuredPages).map((k) => Number(k) || 0),
    0
  );
  const maxPageFromHighlights = sortedHighlights.reduce(
    (m, h) => Math.max(m, h.page_number || 0),
    0
  );
  return Math.max(
    paper.page_count || 0,
    maxPageFromTexts,
    maxPageFromHighlights
  );
}

/**
 * Builds the inline LLM-friendly annotation marker for Markdown format.
 * Format preferred by LLMs and AIs: ==highlighted text== [Note: researcher comment | #tag]
 */
function formatInlineMarkdownAnnotation(
  hl: HighlightRecord,
  matchedText: string
): string {
  const tagCsv = hl.tags?.map((t) => `#${t.name}`).join(" ") || "";
  const noteText = hl.note?.trim();

  let annotationMeta = "";
  if (noteText && tagCsv) {
    annotationMeta = ` [Note: ${noteText} | ${tagCsv}]`;
  } else if (noteText) {
    annotationMeta = ` [Note: ${noteText}]`;
  } else if (tagCsv) {
    annotationMeta = ` [${tagCsv}]`;
  }

  return `==${matchedText}==${annotationMeta}`;
}

/**
 * Embeds all page highlights directly into the text fragment for Markdown.
 */
function applyInlineMarkdownHighlights(
  text: string,
  pageHls: HighlightRecord[],
  matchedHlIds: Set<string>
): string {
  let result = text;

  for (const hl of pageHls) {
    if (matchedHlIds.has(hl.id)) continue;
    if (hl.type === "note" || hl.type === "freetext" || hl.type === "ink") {
      continue;
    }
    const rawQuote = hl.text_content.trim();
    if (!rawQuote) continue;

    // 1. Try Arabic-flexible regex with boundary check
    const regex = buildArabicFlexibleRegex(rawQuote);
    if (regex) {
      const match = regex.exec(result);
      if (match && match.index !== undefined) {
        matchedHlIds.add(hl.id);
        const matchedText = match[0];
        const replacement = formatInlineMarkdownAnnotation(hl, matchedText);
        result =
          result.slice(0, match.index) +
          replacement +
          result.slice(match.index + matchedText.length);
        continue;
      }
    }

    // 2. Direct exact match fallback (for multi-word phrases)
    if (rawQuote.includes(" ") && result.includes(rawQuote)) {
      matchedHlIds.add(hl.id);
      const replacement = formatInlineMarkdownAnnotation(hl, rawQuote);
      result = result.replace(rawQuote, replacement);
      continue;
    }

    // 3. Kerning-tolerant whitespace-collapsed index-mapped fallback
    const span = findCollapsedSpan(result, rawQuote, false);
    if (span) {
      matchedHlIds.add(hl.id);
      const matchedText = result.slice(span.start, span.end);
      const replacement = formatInlineMarkdownAnnotation(hl, matchedText);
      result =
        result.slice(0, span.start) + replacement + result.slice(span.end);
      continue;
    }
  }

  return result;
}

/**
 * 1. MARKDOWN SERIALIZER (Clean, AI-Optimized Format with Inline Embedded Annotations, No Top Metadata Banner, No Bottom Stats)
 */
export function serializePaperToMarkdown(
  paper: PaperRecord,
  highlights: HighlightRecord[],
  pageTexts: Record<number, string> = {},
  structuredPages: Record<number, ExtractedPageModel> = {}
): string {
  const sortedHighlights = [...highlights].sort((a, b) =>
    a.page_number !== b.page_number
      ? a.page_number - b.page_number
      : a.created_at.localeCompare(b.created_at)
  );

  const highlightsByPage = new Map<number, HighlightRecord[]>();
  for (const hl of sortedHighlights) {
    const list = highlightsByPage.get(hl.page_number) ?? [];
    list.push(hl);
    highlightsByPage.set(hl.page_number, list);
  }

  const totalPages = computeTotalExportPages(
    paper,
    sortedHighlights,
    pageTexts,
    structuredPages
  );

  const pageSections: string[] = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const pageHls = highlightsByPage.get(pageNum) ?? [];
    const structPage = structuredPages[pageNum];
    const rawText = pageTexts[pageNum] ?? "";

    if (
      !rawText.trim() &&
      (!structPage || structPage.blocks.length === 0) &&
      pageHls.length === 0
    ) {
      continue;
    }

    const matchedHlIds = new Set<string>();
    const pageMdParts: string[] = [];

    if (structPage && structPage.blocks && structPage.blocks.length > 0) {
      type MdEntry =
        | { isTable: true; rendered: string }
        | { isTable: false; prefix: string; body: string };

      const entries: MdEntry[] = [];

      for (const block of structPage.blocks) {
        if (block.type === "table" && block.tableRows && block.tableRows.length > 0) {
          const maxCols = Math.max(...block.tableRows.map((r) => r.length));
          const formattedRows = block.tableRows.map((r) => {
            const row = r.map((cell) =>
              applyInlineMarkdownHighlights(cell.trim(), pageHls, matchedHlIds)
            );
            while (row.length < maxCols) row.push("");
            return row;
          });

          const header = formattedRows[0];
          const sep = Array(maxCols).fill("---");
          const rowsMd = [
            `| ${header.join(" | ")} |`,
            `| ${sep.join(" | ")} |`,
            ...formattedRows.slice(1).map((r) => `| ${r.join(" | ")} |`),
          ];
          entries.push({ isTable: true, rendered: rowsMd.join("\n") });
        } else {
          const body = applyInlineMarkdownHighlights(
            block.content,
            pageHls,
            matchedHlIds
          );
          const prefix =
            block.type === "title"
              ? "# "
              : block.type === "heading"
              ? "## "
              : block.type === "subheading"
              ? "### "
              : "";
          entries.push({ isTable: false, prefix, body });
        }
      }

      // Cross-block inline highlight matching for highlights spanning consecutive blocks
      for (const hl of pageHls) {
        if (matchedHlIds.has(hl.id)) continue;
        if (hl.type === "note" || hl.type === "freetext" || hl.type === "ink") {
          continue;
        }
        const quoteCollapsed = collapseForMatch(hl.text_content, false).collapsed;
        const span = findCrossBlockCollapsedSpan(
          entries,
          quoteCollapsed,
          (e) => (e.isTable ? "" : e.body),
          false
        );
        if (!span) continue;

        const startEntry = entries[span.startBlockIdx];
        const endEntry = entries[span.endBlockIdx];
        if (startEntry.isTable || endEntry.isTable) continue;

        const startSlice = startEntry.body.slice(span.startCharIdx);
        const endSlice = endEntry.body.slice(0, span.endCharIdx + 1);
        let safe = !startSlice.includes("==") && !endSlice.includes("==");
        for (let mid = span.startBlockIdx + 1; mid < span.endBlockIdx; mid++) {
          const midEntry = entries[mid];
          if (midEntry.isTable || midEntry.body.includes("==")) {
            safe = false;
            break;
          }
        }
        if (!safe) continue;

        matchedHlIds.add(hl.id);
        startEntry.body = `${startEntry.body.slice(0, span.startCharIdx)}==${startSlice}==`;
        for (let mid = span.startBlockIdx + 1; mid < span.endBlockIdx; mid++) {
          const midEntry = entries[mid];
          if (!midEntry.isTable) {
            midEntry.body = `==${midEntry.body}==`;
          }
        }
        endEntry.body = `${formatInlineMarkdownAnnotation(
          hl,
          endSlice
        )}${endEntry.body.slice(span.endCharIdx + 1)}`;
      }

      for (const entry of entries) {
        pageMdParts.push(
          entry.isTable ? entry.rendered : `${entry.prefix}${entry.body}`
        );
      }
    } else {
      // Fallback parsing from raw text
      const annotatedRaw = applyInlineMarkdownHighlights(
        rawText,
        pageHls,
        matchedHlIds
      );
      pageMdParts.push(annotatedRaw);
    }

    // Append standalone annotations (note, freetext, ink) and any unmatched text markups
    const unmatched = pageHls.filter((hl) => !matchedHlIds.has(hl.id));
    if (unmatched.length > 0) {
      const unmatchedLines = unmatched.map((hl) => {
        const tagStr = hl.tags?.map((t) => `#${t.name}`).join(" ");
        const noteStr = hl.note
          ? ` [Note: ${hl.note}${tagStr ? ` | ${tagStr}` : ""}]`
          : tagStr
          ? ` [${tagStr}]`
          : "";
        if (hl.type === "note") {
          return `> **[Sticky Note]** ${hl.note || hl.text_content}${tagStr ? ` [${tagStr}]` : ""}`;
        }
        if (hl.type === "freetext") {
          return `> **[FreeText]** ${hl.text_content}${noteStr}`;
        }
        if (hl.type === "ink") {
          return `> **[Drawing]** ${hl.note || hl.text_content}${tagStr ? ` [${tagStr}]` : ""}`;
        }
        return `> ==${hl.text_content}==${noteStr}`;
      });
      pageMdParts.push(unmatchedLines.join("\n\n"));
    }

    pageSections.push(pageMdParts.join("\n\n"));
  }

  // Return clean markdown content directly (no YAML frontmatter at top, no stats at bottom)
  return pageSections.join("\n\n---\n\n");
}

/**
 * Searches `html` for the first match returned by `matcher` strictly inside plain
 * text runs outside HTML tags (`<...>`) and outside existing `<mark>...</mark>` blocks.
 */
function findMatchOutsideHtmlMarkup(
  html: string,
  matcher: (segment: string) => { index: number; length: number } | null
): { start: number; end: number } | null {
  let i = 0;
  let inTag = false;
  let markDepth = 0;
  let segmentStart = -1;

  const testSegment = (endIdx: number): { start: number; end: number } | null => {
    if (segmentStart === -1 || endIdx <= segmentStart) {
      segmentStart = -1;
      return null;
    }
    const segment = html.slice(segmentStart, endIdx);
    const hit = matcher(segment);
    const base = segmentStart;
    segmentStart = -1;
    if (!hit || hit.length <= 0) return null;
    return {
      start: base + hit.index,
      end: base + hit.index + hit.length,
    };
  };

  while (i < html.length) {
    if (!inTag && html.startsWith("<mark", i) && /[\s>]/.test(html[i + 5] || "")) {
      const hit = testSegment(i);
      if (hit) return hit;
      markDepth++;
      inTag = true;
      i++;
      continue;
    }

    if (!inTag && html.startsWith("</mark>", i) && markDepth > 0) {
      markDepth--;
      i += 7;
      continue;
    }

    const ch = html[i];
    if (ch === "<") {
      const hit = testSegment(i);
      if (hit) return hit;
      inTag = true;
      i++;
      continue;
    }

    if (ch === ">" && inTag) {
      inTag = false;
      i++;
      continue;
    }

    if (!inTag && markDepth === 0 && segmentStart === -1) {
      segmentStart = i;
    }
    i++;
  }

  return testSegment(html.length);
}

/**
 * Applies highlights into an HTML fragment (paragraphs, headings, or table cells).
 */
function applyInlineHighlightsToHtml(
  htmlFragment: string,
  pageHls: HighlightRecord[],
  matchedHlIds: Set<string>
): string {
  let result = htmlFragment;

  for (const hl of pageHls) {
    if (matchedHlIds.has(hl.id)) continue;
    if (hl.type === "note" || hl.type === "freetext" || hl.type === "ink") {
      continue;
    }
    const rawQuote = hl.text_content.trim();
    if (!rawQuote) continue;

    const escapedQuote = escapeXml(rawQuote);
    const pinBadge =
      hl.note || (hl.tags && hl.tags.length > 0)
        ? `<span class="note-pin" title="ملاحظة: ${escapeXml(hl.note || "")}">💬</span>`
        : "";

    const tagSpans = hl.tags
      .map((t) =>
        t.sub
          ? `<span class="tooltip-tag">#${escapeXml(t.main)} › ${escapeXml(t.sub)}</span>`
          : `<span class="tooltip-tag">#${escapeXml(t.main)}</span>`
      )
      .join(" ");

    const tooltipHtml = `<span class="note-tooltip" role="tooltip"><span class="tooltip-header"><span class="dot" style="background-color: ${hl.color};"></span> أوراق · ص ${hl.page_number}</span>${hl.note ? `<span class="tooltip-body">${escapeXml(hl.note)}</span>` : ""}${tagSpans ? `<span class="tooltip-tags">${tagSpans}</span>` : ""}</span>`;

    // 1. Arabic-tolerant flexible regex match with boundary check (strictly outside HTML markup)
    const regex = buildArabicFlexibleRegex(rawQuote);
    if (regex) {
      const span = findMatchOutsideHtmlMarkup(result, (segment) => {
        regex.lastIndex = 0;
        const match = regex.exec(segment);
        if (match && match.index !== undefined) {
          return { index: match.index, length: match[0].length };
        }
        return null;
      });
      if (span) {
        matchedHlIds.add(hl.id);
        const matchedText = result.slice(span.start, span.end);
        const replacement = `<mark class="pdf-highlight" data-type="${hl.type}" style="--hl-color: ${hl.color}; background-color: ${hl.color};" data-hl-id="${hl.id}" tabindex="0">${matchedText}${pinBadge}${tooltipHtml}</mark>`;
        result =
          result.slice(0, span.start) + replacement + result.slice(span.end);
        continue;
      }
    }

    // 2. Direct exact match fallback (for multi-word phrases, strictly outside HTML markup)
    if (rawQuote.includes(" ")) {
      const span = findMatchOutsideHtmlMarkup(result, (segment) => {
        const idx = segment.indexOf(escapedQuote);
        return idx !== -1 ? { index: idx, length: escapedQuote.length } : null;
      });
      if (span) {
        matchedHlIds.add(hl.id);
        const replacement = `<mark class="pdf-highlight" data-type="${hl.type}" style="--hl-color: ${hl.color}; background-color: ${hl.color};" data-hl-id="${hl.id}" tabindex="0">${escapedQuote}${pinBadge}${tooltipHtml}</mark>`;
        result =
          result.slice(0, span.start) + replacement + result.slice(span.end);
        continue;
      }
    }

    // 3. Kerning-tolerant whitespace-collapsed index-mapped fallback
    const span = findCollapsedSpan(result, escapedQuote, true);
    if (span) {
      matchedHlIds.add(hl.id);
      const matchedText = result.slice(span.start, span.end);
      const replacement = `<mark class="pdf-highlight" data-type="${hl.type}" style="--hl-color: ${hl.color}; background-color: ${hl.color};" data-hl-id="${hl.id}" tabindex="0">${matchedText}${pinBadge}${tooltipHtml}</mark>`;
      result =
        result.slice(0, span.start) + replacement + result.slice(span.end);
      continue;
    }
  }

  return result;
}

/**
 * 2. HTML SERIALIZER (Exact Annotated PDF Replica with Page Sheets, True Highlights, Tooltips & Comments Drawer)
 */
export function serializePaperToHtml(
  paper: PaperRecord,
  highlights: HighlightRecord[],
  pageTexts: Record<number, string> = {},
  structuredPages: Record<number, ExtractedPageModel> = {}
): string {
  const authors = paper.authors?.trim() || "Unknown Authors";
  const docDir = detectTextDirection(paper.title);

  const sortedHighlights = [...highlights].sort((a, b) =>
    a.page_number !== b.page_number
      ? a.page_number - b.page_number
      : a.created_at.localeCompare(b.created_at)
  );

  const highlightsByPage = new Map<number, HighlightRecord[]>();
  for (const hl of sortedHighlights) {
    const list = highlightsByPage.get(hl.page_number) ?? [];
    list.push(hl);
    highlightsByPage.set(hl.page_number, list);
  }

  const totalPages = computeTotalExportPages(
    paper,
    sortedHighlights,
    pageTexts,
    structuredPages
  );

  const pageHtmlList: string[] = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const pageHls = highlightsByPage.get(pageNum) ?? [];
    const structPage = structuredPages[pageNum];
    const rawText = pageTexts[pageNum] ?? "";

    if (
      !rawText.trim() &&
      (!structPage || structPage.blocks.length === 0) &&
      pageHls.length === 0
    ) {
      continue;
    }

    const matchedHlIds = new Set<string>();
    const pageElements: string[] = [];

    if (structPage && structPage.blocks && structPage.blocks.length > 0) {
      type HtmlEntry =
        | { isTable: true; html: string }
        | {
            isTable: false;
            tag: "h1" | "h2" | "h3" | "p";
            className: string;
            alignAttr: string;
            dirAttr: string;
            bodyHtml: string;
          };

      const htmlEntries: HtmlEntry[] = [];

      for (const block of structPage.blocks) {
        if (block.type === "table" && block.tableRows && block.tableRows.length > 0) {
          const firstRow = block.tableRows[0];
          const dataRows = block.tableRows.slice(1);

          // Apply highlights into table headers and cells
          const thCols = firstRow
            .map(
              (c) =>
                `<th>${applyInlineHighlightsToHtml(renderCellHtml(c), pageHls, matchedHlIds)}</th>`
            )
            .join("");

          const trRows = dataRows
            .map(
              (r) =>
                `<tr>${r
                  .map(
                    (c) =>
                      `<td>${applyInlineHighlightsToHtml(renderCellHtml(c), pageHls, matchedHlIds)}</td>`
                  )
                  .join("")}</tr>`
            )
            .join("\n");

          htmlEntries.push({
            isTable: true,
            html: `
            <div class="table-wrapper">
              <table class="academic-table" dir="${block.isRtl ? "rtl" : "ltr"}">
                <thead>
                  <tr>${thCols}</tr>
                </thead>
                <tbody>
                  ${trRows}
                </tbody>
              </table>
            </div>
          `,
          });
          continue;
        }

        // Apply highlights into block text
        const blockHtml = applyInlineHighlightsToHtml(
          escapeXml(block.content),
          pageHls,
          matchedHlIds
        );

        const alignAttr = block.align ? ` style="text-align: ${block.align};"` : "";
        const dirAttr = ` dir="${block.isRtl ? "rtl" : "ltr"}"`;

        const tagInfo: { tag: "h1" | "h2" | "h3" | "p"; className: string } =
          block.type === "title"
            ? { tag: "h1", className: "paper-title" }
            : block.type === "heading"
            ? { tag: "h2", className: "paper-heading" }
            : block.type === "subheading"
            ? { tag: "h3", className: "paper-subheading" }
            : { tag: "p", className: "paper-paragraph" };

        htmlEntries.push({
          isTable: false,
          tag: tagInfo.tag,
          className: tagInfo.className,
          alignAttr,
          dirAttr,
          bodyHtml: blockHtml,
        });
      }

      // Cross-block inline highlight matching for HTML
      for (const hl of pageHls) {
        if (matchedHlIds.has(hl.id)) continue;
        if (hl.type === "note" || hl.type === "freetext" || hl.type === "ink") {
          continue;
        }
        const escapedQuote = escapeXml(hl.text_content.trim());
        const quoteCollapsed = collapseForMatch(escapedQuote, false).collapsed;
        const span = findCrossBlockCollapsedSpan(
          htmlEntries,
          quoteCollapsed,
          (e) => (e.isTable ? "" : e.bodyHtml),
          true
        );
        if (!span) continue;

        const startEntry = htmlEntries[span.startBlockIdx];
        const endEntry = htmlEntries[span.endBlockIdx];
        if (startEntry.isTable || endEntry.isTable) continue;

        const startSlice = startEntry.bodyHtml.slice(span.startCharIdx);
        const endSlice = endEntry.bodyHtml.slice(0, span.endCharIdx + 1);
        let safe = !startSlice.includes("<mark") && !endSlice.includes("<mark");
        for (let mid = span.startBlockIdx + 1; mid < span.endBlockIdx; mid++) {
          const midEntry = htmlEntries[mid];
          if (midEntry.isTable || midEntry.bodyHtml.includes("<mark")) {
            safe = false;
            break;
          }
        }
        if (!safe) continue;

        matchedHlIds.add(hl.id);
        const pinBadge =
          hl.note || (hl.tags && hl.tags.length > 0)
            ? `<span class="note-pin" title="ملاحظة: ${escapeXml(hl.note || "")}">💬</span>`
            : "";
        const tagSpans = hl.tags
          .map((t) =>
            t.sub
              ? `<span class="tooltip-tag">#${escapeXml(t.main)} › ${escapeXml(t.sub)}</span>`
              : `<span class="tooltip-tag">#${escapeXml(t.main)}</span>`
          )
          .join(" ");
        const tooltipHtml = `
      <span class="note-tooltip" role="tooltip">
        <span class="tooltip-header"><span class="dot" style="background-color: ${hl.color};"></span> أوراق · ص ${hl.page_number}</span>
        ${hl.note ? `<span class="tooltip-body">${escapeXml(hl.note)}</span>` : ""}
        ${tagSpans ? `<span class="tooltip-tags">${tagSpans}</span>` : ""}
      </span>
    `;
        const markOpen = `<mark class="pdf-highlight" data-type="${hl.type}" style="--hl-color: ${hl.color}; background-color: ${hl.color};" data-hl-id="${hl.id}" tabindex="0">`;

        startEntry.bodyHtml = `${startEntry.bodyHtml.slice(
          0,
          span.startCharIdx
        )}${markOpen}${startSlice}</mark>`;
        for (let mid = span.startBlockIdx + 1; mid < span.endBlockIdx; mid++) {
          const midEntry = htmlEntries[mid];
          if (!midEntry.isTable) {
            midEntry.bodyHtml = `${markOpen}${midEntry.bodyHtml}</mark>`;
          }
        }
        endEntry.bodyHtml = `${markOpen}${endSlice}${pinBadge}${tooltipHtml}</mark>${endEntry.bodyHtml.slice(
          span.endCharIdx + 1
        )}`;
      }

      for (const entry of htmlEntries) {
        if (entry.isTable) {
          pageElements.push(entry.html);
        } else {
          pageElements.push(
            `<${entry.tag} class="${entry.className}"${entry.alignAttr}${entry.dirAttr}>${entry.bodyHtml}</${entry.tag}>`
          );
        }
      }
    } else {
      // Fallback parsing from raw text
      let pageContent = applyInlineHighlightsToHtml(
        escapeXml(rawText),
        pageHls,
        matchedHlIds
      );

      const paragraphs = pageContent.split(/\n\s*\n/).map((p) => {
        const trimmed = p.trim();
        const pDir = detectTextDirection(trimmed);
        const dirAttr = ` dir="${pDir}"`;

        if (trimmed.startsWith("# ")) {
          return `<h1 class="paper-title"${dirAttr}>${trimmed.slice(2)}</h1>`;
        }
        if (trimmed.startsWith("## ")) {
          return `<h2 class="paper-heading"${dirAttr}>${trimmed.slice(3)}</h2>`;
        }
        if (trimmed.startsWith("### ")) {
          return `<h3 class="paper-subheading"${dirAttr}>${trimmed.slice(4)}</h3>`;
        }
        return `<p class="paper-paragraph"${dirAttr}>${trimmed.replace(/\n/g, "<br/>")}</p>`;
      });

      pageElements.push(...paragraphs);
    }

    // Page Comments & Annotations Deck (matching Acrobat / Edge Comments Sidebar)
    let pageCommentsHtml = "";
    if (pageHls.length > 0) {
      pageCommentsHtml = `
        <div class="page-annotations-panel" dir="${docDir}">
          <div class="panel-header">
            <span class="panel-icon">📝</span>
            <span class="panel-title">${docDir === "rtl" ? `ملاحظات وتظليلات الصفحة ${pageNum}` : `Page ${pageNum} Annotations & Notes`}</span>
            <span class="panel-count">${pageHls.length}</span>
          </div>
          <div class="panel-cards">
            ${pageHls
              .map((hl) => {
                const tagBadges = hl.tags
                  .map((t) =>
                    t.sub
                      ? `<span class="tag-badge">#${escapeXml(t.main)} › ${escapeXml(t.sub)}</span>`
                      : `<span class="tag-badge">#${escapeXml(t.main)}</span>`
                  )
                  .join(" ");

                const typeLabel =
                  hl.type !== "highlight"
                    ? `<span class="tag-badge">${escapeXml(hl.type.toUpperCase())}</span> `
                    : "";

                return `
                  <div class="annotation-card" style="--card-border: ${hl.color};">
                    <div class="card-quote">
                      <span class="card-color-dot" style="background-color: ${hl.color};"></span>
                      ${typeLabel}<q>${escapeXml(hl.text_content)}</q>
                    </div>
                    ${hl.note ? `<div class="card-note"><strong>${docDir === "rtl" ? "الملاحظة:" : "Note:"}</strong> ${escapeXml(hl.note)}</div>` : ""}
                    ${tagBadges ? `<div class="card-tags">${tagBadges}</div>` : ""}
                  </div>
                `;
              })
              .join("\n")}
          </div>
        </div>
      `;
    }

    pageHtmlList.push(`
      <section class="pdf-page" data-page-number="${pageNum}">
        <div class="page-top-bar">
          <div class="doc-title-watermark">${escapeXml(paper.title)}</div>
          <div class="page-badge">${docDir === "rtl" ? `صفحة ${pageNum} من ${totalPages}` : `Page ${pageNum} of ${totalPages}`}</div>
        </div>
        <div class="page-body">
          ${pageElements.join("\n")}
        </div>
        ${pageCommentsHtml}
        <div class="page-footer-bar">
          <span>أوراق (Awraq) · ${docDir === "rtl" ? "نسخة مطابقة لملف الـ PDF المظلل" : "Exact Annotated PDF Replica"}</span>
          <span class="footer-page-num">${pageNum}</span>
        </div>
      </section>
    `);
  }

  return `<!DOCTYPE html>
<html lang="${docDir === "rtl" ? "ar" : "en"}" dir="${docDir}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeXml(paper.title)} — Awraq Annotated PDF</title>
  <style>
    :root {
      --desk-bg: #e2e8f0;
      --paper-bg: #ffffff;
      --paper-text: #0f172a;
      --paper-subtext: #334155;
      --border-color: #cbd5e1;
      --table-header-bg: #f8fafc;
      --accent: #d97706;
    }

    /* Reading Desk Viewport */
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 16px;
      background-color: var(--desk-bg);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "IBM Plex Sans Arabic", "Cairo", Roboto, sans-serif;
      color: var(--paper-text);
      line-height: 1.65;
      -webkit-font-smoothing: antialiased;
    }

    .container {
      max-width: 900px;
      margin: 0 auto;
    }

    /* Top Action & Document Information Bar */
    .viewer-navbar {
      background: var(--paper-bg);
      border: 1px solid var(--border-color);
      border-radius: 12px;
      padding: 18px 24px;
      margin-bottom: 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);
    }
    .viewer-navbar h1 {
      margin: 0 0 4px 0;
      font-size: 1.35rem;
      font-weight: 700;
      color: var(--paper-text);
    }
    .viewer-navbar .doc-meta {
      font-size: 0.82rem;
      color: #64748b;
      display: flex;
      gap: 16px;
    }
    .print-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: #0f172a;
      color: #ffffff;
      border: none;
      border-radius: 8px;
      padding: 8px 16px;
      font-size: 0.85rem;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.2s ease;
    }
    .print-btn:hover {
      background: #1e293b;
    }

    /* Authentic PDF Page Sheet (Exact A4 Aspect Ratio & Realistic Elevation) */
    .pdf-page {
      background: var(--paper-bg);
      border: 1px solid rgba(0,0,0,0.06);
      border-radius: 6px;
      padding: 48px 56px;
      margin-bottom: 32px;
      box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.08), 0 4px 6px -4px rgba(0, 0, 0, 0.04), 0 0 0 1px rgba(0,0,0,0.03);
      position: relative;
      min-height: 1100px;
      display: flex;
      flex-direction: column;
    }

    .page-top-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid #f1f5f9;
      padding-bottom: 12px;
      margin-bottom: 24px;
      font-size: 0.78rem;
      color: #94a3b8;
      font-weight: 600;
    }
    .page-badge {
      background: #f1f5f9;
      padding: 2px 8px;
      border-radius: 12px;
      color: #475569;
    }

    .page-body {
      flex: 1;
    }

    .page-footer-bar {
      margin-top: 36px;
      border-top: 1px solid #f1f5f9;
      padding-top: 12px;
      display: flex;
      justify-content: space-between;
      font-size: 0.75rem;
      color: #94a3b8;
    }

    /* Headings & Text Styling */
    h1.paper-title {
      font-size: 1.75rem;
      font-weight: 800;
      color: #0f172a;
      line-height: 1.3;
      margin-top: 0;
      margin-bottom: 16px;
    }
    h2.paper-heading {
      font-size: 1.25rem;
      font-weight: 700;
      color: #1e293b;
      margin-top: 28px;
      margin-bottom: 12px;
      border-bottom: 1.5px solid #e2e8f0;
      padding-bottom: 6px;
    }
    h3.paper-subheading {
      font-size: 1.05rem;
      font-weight: 600;
      color: #334155;
      margin-top: 18px;
      margin-bottom: 8px;
    }
    p.paper-paragraph {
      margin-top: 0;
      margin-bottom: 14px;
      color: var(--paper-subtext);
      font-size: 0.96rem;
      line-height: 1.75;
    }

    /* Double-Entry & Financial Accounting Tables */
    .table-wrapper {
      margin: 20px 0;
      overflow-x: auto;
      border-radius: 6px;
      border: 1px solid var(--border-color);
      box-shadow: 0 1px 2px rgba(0,0,0,0.03);
    }
    table.academic-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.88rem;
      background-color: #ffffff;
    }
    table.academic-table th {
      background-color: var(--table-header-bg);
      color: #0f172a;
      font-weight: 700;
      padding: 10px 14px;
      border: 1px solid var(--border-color);
      text-align: inherit;
      white-space: nowrap;
    }
    table.academic-table td {
      padding: 9px 14px;
      border: 1px solid #e2e8f0;
      color: #1e293b;
      vertical-align: top;
      line-height: 1.5;
    }
    table.academic-table tr:nth-child(even) td {
      background-color: #fbfcfd;
    }
    table.academic-table tr:hover td {
      background-color: #f8fafc;
    }

    /* PDF Highlights (Translucent, Multi-line, Interactive) */
    mark.pdf-highlight {
      background-color: var(--hl-color, #fde047);
      color: inherit;
      border-radius: 3px;
      padding: 1px 3px;
      box-decoration-break: clone;
      -webkit-box-decoration-break: clone;
      position: relative;
      cursor: pointer;
      transition: filter 0.15s ease;
    }
    mark.pdf-highlight[data-type="underline"] {
      background-color: transparent !important;
      border-bottom: 2.5px solid var(--hl-color, #fde047);
      border-radius: 0;
      padding: 0 1px;
    }
    mark.pdf-highlight[data-type="strikeout"] {
      background-color: transparent !important;
      text-decoration: line-through;
      text-decoration-color: var(--hl-color, #fde047);
      text-decoration-thickness: 2px;
      padding: 0 1px;
    }
    mark.pdf-highlight:hover,
    mark.pdf-highlight:focus {
      filter: brightness(0.92);
      outline: none;
    }

    /* Note Pin Badge */
    .note-pin {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      margin-inline-start: 4px;
      cursor: pointer;
      user-select: none;
    }

    /* Floating Tooltip for Notes */
    .note-tooltip {
      position: absolute;
      bottom: calc(100% + 6px);
      inset-inline-start: 0;
      min-width: 200px;
      max-width: 300px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      box-shadow: 0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -4px rgba(0,0,0,0.1);
      padding: 10px 12px;
      z-index: 50;
      display: none;
      font-size: 0.82rem;
      font-weight: normal;
      color: #0f172a;
      line-height: 1.5;
      text-align: start;
    }
    .note-tooltip::after {
      content: "";
      position: absolute;
      top: 100%;
      inset-inline-start: 14px;
      border-width: 5px;
      border-style: solid;
      border-color: #ffffff transparent transparent transparent;
    }
    mark.pdf-highlight:hover .note-tooltip,
    mark.pdf-highlight:focus .note-tooltip {
      display: block;
    }
    .tooltip-header {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 0.75rem;
      font-weight: 700;
      color: #64748b;
      margin-bottom: 4px;
    }
    .tooltip-header .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
    }
    .tooltip-body {
      display: block;
      color: #1e293b;
      margin-bottom: 4px;
    }
    .tooltip-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .tooltip-tag {
      font-size: 0.72rem;
      background: #f1f5f9;
      color: #475569;
      padding: 1px 6px;
      border-radius: 4px;
      font-weight: 600;
    }

    /* Page Annotations Deck (Matching Acrobat Comments Sidebar) */
    .page-annotations-panel {
      margin-top: 28px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 16px 20px;
    }
    .panel-header {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 0.88rem;
      font-weight: 700;
      color: #334155;
      margin-bottom: 12px;
    }
    .panel-count {
      background: #e2e8f0;
      color: #475569;
      font-size: 0.75rem;
      padding: 1px 6px;
      border-radius: 10px;
    }
    .panel-cards {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .annotation-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-inline-start: 4px solid var(--card-border, #fde047);
      border-radius: 6px;
      padding: 10px 14px;
      font-size: 0.86rem;
      box-shadow: 0 1px 2px rgba(0,0,0,0.02);
    }
    .card-quote {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      font-weight: 600;
      color: #0f172a;
      margin-bottom: 4px;
    }
    .card-color-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      flex-shrink: 0;
      margin-top: 5px;
    }
    .card-note {
      color: #475569;
      margin-top: 4px;
      font-size: 0.82rem;
    }
    .card-tags {
      display: flex;
      gap: 6px;
      margin-top: 6px;
    }
    .tag-badge {
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #dbeafe;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 0.72rem;
      font-weight: 600;
    }

    /* Print Fidelity (Exact Output matching the Annotated PDF) */
    @media print {
      body {
        background: transparent !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      .viewer-navbar, .print-btn {
        display: none !important;
      }
      .container {
        max-width: 100% !important;
        margin: 0 !important;
      }
      .pdf-page {
        box-shadow: none !important;
        border: none !important;
        border-radius: 0 !important;
        margin: 0 !important;
        padding: 24px 32px !important;
        width: 100% !important;
        min-height: auto !important;
        page-break-after: always;
        break-after: page;
      }
      mark.pdf-highlight {
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      .table-wrapper {
        border-color: #94a3b8 !important;
      }
      table.academic-table th, table.academic-table td {
        border-color: #cbd5e1 !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
    }
  </style>
</head>
<body>
  <div class="container">
    <header class="viewer-navbar">
      <div>
        <h1>${escapeXml(paper.title)}</h1>
        <div class="doc-meta">
          <span><strong>${docDir === "rtl" ? "المؤلف:" : "Authors:"}</strong> ${escapeXml(authors)}</span>
          <span><strong>${docDir === "rtl" ? "التظليلات:" : "Highlights:"}</strong> ${sortedHighlights.length}</span>
          <span><strong>${docDir === "rtl" ? "الصفحات:" : "Pages:"}</strong> ${totalPages}</span>
        </div>
      </div>
      <button type="button" class="print-btn" onclick="window.print()">
        <span>🖨️</span>
        <span>${docDir === "rtl" ? "طباعة / تصدير PDF" : "Print / Save as PDF"}</span>
      </button>
    </header>

    ${pageHtmlList.join("\n")}
  </div>
</body>
</html>`;
}

/**
 * 3. XML SERIALIZER (Semantic XML for LLMs, chunking, and RAG pipelines)
 */
export function serializePaperToXml(
  paper: PaperRecord,
  highlights: HighlightRecord[],
  pageTexts: Record<number, string> = {},
  structuredPages: Record<number, ExtractedPageModel> = {}
): string {
  const isoTimestamp = new Date().toISOString();
  const fileName = extractFileName(paper.file_path);
  const authors = paper.authors?.trim() || "Unknown Authors";

  const sortedHighlights = [...highlights].sort((a, b) =>
    a.page_number !== b.page_number
      ? a.page_number - b.page_number
      : a.created_at.localeCompare(b.created_at)
  );

  const highlightsByPage = new Map<number, HighlightRecord[]>();
  for (const hl of sortedHighlights) {
    const list = highlightsByPage.get(hl.page_number) ?? [];
    list.push(hl);
    highlightsByPage.set(hl.page_number, list);
  }

  const totalPages = computeTotalExportPages(
    paper,
    sortedHighlights,
    pageTexts,
    structuredPages
  );

  const pageBlocks: string[] = [];
  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const rawText = pageTexts[pageNum] ?? "";
    const structPage = structuredPages[pageNum];
    const pageHls = highlightsByPage.get(pageNum) ?? [];

    if (!rawText.trim() && (!structPage || structPage.blocks.length === 0) && pageHls.length === 0) {
      continue;
    }

    if (structPage && structPage.blocks && structPage.blocks.length > 0) {
      const xmlBlocks: string[] = [];
      for (const block of structPage.blocks) {
        if (block.type === "table" && block.tableRows) {
          const rowsXml = block.tableRows
            .map(
              (row, rIdx) =>
                `        <row type="${rIdx === 0 ? "header" : "data"}">\n` +
                row.map((cell) => `          <cell>${escapeXml(cell)}</cell>`).join("\n") +
                `\n        </row>`
            )
            .join("\n");
          xmlBlocks.push(`      <table rows="${block.tableRows.length}">\n${rowsXml}\n      </table>`);
        } else {
          xmlBlocks.push(
            `      <block type="${block.type}" align="${block.align}">\n${indentMultiline(escapeXml(block.content), 8)}\n      </block>`
          );
        }
      }
      pageBlocks.push(
        [
          `    <page number="${pageNum}">`,
          xmlBlocks.join("\n"),
          `    </page>`,
        ].join("\n")
      );
    } else {
      pageBlocks.push(
        [
          `    <page number="${pageNum}">`,
          indentMultiline(escapeXml(rawText), 6),
          `    </page>`,
        ].join("\n")
      );
    }
  }

  const annotationBlocks = sortedHighlights
    .map((hl) => {
      const quoteBody = indentMultiline(escapeXml(hl.text_content), 8);
      const noteBody = indentMultiline(escapeXml(hl.note?.trim() || ""), 8);
      const tagNodes = hl.tags.map((t) => {
        const subAttr = t.sub ? ` sub="${escapeXml(t.sub)}"` : "";
        return `        <tag main="${escapeXml(t.main)}"${subAttr}>${escapeXml(t.name)}</tag>`;
      });
      return [
        `    <annotation id="${escapeXml(hl.id)}" type="${escapeXml(hl.type)}" page="${hl.page_number}" color="${escapeXml(hl.color)}">`,
        `      <quote>`,
        quoteBody,
        `      </quote>`,
        ...(hl.note?.trim()
          ? [
              `      <note>`,
              noteBody,
              `      </note>`,
            ]
          : []),
        ...(tagNodes.length > 0
          ? [`      <tags>`, ...tagNodes, `      </tags>`]
          : []),
        `      <created_at>${escapeXml(hl.created_at)}</created_at>`,
        `    </annotation>`,
      ].join("\n");
    })
    .join("\n\n");

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<paper id="${paper.id}" version="2.0">`,
    `  <metadata>`,
    `    <title>${escapeXml(paper.title)}</title>`,
    `    <exported_at>${isoTimestamp}</exported_at>`,
    `    <authors>${escapeXml(authors)}</authors>`,
    `    <file_name>${escapeXml(fileName)}</file_name>`,
    `  </metadata>`,
    ``,
    `  <full_text pages="${totalPages}">`,
    ...(pageBlocks.length > 0 ? [pageBlocks.join("\n\n")] : []),
    `  </full_text>`,
    ``,
    `  <annotations count="${sortedHighlights.length}">`,
    ...(annotationBlocks ? [annotationBlocks] : []),
    `  </annotations>`,
    `</paper>`,
    ``,
  ].join("\n");
}

/**
 * Universal content serializer based on chosen format
 */
export function serializePaperContent(
  paper: PaperRecord,
  highlights: HighlightRecord[],
  pageTexts: Record<number, string> = {},
  format: ExportFormat = "markdown",
  structuredPages: Record<number, ExtractedPageModel> = {}
): string {
  switch (format) {
    case "html":
      return serializePaperToHtml(paper, highlights, pageTexts, structuredPages);
    case "xml":
      return serializePaperToXml(paper, highlights, pageTexts, structuredPages);
    case "markdown":
    default:
      return serializePaperToMarkdown(paper, highlights, pageTexts, structuredPages);
  }
}

/**
 * Copies the paper content to clipboard in the specified format.
 * Writes rich formatted text/html and fallback text/plain when HTML is selected!
 */
export async function copyAnnotationsToClipboard(
  paper: PaperRecord,
  highlights: HighlightRecord[],
  pageTexts: Record<number, string> = {},
  format: "markdown" | "html" = "markdown",
  structuredPages: Record<number, ExtractedPageModel> = {}
): Promise<string> {
  const content = serializePaperContent(
    paper,
    highlights,
    pageTexts,
    format,
    structuredPages
  );

  if (format === "html") {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      try {
        const textBlob = new Blob([content], { type: "text/plain" });
        const htmlBlob = new Blob([content], { type: "text/html" });
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": textBlob,
            "text/html": htmlBlob,
          }),
        ]);
        return content;
      } catch {
        // Fallback to writeText below
      }
    }
  }

  await navigator.clipboard.writeText(content);
  return content;
}

/**
 * Saves the paper content to a local file in the chosen format
 */
export async function saveAnnotationsToFile(
  paper: PaperRecord,
  highlights: HighlightRecord[],
  pageTexts: Record<number, string> = {},
  format: ExportFormat = "markdown",
  structuredPages: Record<number, ExtractedPageModel> = {}
): Promise<boolean> {
  const content = serializePaperContent(
    paper,
    highlights,
    pageTexts,
    format,
    structuredPages
  );
  const safeBaseName = paper.title
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
    .replace(/\s+/g, "_")
    .slice(0, 80);

  const extensions: Record<ExportFormat, string> = {
    markdown: "md",
    html: "html",
    xml: "xml",
  };

  const ext = extensions[format];
  const defaultFileName = `${safeBaseName || "awraq_export"}_notes.${ext}`;

  if (isTauriRuntime()) {
    const targetPath = await save({
      defaultPath: defaultFileName,
      filters: [
        {
          name: format.toUpperCase(),
          extensions: [ext],
        },
      ],
    });

    if (!targetPath) return false;
    await writeTextFile(targetPath, content);
    return true;
  }

  // Browser download fallback
  const mimeTypes: Record<ExportFormat, string> = {
    markdown: "text/markdown;charset=utf-8",
    html: "text/html;charset=utf-8",
    xml: "application/xml;charset=utf-8",
  };

  const blob = new Blob([content], { type: mimeTypes[format] });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = defaultFileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return true;
}

// Retain legacy function signature for backward compatibility
export const serializePaperAnnotationsToMarkdown = serializePaperToMarkdown;
export const saveAnnotationsToMarkdownFile = (
  paper: PaperRecord,
  highlights: HighlightRecord[],
  pageTexts: Record<number, string> = {},
  structuredPages: Record<number, ExtractedPageModel> = {}
) => saveAnnotationsToFile(paper, highlights, pageTexts, "markdown", structuredPages);
