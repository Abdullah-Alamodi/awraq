import { create } from "zustand";
import i18n from "../i18n/config";
import type { PDFOutlineNode } from "../services/pdfManager";
import {
  deleteMainTagFromTaxonomy,
  deleteSubTagFromTaxonomy,
  loadTagTaxonomy,
  renameMainTagInTaxonomy,
  renameSubTagInTaxonomy,
  resetTagTaxonomyToDefaults,
  upsertTagInTaxonomy,
  type AnnotationType,
  type HighlightColor,
  type TagCategoryPreset,
} from "../services/annotationTypes";
import type { ExtractedPageModel } from "../services/pdfStructureExtractor";

export type AppLanguage = "en" | "ar";
export type AppTheme = "light" | "dark";
export type LeftSidebarTab = "papers" | "outline";
export type AnnotationTool = "select" | AnnotationType;

export interface ColorSwatchOption {
  hex: HighlightColor;
  label: string;
  isCustom?: boolean;
}

/**
 * 6 Eye-Relief Notion-Style Academic Highlight & Annotation Colors
 */
export const DEFAULT_HIGHLIGHT_COLORS: ColorSwatchOption[] = [
  { hex: "#EFE3A6", label: "Warm Butter" },
  { hex: "#CDE0CA", label: "Soft Sage" },
  { hex: "#C6DAE6", label: "Mist Blue" },
  { hex: "#E9CCD2", label: "Dusty Rose" },
  { hex: "#DAD0E8", label: "Soft Lavender" },
  { hex: "#F2D4B7", label: "Warm Apricot" },
];

const CUSTOM_COLORS_STORAGE_KEY = "awraq_custom_colors_v1";
const AUTOSAVE_STORAGE_KEY = "awraq_autosave_v1";
const DARK_PDF_TINT_STORAGE_KEY = "awraq_dark_pdf_tint_v1";

function loadSavedDarkPdfTint(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = localStorage.getItem(DARK_PDF_TINT_STORAGE_KEY);
    if (raw === "false") return false;
  } catch {
    // ignore
  }
  return true;
}

function loadSavedCustomColors(): ColorSwatchOption[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CUSTOM_COLORS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return [];
}

function loadSavedAutoSave(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = localStorage.getItem(AUTOSAVE_STORAGE_KEY);
    if (raw === "false") return false;
  } catch {
    // ignore
  }
  return true;
}

interface AppState {
  language: AppLanguage;
  isRTL: boolean;
  theme: AppTheme;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  leftSidebarTab: LeftSidebarTab;
  zoom: number; // 0.5 to 3.0 (50% - 300%)
  currentPage: number;
  totalPages: number;
  targetScrollPage: { page: number; timestamp: number } | null;
  globalSearchQuery: string;
  outline: PDFOutlineNode[];
  pageTexts: Record<number, string>;
  structuredPages: Record<number, ExtractedPageModel>;
  activeHighlightId: string | null;
  activePopupHighlightId: string | null;
  activePopupAnchor: { x: number; y: number } | null;
  statusBanner: string | null;
  customColors: ColorSwatchOption[];

  // Acrobat / Xodo / Firefox style annotation toolbar state
  activeTool: AnnotationTool;
  activeColor: HighlightColor;
  inkStrokeWidth: number;
  freeTextFontSize: number;
  autoSaveEnabled: boolean;
  darkPdfTint: boolean;
  reloadNonce: number;

  // Hierarchical Main -> Sub tag taxonomy
  tagTaxonomy: TagCategoryPreset[];
  tagManagerOpen: boolean;

  setLanguage: (lang: AppLanguage) => void;
  toggleLanguage: () => void;
  setTheme: (theme: AppTheme) => void;
  toggleTheme: () => void;
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setLeftSidebarTab: (tab: LeftSidebarTab) => void;
  setZoom: (zoom: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  setCurrentPage: (page: number) => void;
  setTotalPages: (total: number) => void;
  jumpToPage: (page: number) => void;
  setGlobalSearchQuery: (query: string) => void;
  setOutline: (outline: PDFOutlineNode[]) => void;
  setPageTexts: (pageTexts: Record<number, string>) => void;
  setSinglePageText: (pageNumber: number, text: string) => void;
  setStructuredPages: (
    structuredPages: Record<number, ExtractedPageModel>
  ) => void;
  setActiveHighlightId: (id: string | null) => void;
  setActivePopup: (
    id: string | null,
    anchor?: { x: number; y: number } | null
  ) => void;
  showStatusBanner: (msg: string | null) => void;
  addCustomColor: (hex: string, label?: string) => HighlightColor;
  removeCustomColor: (hex: string) => void;

  setActiveTool: (tool: AnnotationTool) => void;
  setActiveColor: (color: HighlightColor) => void;
  setInkStrokeWidth: (width: number) => void;
  setFreeTextFontSize: (size: number) => void;
  setAutoSaveEnabled: (enabled: boolean) => void;
  toggleAutoSave: () => void;
  toggleDarkPdfTint: () => void;
  triggerPdfReload: () => void;
  addTagCategory: (main: string, sub?: string | null) => void;
  setTagManagerOpen: (open: boolean) => void;
  renameTagCategory: (
    oldMain: string,
    newMain: string
  ) => { oldMain: string; newMain: string } | null;
  deleteTagCategory: (main: string) => void;
  renameSubTag: (
    main: string,
    oldSub: string,
    newSub: string
  ) => { main: string; oldSub: string; newSub: string } | null;
  deleteSubTag: (main: string, sub: string) => void;
  resetTagTaxonomy: () => void;
}

const initialLang: AppLanguage =
  (typeof window !== "undefined" &&
    (localStorage.getItem("awraq_lang") as AppLanguage)) ||
  "en";

const initialTheme: AppTheme =
  (typeof window !== "undefined" &&
    (localStorage.getItem("awraq_theme") as AppTheme)) ||
  "light";

function applyThemeToDom(theme: AppTheme) {
  if (typeof document === "undefined") return;
  if (theme === "dark") {
    document.documentElement.classList.add("dark");
  } else {
    document.documentElement.classList.remove("dark");
  }
}

applyThemeToDom(initialTheme);

export const useAppStore = create<AppState>((set, get) => ({
  language: initialLang,
  isRTL: initialLang === "ar",
  theme: initialTheme,
  leftSidebarOpen: true,
  rightSidebarOpen: true,
  leftSidebarTab: "papers",
  zoom: 1.2,
  currentPage: 1,
  totalPages: 0,
  targetScrollPage: null,
  globalSearchQuery: "",
  outline: [],
  pageTexts: {},
  structuredPages: {},
  activeHighlightId: null,
  activePopupHighlightId: null,
  activePopupAnchor: null,
  statusBanner: null,
  customColors: loadSavedCustomColors(),

  activeTool: "select",
  activeColor: "#EFE3A6",
  inkStrokeWidth: 2.5,
  freeTextFontSize: 13,
  autoSaveEnabled: loadSavedAutoSave(),
  darkPdfTint: loadSavedDarkPdfTint(),
  reloadNonce: 0,

  tagTaxonomy: loadTagTaxonomy(),
  tagManagerOpen: false,

  setLanguage: (lang) => {
    i18n.changeLanguage(lang);
    if (typeof window !== "undefined") {
      localStorage.setItem("awraq_lang", lang);
      document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
      document.documentElement.lang = lang;
    }
    set({ language: lang, isRTL: lang === "ar" });
  },

  toggleLanguage: () => {
    const next: AppLanguage = get().language === "en" ? "ar" : "en";
    get().setLanguage(next);
  },

  setTheme: (theme) => {
    if (typeof window !== "undefined") {
      localStorage.setItem("awraq_theme", theme);
    }
    applyThemeToDom(theme);
    set({ theme });
  },

  toggleTheme: () => {
    const next: AppTheme = get().theme === "light" ? "dark" : "light";
    get().setTheme(next);
  },

  toggleLeftSidebar: () =>
    set((s) => ({ leftSidebarOpen: !s.leftSidebarOpen })),

  toggleRightSidebar: () =>
    set((s) => ({ rightSidebarOpen: !s.rightSidebarOpen })),

  setLeftSidebarTab: (tab) => set({ leftSidebarTab: tab }),

  setZoom: (zoom) => {
    const clamped = Math.min(3.0, Math.max(0.5, Number(zoom.toFixed(2))));
    set({ zoom: clamped });
  },

  zoomIn: () => {
    const next = Math.min(3.0, Number((get().zoom + 0.15).toFixed(2)));
    set({ zoom: next });
  },

  zoomOut: () => {
    const next = Math.max(0.5, Number((get().zoom - 0.15).toFixed(2)));
    set({ zoom: next });
  },

  resetZoom: () => set({ zoom: 1.2 }),

  setCurrentPage: (page) => set({ currentPage: page }),

  setTotalPages: (total) => set({ totalPages: total }),

  jumpToPage: (page) => {
    const total = get().totalPages;
    if (total <= 0) return;
    const clamped = Math.max(1, Math.min(total, page));
    set({
      currentPage: clamped,
      targetScrollPage: { page: clamped, timestamp: Date.now() },
    });
  },

  setGlobalSearchQuery: (query) => set({ globalSearchQuery: query }),

  setOutline: (outline) => set({ outline }),

  setPageTexts: (pageTexts) => set({ pageTexts }),

  setStructuredPages: (structuredPages) => set({ structuredPages }),

  setSinglePageText: (pageNumber, text) =>
    set((s) => ({
      pageTexts: {
        ...s.pageTexts,
        [pageNumber]: text,
      },
    })),

  setActiveHighlightId: (id) => set({ activeHighlightId: id }),

  setActivePopup: (id, anchor = null) =>
    set({
      activePopupHighlightId: id,
      activePopupAnchor: id ? anchor : null,
      ...(id ? { activeHighlightId: id } : {}),
    }),

  showStatusBanner: (msg) => {
    set({ statusBanner: msg });
    if (msg) {
      setTimeout(() => {
        if (get().statusBanner === msg) {
          set({ statusBanner: null });
        }
      }, 4200);
    }
  },

  addCustomColor: (rawHex, label) => {
    const normalizedHex = rawHex.trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/i.test(normalizedHex)) {
      return "#fde047";
    }

    const alreadyInDefaults = DEFAULT_HIGHLIGHT_COLORS.some(
      (c) => c.hex.toLowerCase() === normalizedHex
    );
    const currentCustom = get().customColors;
    const alreadyInCustom = currentCustom.some(
      (c) => c.hex.toLowerCase() === normalizedHex
    );

    if (!alreadyInDefaults && !alreadyInCustom) {
      const nextCustom: ColorSwatchOption[] = [
        ...currentCustom,
        {
          hex: normalizedHex,
          label: label?.trim() || `Custom (${normalizedHex.toUpperCase()})`,
          isCustom: true,
        },
      ];
      if (typeof window !== "undefined") {
        localStorage.setItem(
          CUSTOM_COLORS_STORAGE_KEY,
          JSON.stringify(nextCustom)
        );
      }
      set({ customColors: nextCustom });
    }

    return normalizedHex;
  },

  removeCustomColor: (hexToRemove) => {
    const normalized = hexToRemove.trim().toLowerCase();
    const nextCustom = get().customColors.filter(
      (c) => c.hex.toLowerCase() !== normalized
    );
    if (typeof window !== "undefined") {
      localStorage.setItem(
        CUSTOM_COLORS_STORAGE_KEY,
        JSON.stringify(nextCustom)
      );
    }
    set({ customColors: nextCustom });
  },

  setActiveTool: (tool) => set({ activeTool: tool }),

  setActiveColor: (color) => set({ activeColor: color }),

  setInkStrokeWidth: (width) => set({ inkStrokeWidth: width }),

  setFreeTextFontSize: (size) => set({ freeTextFontSize: size }),

  setAutoSaveEnabled: (enabled) => {
    if (typeof window !== "undefined") {
      localStorage.setItem(AUTOSAVE_STORAGE_KEY, String(enabled));
    }
    set({ autoSaveEnabled: enabled });
  },

  toggleAutoSave: () => {
    get().setAutoSaveEnabled(!get().autoSaveEnabled);
  },

  toggleDarkPdfTint: () => {
    const next = !get().darkPdfTint;
    if (typeof window !== "undefined") {
      localStorage.setItem(DARK_PDF_TINT_STORAGE_KEY, String(next));
    }
    set({ darkPdfTint: next });
  },

  triggerPdfReload: () => set((s) => ({ reloadNonce: s.reloadNonce + 1 })),

  addTagCategory: (main, sub) => {
    const next = upsertTagInTaxonomy(main, sub);
    set({ tagTaxonomy: next });
  },

  setTagManagerOpen: (open) => set({ tagManagerOpen: open }),

  renameTagCategory: (oldMain, newMain) => {
    const result = renameMainTagInTaxonomy(oldMain, newMain);
    if (!result) return null;
    set({ tagTaxonomy: result.taxonomy });
    return { oldMain: result.oldMain, newMain: result.newMain };
  },

  deleteTagCategory: (main) => {
    const next = deleteMainTagFromTaxonomy(main);
    set({ tagTaxonomy: next });
  },

  renameSubTag: (main, oldSub, newSub) => {
    const result = renameSubTagInTaxonomy(main, oldSub, newSub);
    if (!result) return null;
    set({ tagTaxonomy: result.taxonomy });
    return {
      main: result.main,
      oldSub: result.oldSub,
      newSub: result.newSub,
    };
  },

  deleteSubTag: (main, sub) => {
    const next = deleteSubTagFromTaxonomy(main, sub);
    set({ tagTaxonomy: next });
  },

  resetTagTaxonomy: () => {
    const next = resetTagTaxonomyToDefaults();
    set({ tagTaxonomy: next });
  },
}));
