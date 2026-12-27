import { create } from "zustand";
import {
  dedupeTags,
  generateId,
  isWritableDiskPath,
  loadRecentPapers,
  renameTagPaths,
  saveRecentPapers,
  type CreateHighlightInput,
  type HighlightRecord,
  type PaperRecord,
  type UpdateHighlightInput,
} from "../services/annotationTypes";
import { evictPdfBinary } from "../services/pdfManager";
import {
  saveAnnotatedPdfToFile,
  saveAnnotationsDirectlyToOriginalPdf,
} from "../services/pdfAnnotator";
import { useAppStore } from "./useAppStore";

export type PdfSaveState = "idle" | "dirty" | "saving" | "saved" | "error";

interface LibraryState {
  papers: PaperRecord[];
  activePaperId: string | null;
  highlights: HighlightRecord[];
  saveState: PdfSaveState;
  saveError: string | null;
  selectedMainTag: string | null;
  selectedSubTag: string | null;
  librarySearchQuery: string;
  isLoading: boolean;

  initializeLibrary: () => Promise<void>;
  registerImportedPapers: (
    imported: PaperRecord[],
    deduplicated: PaperRecord[]
  ) => void;
  selectPaper: (paperId: string | null) => Promise<void>;
  addOrSelectPaper: (paper: PaperRecord) => Promise<void>;
  removePaper: (paperId: string) => Promise<void>;
  editPaperMeta: (
    paperId: string,
    updates: { title?: string; authors?: string | null; page_count?: number }
  ) => Promise<void>;

  setSelectedTagFilter: (main: string | null, sub?: string | null) => void;
  setLibrarySearchQuery: (query: string) => void;

  /** Hydrates active paper annotations directly from the loaded PDF binary */
  setLoadedHighlights: (paperId: string, loaded: HighlightRecord[]) => void;

  addHighlight: (input: CreateHighlightInput) => Promise<HighlightRecord>;
  modifyHighlight: (
    highlightId: string,
    updates: UpdateHighlightInput
  ) => Promise<void>;
  removeHighlight: (highlightId: string) => Promise<void>;
  renameTagAcrossActiveHighlights: (
    oldMain: string,
    newMain: string,
    oldSub?: string | null,
    newSub?: string | null
  ) => void;

  saveActivePdfNow: (interactiveIfVirtual?: boolean) => Promise<boolean>;
  saveActivePdfAs: () => Promise<boolean>;
}

let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
let activeWritePromise: Promise<boolean> | null = null;
let mutationCounter = 0;

function clearAutoSaveTimer() {
  if (autoSaveTimer !== null) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
}

export const useLibraryStore = create<LibraryState>((set, get) => {
  const executeSerializedSave = async (
    targetPaperId: string | null,
    interactiveIfVirtual: boolean
  ): Promise<boolean> => {
    clearAutoSaveTimer();

    if (activeWritePromise) {
      await activeWritePromise.catch(() => false);
    }

    const runWrite = async (): Promise<boolean> => {
      const state = get();
      const paperId = targetPaperId ?? state.activePaperId;
      if (!paperId) return false;

      const paper = state.papers.find((p) => p.id === paperId);
      if (!paper) return false;

      // Only flush annotations belonging to the currently active paper
      if (state.activePaperId !== paper.id) return false;

      if (interactiveIfVirtual && !isWritableDiskPath(paper.file_path)) {
        return await get().saveActivePdfAs();
      }

      const startMutation = mutationCounter;
      const snapshotHighlights = state.highlights;
      set({ saveState: "saving", saveError: null });

      try {
        const result = await saveAnnotationsDirectlyToOriginalPdf(
          paper,
          snapshotHighlights
        );

        const latest = get();
        if (latest.activePaperId === paper.id) {
          if (mutationCounter !== startMutation) {
            set({ saveState: "dirty" });
            if (useAppStore.getState().autoSaveEnabled) {
              scheduleDebouncedAutoSave();
            }
          } else {
            set({
              saveState: result.savedToDisk ? "saved" : "saved",
              saveError: null,
            });
          }
        }
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (get().activePaperId === paper.id) {
          set({ saveState: "error", saveError: msg });
        }
        useAppStore
          .getState()
          .showStatusBanner(
            `Could not save PDF (${msg}). Close external PDF viewers or use Save As.`
          );
        return false;
      }
    };

    const p = runWrite().finally(() => {
      if (activeWritePromise === p) {
        activeWritePromise = null;
      }
    });
    activeWritePromise = p;
    return p;
  };

  const scheduleDebouncedAutoSave = () => {
    clearAutoSaveTimer();
    if (!useAppStore.getState().autoSaveEnabled) return;

    const currentPaperId = get().activePaperId;
    if (!currentPaperId) return;

    autoSaveTimer = setTimeout(() => {
      autoSaveTimer = null;
      if (!useAppStore.getState().autoSaveEnabled) return;
      if (get().activePaperId !== currentPaperId) return;
      void executeSerializedSave(currentPaperId, false);
    }, 1000);
  };

  return {
    papers: [],
    activePaperId: null,
    highlights: [],
    saveState: "idle",
    saveError: null,
    selectedMainTag: null,
    selectedSubTag: null,
    librarySearchQuery: "",
    isLoading: false,

    initializeLibrary: async () => {
      set({ isLoading: true });
      try {
        const papers = loadRecentPapers();
        const firstPaperId = papers[0]?.id ?? null;
        set({
          papers,
          activePaperId: firstPaperId,
          highlights: [],
          saveState: "idle",
          saveError: null,
          isLoading: false,
        });
      } catch (err) {
        console.error("[Awraq] Failed to initialize recent files:", err);
        set({ isLoading: false });
      }
    },

    registerImportedPapers: (imported, deduplicated) => {
      const current = get().papers;
      const byId = new Map<string, PaperRecord>();

      for (const p of [...imported, ...deduplicated, ...current]) {
        if (!byId.has(p.id)) {
          byId.set(p.id, p);
        }
      }

      const nextPapers = Array.from(byId.values());
      saveRecentPapers(nextPapers);
      set({ papers: nextPapers });
    },

    selectPaper: async (paperId) => {
      const currentState = get();
      if (currentState.activePaperId === paperId) return;

      // Flush unsaved edits on outgoing paper before switching
      if (
        currentState.activePaperId &&
        currentState.saveState === "dirty" &&
        useAppStore.getState().autoSaveEnabled
      ) {
        await executeSerializedSave(currentState.activePaperId, false);
      } else {
        clearAutoSaveTimer();
      }

      useAppStore.getState().setActiveHighlightId(null);
      useAppStore.getState().setActivePopup(null);

      set({
        activePaperId: paperId,
        highlights: [],
        saveState: "idle",
        saveError: null,
        selectedMainTag: null,
        selectedSubTag: null,
      });
    },

    addOrSelectPaper: async (paper) => {
      get().registerImportedPapers([paper], []);
      const wasAlreadyActive = get().activePaperId === paper.id;
      if (wasAlreadyActive) {
        useAppStore.getState().triggerPdfReload();
      } else {
        await get().selectPaper(paper.id);
      }
    },

    removePaper: async (paperId) => {
      clearAutoSaveTimer();
      evictPdfBinary(paperId);
      const nextPapers = get().papers.filter((p) => p.id !== paperId);
      saveRecentPapers(nextPapers);

      const currentActive = get().activePaperId;
      const nextActive =
        currentActive === paperId ? (nextPapers[0]?.id ?? null) : currentActive;

      if (currentActive === paperId) {
        useAppStore.getState().setActiveHighlightId(null);
        useAppStore.getState().setActivePopup(null);
      }

      set({
        papers: nextPapers,
        activePaperId: nextActive,
        ...(currentActive === paperId
          ? {
              highlights: [],
              saveState: "idle",
              saveError: null,
              selectedMainTag: null,
              selectedSubTag: null,
            }
          : {}),
      });
    },

    editPaperMeta: async (paperId, updates) => {
      const nextPapers = get().papers.map((p) =>
        p.id === paperId
          ? {
              ...p,
              title:
                updates.title !== undefined
                  ? updates.title.trim() || p.title
                  : p.title,
              authors:
                updates.authors !== undefined ? updates.authors : p.authors,
              page_count:
                updates.page_count !== undefined
                  ? updates.page_count
                  : p.page_count,
            }
          : p
      );
      saveRecentPapers(nextPapers);
      mutationCounter++;
      set({
        papers: nextPapers,
        ...(get().activePaperId === paperId
          ? { saveState: "dirty", saveError: null }
          : {}),
      });
      if (get().activePaperId === paperId) {
        scheduleDebouncedAutoSave();
      }
    },

    setSelectedTagFilter: (main, sub = null) =>
      set({
        selectedMainTag: main,
        selectedSubTag: main ? sub : null,
      }),

    setLibrarySearchQuery: (query) => set({ librarySearchQuery: query }),

    setLoadedHighlights: (paperId, loaded) => {
      if (get().activePaperId !== paperId) return;

      // Sync discovered Main -> Sub tags from the PDF into the reusable taxonomy
      const addTagCat = useAppStore.getState().addTagCategory;
      for (const hl of loaded) {
        for (const tag of hl.tags) {
          addTagCat(tag.main, tag.sub);
        }
      }

      set({
        highlights: loaded,
        saveState: "idle",
        saveError: null,
      });
    },

    addHighlight: async (input) => {
      const resolvedTags = dedupeTags([
        ...(input.tags ?? []),
        ...(input.tagNames ?? []),
      ]);

      const addTagCat = useAppStore.getState().addTagCategory;
      for (const tag of resolvedTags) {
        addTagCat(tag.main, tag.sub);
      }

      const created: HighlightRecord = {
        id: input.id ?? generateId(),
        paper_id: input.paper_id,
        page_number: input.page_number,
        type: input.type ?? "highlight",
        text_content: input.text_content,
        prefix_context: input.prefix_context ?? null,
        suffix_context: input.suffix_context ?? null,
        rects_json: JSON.stringify(input.rects),
        rects: input.rects,
        ...(input.inkStrokes ? { inkStrokes: input.inkStrokes } : {}),
        ...(input.fontSize !== undefined ? { fontSize: input.fontSize } : {}),
        ...(input.strokeWidth !== undefined
          ? { strokeWidth: input.strokeWidth }
          : {}),
        color: input.color ?? "#fde047",
        note: input.note?.trim() || null,
        tags: resolvedTags,
        author: input.author ?? "Awraq",
        created_at: input.created_at ?? new Date().toISOString(),
      };

      mutationCounter++;
      set((s) => ({
        highlights: [...s.highlights, created],
        saveState: "dirty",
        saveError: null,
      }));
      scheduleDebouncedAutoSave();
      return created;
    },

    modifyHighlight: async (highlightId, updates) => {
      const addTagCat = useAppStore.getState().addTagCategory;

      mutationCounter++;
      set((s) => ({
        highlights: s.highlights.map((hl) => {
          if (hl.id !== highlightId) return hl;

          let nextTags = hl.tags;
          if (updates.tags !== undefined || updates.tagNames !== undefined) {
            nextTags = dedupeTags([
              ...(updates.tags ?? []),
              ...(updates.tagNames ?? []),
            ]);
            for (const tag of nextTags) {
              addTagCat(tag.main, tag.sub);
            }
          }

          const nextRects = updates.rects ?? hl.rects;
          return {
            ...hl,
            ...(updates.type !== undefined ? { type: updates.type } : {}),
            ...(updates.text_content !== undefined
              ? { text_content: updates.text_content }
              : {}),
            ...(updates.rects !== undefined
              ? { rects: nextRects, rects_json: JSON.stringify(nextRects) }
              : {}),
            ...(updates.inkStrokes !== undefined
              ? { inkStrokes: updates.inkStrokes }
              : {}),
            ...(updates.fontSize !== undefined
              ? { fontSize: updates.fontSize }
              : {}),
            ...(updates.strokeWidth !== undefined
              ? { strokeWidth: updates.strokeWidth }
              : {}),
            ...(updates.color !== undefined ? { color: updates.color } : {}),
            ...(updates.note !== undefined
              ? { note: updates.note?.trim() || null }
              : {}),
            tags: nextTags,
          };
        }),
        saveState: "dirty",
        saveError: null,
      }));
      scheduleDebouncedAutoSave();
    },

    removeHighlight: async (highlightId) => {
      if (useAppStore.getState().activeHighlightId === highlightId) {
        useAppStore.getState().setActiveHighlightId(null);
      }
      if (useAppStore.getState().activePopupHighlightId === highlightId) {
        useAppStore.getState().setActivePopup(null);
      }

      mutationCounter++;
      set((s) => ({
        highlights: s.highlights.filter((hl) => hl.id !== highlightId),
        saveState: "dirty",
        saveError: null,
      }));
      scheduleDebouncedAutoSave();
    },

    renameTagAcrossActiveHighlights: (oldMain, newMain, oldSub, newSub) => {
      const state = get();
      let anyChanged = false;

      const nextHighlights = state.highlights.map((hl) => {
        const prevNames = hl.tags.map((t) => t.name);
        const nextNames = renameTagPaths(
          prevNames,
          oldMain,
          newMain,
          oldSub,
          newSub
        );
        const unchanged =
          nextNames.length === prevNames.length &&
          nextNames.every((name, idx) => name === prevNames[idx]);
        if (unchanged) return hl;
        anyChanged = true;
        return {
          ...hl,
          tags: dedupeTags(nextNames),
        };
      });

      let nextSelectedMain = state.selectedMainTag;
      let nextSelectedSub = state.selectedSubTag;
      let filterChanged = false;

      const oldMainLower = oldMain.trim().toLowerCase();
      const oldSubLower = oldSub ? oldSub.trim().toLowerCase() : "";

      if (
        nextSelectedMain &&
        nextSelectedMain.toLowerCase() === oldMainLower
      ) {
        if (oldSubLower && newSub) {
          if (
            nextSelectedSub &&
            nextSelectedSub.toLowerCase() === oldSubLower &&
            nextSelectedSub !== newSub
          ) {
            nextSelectedSub = newSub;
            filterChanged = true;
          }
        } else if (newMain && nextSelectedMain !== newMain) {
          nextSelectedMain = newMain;
          filterChanged = true;
        }
      }

      if (anyChanged) {
        mutationCounter++;
        set({
          highlights: nextHighlights,
          selectedMainTag: nextSelectedMain,
          selectedSubTag: nextSelectedSub,
          saveState: "dirty",
          saveError: null,
        });
        scheduleDebouncedAutoSave();
      } else if (filterChanged) {
        set({
          selectedMainTag: nextSelectedMain,
          selectedSubTag: nextSelectedSub,
        });
      }
    },

    saveActivePdfNow: async (interactiveIfVirtual = false) => {
      return await executeSerializedSave(null, interactiveIfVirtual);
    },

    saveActivePdfAs: async () => {
      clearAutoSaveTimer();
      const state = get();
      const paper = state.papers.find((p) => p.id === state.activePaperId);
      if (!paper) return false;

      set({ saveState: "saving", saveError: null });
      try {
        const res = await saveAnnotatedPdfToFile(paper, state.highlights);
        if (!res.saved) {
          set({
            saveState: state.highlights.length > 0 ? "dirty" : "idle",
          });
          return false;
        }

        if (res.targetPath && !isWritableDiskPath(paper.file_path)) {
          const nextPapers = get().papers.map((p) =>
            p.id === paper.id ? { ...p, file_path: res.targetPath! } : p
          );
          saveRecentPapers(nextPapers);
          set({ papers: nextPapers });
        }

        set({ saveState: "saved", saveError: null });
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set({ saveState: "error", saveError: msg });
        return false;
      }
    },
  };
});
