import { open } from "@tauri-apps/plugin-dialog";
import { readFile } from "@tauri-apps/plugin-fs";
import * as pdfjsLib from "pdfjs-dist";
import { repairTextLayer } from "arabic-pdf-repair";
import {
  generateId,
  isTauriRuntime,
  isWritableDiskPath,
  type PaperRecord,
} from "./annotationTypes";
import {
  containsArabicText,
  normalizeExtractedPdfText,
} from "./arabicTextUtils";

// Configure PDF.js worker using Vite's ?url asset resolution
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PDFOutlineNode {
  title: string;
  pageNumber: number | null;
  items: PDFOutlineNode[];
}

export interface BatchImportResult {
  imported: PaperRecord[];
  deduplicated: PaperRecord[];
  errors: { fileName: string; message: string }[];
}

/**
 * In-memory binary cache keyed by `paper.id` so active PDFs load and mutate
 * instantaneously without re-reading disk on every edit.
 */
const binaryBufferCache = new Map<string, Uint8Array>();

export function cachePdfBinary(paperId: string, bytes: Uint8Array): void {
  binaryBufferCache.set(paperId, new Uint8Array(bytes));
}

export function evictPdfBinary(paperId: string): void {
  binaryBufferCache.delete(paperId);
}

/**
 * Automatically repairs broken or missing Arabic `/ToUnicode` CMap tables in PDFs
 * (Windows-1256, Latin-slot fonts, Diwan XT, glyph names) using `arabic-pdf-repair`
 * without altering the visual appearance or `/Annots` of the PDF pages.
 */
export async function ensureArabicPdfTextLayerRepaired(
  rawBytes: Uint8Array
): Promise<Uint8Array> {
  try {
    const repaired = await repairTextLayer(new Uint8Array(rawBytes));
    if (repaired && repaired.bytes && repaired.bytes.byteLength > 0) {
      console.info(
        `[Awraq Arabic PDF Repair] Repaired ${repaired.fonts.length} Arabic font ToUnicode map(s):`,
        repaired.fonts
      );
      return new Uint8Array(repaired.bytes);
    }
  } catch (err) {
    console.debug("[Awraq Arabic PDF Repair] Skipped repair:", err);
  }
  return rawBytes;
}

/**
 * Computes the hexadecimal SHA-256 digest of a binary buffer via Web Crypto API.
 */
export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", bytes);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Cleans up a raw filename into an academic title fallback.
 */
export function sanitizeFileNameToTitle(filePathOrName: string): string {
  const baseName = filePathOrName.split(/[/\\]/).pop() ?? filePathOrName;
  const withoutExt = baseName.replace(/\.pdf$/i, "");
  return withoutExt
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractFileName(filePathOrName: string): string {
  return filePathOrName.split(/[/\\]/).pop() ?? filePathOrName;
}

/**
 * Parses PDF metadata (Title, Author, Page Count) using PDF.js.
 */
export async function extractPdfMetadata(
  bytes: Uint8Array,
  fallbackFileName: string
): Promise<{
  title: string;
  authors: string | null;
  pageCount: number;
}> {
  const clonedBytes = new Uint8Array(bytes);
  const loadingTask = pdfjsLib.getDocument({
    data: clonedBytes,
    useSystemFonts: true,
  });

  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;

  let rawTitle = "";
  let rawAuthor = "";

  try {
    const meta = await pdfDoc.getMetadata();
    const info = meta?.info as Record<string, unknown> | undefined;
    if (info) {
      if (typeof info.Title === "string" && info.Title.trim().length > 1) {
        const candidate = info.Title.trim();
        if (
          !/^(untitled|microsoft word|latex|acrobat|slide|\d+\.pdf)$/i.test(
            candidate
          )
        ) {
          rawTitle = candidate;
        }
      }
      if (typeof info.Author === "string" && info.Author.trim().length > 0) {
        rawAuthor = info.Author.trim();
      }
    }
  } catch {
    // Metadata dictionary may be absent or malformed; fallback below
  }

  await pdfDoc.destroy();

  return {
    title: rawTitle || sanitizeFileNameToTitle(fallbackFileName),
    authors: rawAuthor || null,
    pageCount,
  };
}

/**
 * Resolves a PDF.js document outline (Table of Contents) with destination page numbers.
 */
export async function extractPdfOutline(
  pdfDoc: pdfjsLib.PDFDocumentProxy
): Promise<PDFOutlineNode[]> {
  try {
    const rawOutline = await pdfDoc.getOutline();
    if (!rawOutline || rawOutline.length === 0) return [];

    const resolveNode = async (
      item: (typeof rawOutline)[number]
    ): Promise<PDFOutlineNode> => {
      let pageNumber: number | null = null;
      try {
        let dest = item.dest;
        if (typeof dest === "string") {
          dest = await pdfDoc.getDestination(dest);
        }
        if (Array.isArray(dest) && dest[0]) {
          const pageIndex = await pdfDoc.getPageIndex(dest[0]);
          pageNumber = pageIndex + 1;
        }
      } catch {
        pageNumber = null;
      }

      const children: PDFOutlineNode[] = [];
      if (item.items && item.items.length > 0) {
        for (const child of item.items) {
          children.push(await resolveNode(child));
        }
      }

      return {
        title: item.title || "Untitled Section",
        pageNumber,
        items: children,
      };
    };

    const result: PDFOutlineNode[] = [];
    for (const rootItem of rawOutline) {
      result.push(await resolveNode(rootItem));
    }
    return result;
  } catch {
    return [];
  }
}

/**
 * Extracts the complete reading-order text of every page in a PDF document.
 */
export async function extractFullDocumentPageTexts(
  pdfDoc: pdfjsLib.PDFDocumentProxy
): Promise<Record<number, string>> {
  const pageTexts: Record<number, string> = {};

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    try {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const rawItems = textContent.items.filter(
        (
          item
        ): item is typeof item & {
          str: string;
          transform: number[];
          width: number;
          height: number;
        } =>
          "str" in item &&
          typeof item.str === "string" &&
          item.str.trim().length > 0
      );

      if (rawItems.length === 0) {
        pageTexts[pageNum] = "";
        continue;
      }

      const lines: {
        y: number;
        height: number;
        items: { x: number; width: number; str: string; isRtl: boolean }[];
      }[] = [];

      for (const item of rawItems) {
        const x = item.transform[4] ?? 0;
        const y = item.transform[5] ?? 0;
        const h = Math.max(
          Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0) ||
            Math.abs(item.height || 10),
          6
        );
        const w = Math.max(Math.abs(item.width || 0), 2);
        const isRtl = containsArabicText(item.str);

        const targetLine = lines.find(
          (l) => Math.abs(l.y - y) <= Math.max(l.height, h) * 0.6
        );
        if (targetLine) {
          targetLine.height = Math.max(targetLine.height, h);
          targetLine.items.push({ x, width: w, str: item.str, isRtl });
        } else {
          lines.push({
            y,
            height: h,
            items: [{ x, width: w, str: item.str, isRtl }],
          });
        }
      }

      const sortedHeights = lines.map((l) => l.height).sort((a, b) => a - b);
      const medianHeight =
        sortedHeights[Math.floor(sortedHeights.length / 2)] || 10.5;

      lines.sort((a, b) => b.y - a.y);

      const assembledLines = lines.map((line, idx) => {
        const rtlCount = line.items.filter((i) => i.isRtl).length;
        const lineIsRtl =
          rtlCount > 0 && rtlCount >= Math.max(1, line.items.length * 0.35);

        const ordered = [...line.items].sort((a, b) =>
          lineIsRtl ? b.x - a.x : a.x - b.x
        );

        let lineStr = "";
        for (let i = 0; i < ordered.length; i++) {
          const curr = ordered[i];
          const prev = i > 0 ? ordered[i - 1] : null;
          if (prev && !lineStr.endsWith(" ") && !curr.str.startsWith(" ")) {
            lineStr += " ";
          }
          lineStr += curr.str;
        }
        const cleaned = normalizeExtractedPdfText(lineStr);
        if (!cleaned) return "";

        const ratio = line.height / medianHeight;
        if (pageNum === 1 && idx === 0 && ratio >= 1.35) {
          return `# ${cleaned}`;
        }
        if (ratio >= 1.28) {
          return `## ${cleaned}`;
        }
        if (
          ratio >= 1.12 ||
          (/^(\d+(\.\d+)*\.?|[IVX]+\.)\s+[A-Z\u0600-\u06FF]/.test(cleaned) &&
            cleaned.length < 95)
        ) {
          return `### ${cleaned}`;
        }
        return cleaned;
      });

      pageTexts[pageNum] = assembledLines.filter(Boolean).join("\n");
    } catch {
      pageTexts[pageNum] = "";
    }
  }

  return pageTexts;
}

function normalizePathForComparison(filePath: string): string {
  return filePath.replace(/\\/g, "/").trim().toLowerCase();
}

/**
 * Imports a single PDF from raw binary bytes and a path/name identifier.
 * Does not persist annotations to any external DB; caches bytes by `paper.id`.
 */
export async function importSinglePdfBytes(
  bytes: Uint8Array,
  filePath: string,
  existingPapers: PaperRecord[] = []
): Promise<{ paper: PaperRecord; deduplicated: boolean }> {
  const fileHash = await computeSha256Hex(bytes);
  const repairedBytes = await ensureArabicPdfTextLayerRepaired(bytes);

  const existingMatch = isWritableDiskPath(filePath)
    ? existingPapers.find(
        (p) =>
          normalizePathForComparison(p.file_path) ===
          normalizePathForComparison(filePath)
      )
    : existingPapers.find((p) => p.file_hash === fileHash);

  if (existingMatch) {
    cachePdfBinary(existingMatch.id, repairedBytes);
    return { paper: existingMatch, deduplicated: true };
  }

  const metadata = await extractPdfMetadata(repairedBytes, filePath);
  const paper: PaperRecord = {
    id: generateId(),
    title: metadata.title || "Untitled Research Paper",
    authors: metadata.authors,
    file_path: filePath,
    file_hash: fileHash,
    page_count: metadata.pageCount,
    created_at: new Date().toISOString(),
  };

  cachePdfBinary(paper.id, repairedBytes);
  return { paper, deduplicated: false };
}

/**
 * Opens the native Tauri multi-file picker dialog (or HTML file input fallback)
 * and imports selected PDF files.
 */
export async function batchImportViaDialog(
  existingPapers: PaperRecord[] = []
): Promise<BatchImportResult | null> {
  if (isTauriRuntime()) {
    const selected = await open({
      multiple: true,
      directory: false,
      filters: [
        {
          name: "Academic PDF Papers",
          extensions: ["pdf"],
        },
      ],
    });

    if (!selected) return null;
    const paths = Array.isArray(selected) ? selected : [selected];
    return await batchImportFromPaths(paths, existingPapers);
  }

  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/pdf,.pdf";
    input.multiple = true;
    input.onchange = async () => {
      if (!input.files || input.files.length === 0) {
        resolve(null);
        return;
      }
      const res = await batchImportFromFileList(input.files, existingPapers);
      resolve(res);
    };
    input.click();
  });
}

/**
 * Batch imports an array of filesystem paths via `@tauri-apps/plugin-fs`.
 */
export async function batchImportFromPaths(
  paths: string[],
  existingPapers: PaperRecord[] = []
): Promise<BatchImportResult> {
  const result: BatchImportResult = {
    imported: [],
    deduplicated: [],
    errors: [],
  };

  const seenPool = [...existingPapers];

  for (const filePath of paths) {
    if (!filePath.toLowerCase().endsWith(".pdf")) continue;
    try {
      const rawBytes = await readFile(filePath);
      const bytes =
        rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
      const { paper, deduplicated } = await importSinglePdfBytes(
        bytes,
        filePath,
        seenPool
      );
      if (deduplicated) {
        result.deduplicated.push(paper);
      } else {
        result.imported.push(paper);
        seenPool.unshift(paper);
      }
    } catch (err) {
      result.errors.push({
        fileName: extractFileName(filePath),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return result;
}

/**
 * Batch imports a browser/drag-and-drop `FileList` or `File[]`.
 */
export async function batchImportFromFileList(
  files: FileList | File[],
  existingPapers: PaperRecord[] = []
): Promise<BatchImportResult> {
  const result: BatchImportResult = {
    imported: [],
    deduplicated: [],
    errors: [],
  };

  const seenPool = [...existingPapers];
  const fileArray = Array.from(files);

  for (const file of fileArray) {
    if (
      !file.name.toLowerCase().endsWith(".pdf") &&
      file.type !== "application/pdf"
    ) {
      continue;
    }
    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      const filePath = (file as File & { path?: string }).path || file.name;
      const { paper, deduplicated } = await importSinglePdfBytes(
        bytes,
        filePath,
        seenPool
      );
      if (deduplicated) {
        result.deduplicated.push(paper);
      } else {
        result.imported.push(paper);
        seenPool.unshift(paper);
      }
    } catch (err) {
      result.errors.push({
        fileName: file.name,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return result;
}

/**
 * Loads the raw binary `Uint8Array` for a `PaperRecord` either from the in-memory
 * cache or via `@tauri-apps/plugin-fs` `readFile`. Pass `forceDiskReload = true`
 * to re-read external edits made in Adobe Acrobat / Xodo / Firefox.
 */
export async function loadPaperBinary(
  paper: PaperRecord,
  forceDiskReload = false
): Promise<Uint8Array> {
  if (!forceDiskReload) {
    const cached = binaryBufferCache.get(paper.id);
    if (cached) {
      return new Uint8Array(cached);
    }
  }

  if (isWritableDiskPath(paper.file_path)) {
    const raw = await readFile(paper.file_path);
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    const repaired = await ensureArabicPdfTextLayerRepaired(bytes);
    cachePdfBinary(paper.id, repaired);
    return new Uint8Array(repaired);
  }

  const fallbackCached = binaryBufferCache.get(paper.id);
  if (fallbackCached) {
    return new Uint8Array(fallbackCached);
  }

  throw new Error(
    `Binary buffer for "${paper.title}" is not cached in memory. Please re-drop or import the PDF file.`
  );
}
