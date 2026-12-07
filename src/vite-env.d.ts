/// <reference types="vite/client" />

declare module "*.mjs?url" {
  const src: string;
  export default src;
}

declare module "bidi-js" {
  export interface EmbeddingLevelsResult {
    paragraphs: { start: number; end: number; level: number }[];
    levels: Uint8Array;
  }

  export interface BidiEngine {
    getBidiCharType(char: string): number;
    getBidiCharTypeName(char: string): string;
    getEmbeddingLevels(
      str: string,
      baseDirection?: "ltr" | "rtl" | "auto"
    ): EmbeddingLevelsResult;
    getReorderSegments(
      str: string,
      embedLevelsResult: EmbeddingLevelsResult,
      start?: number,
      end?: number
    ): [number, number][];
    getReorderedIndices(
      str: string,
      embedLevelsResult: EmbeddingLevelsResult,
      start?: number,
      end?: number
    ): number[];
    getReorderedString(
      str: string,
      embedLevelsResult: EmbeddingLevelsResult,
      start?: number,
      end?: number
    ): string;
    getMirroredCharacter(char: string): string | null;
  }

  export default function bidiFactory(): BidiEngine;
}
