export type AnnotationType =
  | "highlight"
  | "underline"
  | "strikeout"
  | "note"
  | "freetext"
  | "ink";

/** Any valid hex highlight/annotation color */
export type HighlightColor = string;

export interface NormalizedRect {
  /** Normalized X coordinate (0.0 to 1.0) relative to page CropBox width */
  x: number;
  /** Normalized Y coordinate (0.0 to 1.0, top-down) relative to page CropBox height */
  y: number;
  /** Normalized Width (0.0 to 1.0) relative to page CropBox width */
  width: number;
  /** Normalized Height (0.0 to 1.0) relative to page CropBox height */
  height: number;
}

export interface NormalizedPoint {
  /** Normalized X coordinate (0.0 to 1.0) relative to page CropBox width */
  x: number;
  /** Normalized Y coordinate (0.0 to 1.0, top-down) relative to page CropBox height */
  y: number;
}

export interface TagRecord {
  /** Lowercased canonical path ("main/sub" or "main") */
  id: string;
  /** Display path ("Main/Sub" or "Main") */
  name: string;
  /** High-level category (e.g. "Research Questions") */
  main: string;
  /** Optional sub-level tag (e.g. "RQ1"), or null for main-only */
  sub: string | null;
}

export interface TagCategoryPreset {
  main: string;
  subs: string[];
}

export interface PaperRecord {
  id: string;
  title: string;
  authors: string | null;
  file_path: string;
  file_hash: string;
  page_count: number;
  created_at: string;
}

export interface HighlightRecord {
  id: string;
  paper_id: string;
  page_number: number;
  type: AnnotationType;
  text_content: string;
  prefix_context: string | null;
  suffix_context: string | null;
  rects_json: string;
  rects: NormalizedRect[];
  inkStrokes?: NormalizedPoint[][];
  fontSize?: number;
  strokeWidth?: number;
  color: HighlightColor;
  note: string | null;
  tags: TagRecord[];
  author?: string;
  created_at: string;
}

export type AnnotationRecord = HighlightRecord;

export interface CreateHighlightInput {
  id?: string;
  paper_id: string;
  page_number: number;
  type?: AnnotationType;
  text_content: string;
  prefix_context?: string | null;
  suffix_context?: string | null;
  rects: NormalizedRect[];
  inkStrokes?: NormalizedPoint[][];
  fontSize?: number;
  strokeWidth?: number;
  color?: HighlightColor;
  note?: string | null;
  tagNames?: string[];
  tags?: TagRecord[];
  author?: string;
  created_at?: string;
}

export interface UpdateHighlightInput {
  type?: AnnotationType;
  text_content?: string;
  rects?: NormalizedRect[];
  inkStrokes?: NormalizedPoint[][];
  fontSize?: number;
  strokeWidth?: number;
  color?: HighlightColor;
  note?: string | null;
  tagNames?: string[];
  tags?: TagRecord[];
}

export const DEFAULT_TAG_HIERARCHY: TagCategoryPreset[] = [
  {
    main: "Research Questions",
    subs: ["RQ1", "RQ2", "RQ3"],
  },
  {
    main: "Literature Review",
    subs: ["Background", "Gap", "Framework", "Comparison"],
  },
  {
    main: "Methodology",
    subs: ["Dataset", "Model", "Metrics", "Baseline"],
  },
  {
    main: "Findings",
    subs: ["Key Result", "Limitation", "Future Work"],
  },
  {
    main: "Citations",
    subs: ["Primary Source", "Supporting", "Contradicting"],
  },
];

const RECENT_PAPERS_STORAGE_KEY = "awraq_recent_papers_v1";
const TAG_TAXONOMY_STORAGE_KEY = "awraq_tag_taxonomy_v1";
const TAG_TAXONOMY_V2_STORAGE_KEY = "awraq_tag_taxonomy_v2";

/**
 * Checks whether the code is running inside a Tauri v2 runtime environment.
 */
export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

/**
 * Returns true when running in Tauri and `filePath` is an actual filesystem path
 * rather than an unsaved in-memory filename.
 */
export function isWritableDiskPath(filePath: string): boolean {
  if (!isTauriRuntime() || !filePath) return false;
  return filePath.includes("/") || filePath.includes("\\");
}

export function generateId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Normalizes a single tag segment (Main or Sub), trimming whitespace, stripping
 * leading `#`, and replacing `/` with `-` so the `/` path delimiter stays unambiguous.
 */
export function normalizeTagSegment(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .replace(/\//g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Formats a Main -> Sub hierarchical tag path (`"Main/Sub"` or `"Main"`).
 */
export function formatTagPath(main: string, sub?: string | null): string {
  const cleanMain = normalizeTagSegment(main);
  if (!cleanMain) return "";
  const cleanSub = sub ? normalizeTagSegment(sub) : "";
  return cleanSub ? `${cleanMain}/${cleanSub}` : cleanMain;
}

/**
 * Parses a hierarchical tag string (`"#Research Questions/RQ1"`, `"Methodology"`, etc.)
 * into a structured `TagRecord`.
 */
export function parseTagPath(raw: string): TagRecord | null {
  const stripped = raw.trim().replace(/^#+/, "").trim();
  if (!stripped) return null;

  const slashIdx = stripped.indexOf("/");
  if (slashIdx === -1) {
    const main = normalizeTagSegment(stripped);
    if (!main) return null;
    return {
      id: main.toLowerCase(),
      name: main,
      main,
      sub: null,
    };
  }

  const main = normalizeTagSegment(stripped.slice(0, slashIdx));
  const sub = normalizeTagSegment(stripped.slice(slashIdx + 1));
  if (!main) return null;

  const name = formatTagPath(main, sub || null);
  return {
    id: name.toLowerCase(),
    name,
    main,
    sub: sub || null,
  };
}

/**
 * Normalizes and deduplicates an array of tag strings or `TagRecord`s case-insensitively.
 */
export function dedupeTags(tags: (string | TagRecord)[]): TagRecord[] {
  const seen = new Set<string>();
  const result: TagRecord[] = [];

  for (const item of tags) {
    const parsed =
      typeof item === "string"
        ? parseTagPath(item)
        : parseTagPath(formatTagPath(item.main, item.sub) || item.name);
    if (!parsed) continue;
    if (!seen.has(parsed.id)) {
      seen.add(parsed.id);
      result.push(parsed);
    }
  }

  return result;
}

/* ============================================================================
 * LIGHTWEIGHT UI PREFERENCES (RECENT FILE POINTERS & TAG TAXONOMY ONLY)
 * NOTE: Annotations are NEVER persisted here — the PDF file is the sole source of truth.
 * ========================================================================== */

export function loadRecentPapers(): PaperRecord[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(RECENT_PAPERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is PaperRecord =>
        Boolean(p && typeof p.id === "string" && typeof p.file_path === "string")
    );
  } catch {
    return [];
  }
}

export function saveRecentPapers(papers: PaperRecord[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(RECENT_PAPERS_STORAGE_KEY, JSON.stringify(papers));
  } catch {
    // Ignore storage quota errors
  }
}

function mergeTaxonomyWithDefaults(
  customList: TagCategoryPreset[]
): TagCategoryPreset[] {
  const merged = new Map<string, TagCategoryPreset>();

  const addCategory = (mainRaw: string, subsRaw: string[]) => {
    const main = normalizeTagSegment(mainRaw);
    if (!main) return;
    const key = main.toLowerCase();
    const existing = merged.get(key);
    const target: TagCategoryPreset = existing ?? { main, subs: [] };

    const seenSubs = new Set(target.subs.map((s) => s.toLowerCase()));
    for (const sRaw of subsRaw) {
      const cleanSub = normalizeTagSegment(sRaw);
      if (cleanSub && !seenSubs.has(cleanSub.toLowerCase())) {
        seenSubs.add(cleanSub.toLowerCase());
        target.subs.push(cleanSub);
      }
    }

    if (!existing) {
      merged.set(key, target);
    }
  };

  for (const preset of DEFAULT_TAG_HIERARCHY) {
    addCategory(preset.main, preset.subs);
  }
  for (const custom of customList) {
    if (custom && typeof custom.main === "string") {
      addCategory(custom.main, Array.isArray(custom.subs) ? custom.subs : []);
    }
  }

  return Array.from(merged.values());
}

function cloneDefaultTagHierarchy(): TagCategoryPreset[] {
  return DEFAULT_TAG_HIERARCHY.map((c) => ({
    main: c.main,
    subs: [...c.subs],
  }));
}

function sanitizeTagTaxonomy(list: TagCategoryPreset[]): TagCategoryPreset[] {
  const sanitized = new Map<string, TagCategoryPreset>();

  for (const raw of list) {
    if (!raw || typeof raw.main !== "string") continue;
    const main = normalizeTagSegment(raw.main);
    if (!main) continue;
    const key = main.toLowerCase();
    const existing = sanitized.get(key);
    const target: TagCategoryPreset = existing ?? { main, subs: [] };

    const seenSubs = new Set(target.subs.map((s) => s.toLowerCase()));
    const subsRaw = Array.isArray(raw.subs) ? raw.subs : [];
    for (const sRaw of subsRaw) {
      if (typeof sRaw !== "string") continue;
      const cleanSub = normalizeTagSegment(sRaw);
      if (cleanSub && !seenSubs.has(cleanSub.toLowerCase())) {
        seenSubs.add(cleanSub.toLowerCase());
        target.subs.push(cleanSub);
      }
    }

    if (!existing) {
      sanitized.set(key, target);
    }
  }

  return Array.from(sanitized.values());
}

export function loadTagTaxonomy(): TagCategoryPreset[] {
  if (typeof localStorage === "undefined") {
    return cloneDefaultTagHierarchy();
  }
  try {
    const rawV2 = localStorage.getItem(TAG_TAXONOMY_V2_STORAGE_KEY);
    if (rawV2 !== null) {
      const parsedV2 = JSON.parse(rawV2);
      if (Array.isArray(parsedV2)) {
        return sanitizeTagTaxonomy(parsedV2 as TagCategoryPreset[]);
      }
    }
  } catch {
    // Fall through to legacy migration / defaults if v2 is corrupted
  }
  try {
    const rawV1 = localStorage.getItem(TAG_TAXONOMY_STORAGE_KEY);
    if (rawV1 !== null) {
      const parsedV1 = JSON.parse(rawV1);
      if (Array.isArray(parsedV1)) {
        const migrated = mergeTaxonomyWithDefaults(
          parsedV1 as TagCategoryPreset[]
        );
        saveTagTaxonomy(migrated);
        return migrated;
      }
    }
  } catch {
    // Ignore parse errors
  }
  return cloneDefaultTagHierarchy();
}

export function saveTagTaxonomy(categories: TagCategoryPreset[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      TAG_TAXONOMY_V2_STORAGE_KEY,
      JSON.stringify(sanitizeTagTaxonomy(categories))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertTagInTaxonomy(
  main: string,
  sub?: string | null
): TagCategoryPreset[] {
  const cleanMain = normalizeTagSegment(main);
  if (!cleanMain) return loadTagTaxonomy();

  const cleanSub = sub ? normalizeTagSegment(sub) : "";
  const current = loadTagTaxonomy();
  const next = current.map((cat) => ({ main: cat.main, subs: [...cat.subs] }));

  let category = next.find(
    (c) => c.main.toLowerCase() === cleanMain.toLowerCase()
  );
  if (!category) {
    category = { main: cleanMain, subs: [] };
    next.push(category);
  }

  if (
    cleanSub &&
    !category.subs.some((s) => s.toLowerCase() === cleanSub.toLowerCase())
  ) {
    category.subs.push(cleanSub);
  }

  saveTagTaxonomy(next);
  return next;
}

export function renameMainTagInTaxonomy(
  oldMain: string,
  newMain: string
): { taxonomy: TagCategoryPreset[]; oldMain: string; newMain: string } | null {
  const cleanOld = normalizeTagSegment(oldMain);
  const cleanNew = normalizeTagSegment(newMain);
  if (!cleanOld || !cleanNew || cleanOld === cleanNew) return null;

  const current = loadTagTaxonomy();
  const next = current.map((cat) => ({ main: cat.main, subs: [...cat.subs] }));
  const oldIdx = next.findIndex(
    (c) => c.main.toLowerCase() === cleanOld.toLowerCase()
  );
  if (oldIdx === -1) return null;

  const actualOldMain = next[oldIdx].main;
  const existingIdx = next.findIndex(
    (c, idx) =>
      idx !== oldIdx && c.main.toLowerCase() === cleanNew.toLowerCase()
  );

  if (existingIdx !== -1) {
    const target = next[existingIdx];
    const seenSubs = new Set(target.subs.map((s) => s.toLowerCase()));
    for (const s of next[oldIdx].subs) {
      if (!seenSubs.has(s.toLowerCase())) {
        seenSubs.add(s.toLowerCase());
        target.subs.push(s);
      }
    }
    target.main = cleanNew;
    next.splice(oldIdx, 1);
  } else {
    next[oldIdx].main = cleanNew;
  }

  saveTagTaxonomy(next);
  return { taxonomy: next, oldMain: actualOldMain, newMain: cleanNew };
}

export function deleteMainTagFromTaxonomy(main: string): TagCategoryPreset[] {
  const cleanMain = normalizeTagSegment(main);
  const current = loadTagTaxonomy();
  if (!cleanMain) return current;

  const next = current
    .filter((c) => c.main.toLowerCase() !== cleanMain.toLowerCase())
    .map((c) => ({ main: c.main, subs: [...c.subs] }));

  saveTagTaxonomy(next);
  return next;
}

export function renameSubTagInTaxonomy(
  main: string,
  oldSub: string,
  newSub: string
): {
  taxonomy: TagCategoryPreset[];
  main: string;
  oldSub: string;
  newSub: string;
} | null {
  const cleanMain = normalizeTagSegment(main);
  const cleanOldSub = normalizeTagSegment(oldSub);
  const cleanNewSub = normalizeTagSegment(newSub);
  if (
    !cleanMain ||
    !cleanOldSub ||
    !cleanNewSub ||
    cleanOldSub === cleanNewSub
  ) {
    return null;
  }

  const current = loadTagTaxonomy();
  const next = current.map((cat) => ({ main: cat.main, subs: [...cat.subs] }));
  const cat = next.find(
    (c) => c.main.toLowerCase() === cleanMain.toLowerCase()
  );
  if (!cat) return null;

  const oldSubIdx = cat.subs.findIndex(
    (s) => s.toLowerCase() === cleanOldSub.toLowerCase()
  );
  if (oldSubIdx === -1) return null;

  const actualOldSub = cat.subs[oldSubIdx];
  const existingSubIdx = cat.subs.findIndex(
    (s, idx) =>
      idx !== oldSubIdx && s.toLowerCase() === cleanNewSub.toLowerCase()
  );

  if (existingSubIdx !== -1) {
    cat.subs[existingSubIdx] = cleanNewSub;
    cat.subs.splice(oldSubIdx, 1);
  } else {
    cat.subs[oldSubIdx] = cleanNewSub;
  }

  saveTagTaxonomy(next);
  return {
    taxonomy: next,
    main: cat.main,
    oldSub: actualOldSub,
    newSub: cleanNewSub,
  };
}

export function deleteSubTagFromTaxonomy(
  main: string,
  sub: string
): TagCategoryPreset[] {
  const cleanMain = normalizeTagSegment(main);
  const cleanSub = normalizeTagSegment(sub);
  const current = loadTagTaxonomy();
  if (!cleanMain || !cleanSub) return current;

  const next = current.map((cat) => ({
    main: cat.main,
    subs:
      cat.main.toLowerCase() === cleanMain.toLowerCase()
        ? cat.subs.filter((s) => s.toLowerCase() !== cleanSub.toLowerCase())
        : [...cat.subs],
  }));

  saveTagTaxonomy(next);
  return next;
}

export function resetTagTaxonomyToDefaults(): TagCategoryPreset[] {
  const defaults = cloneDefaultTagHierarchy();
  saveTagTaxonomy(defaults);
  return defaults;
}

export function renameTagPaths(
  tagNames: string[],
  oldMain: string,
  newMain: string,
  oldSub?: string | null,
  newSub?: string | null
): string[] {
  const cleanOldMain = normalizeTagSegment(oldMain);
  const cleanNewMain = normalizeTagSegment(newMain);
  const cleanOldSub = oldSub ? normalizeTagSegment(oldSub) : "";
  const cleanNewSub = newSub ? normalizeTagSegment(newSub) : "";

  const mapped = tagNames.map((raw) => {
    const parsed = parseTagPath(raw);
    if (!parsed) return raw;

    if (cleanOldSub && cleanNewSub) {
      if (
        parsed.main.toLowerCase() === cleanOldMain.toLowerCase() &&
        (parsed.sub ?? "").toLowerCase() === cleanOldSub.toLowerCase()
      ) {
        return formatTagPath(parsed.main, cleanNewSub);
      }
      return parsed.name;
    }

    if (cleanNewMain && parsed.main.toLowerCase() === cleanOldMain.toLowerCase()) {
      return formatTagPath(cleanNewMain, parsed.sub);
    }
    return parsed.name;
  });

  return dedupeTags(mapped).map((t) => t.name);
}
