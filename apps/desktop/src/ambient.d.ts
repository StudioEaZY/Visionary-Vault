/// <reference types="vite/client" />

declare const __VVAULT_NIGHTLY__: boolean;
declare const __APP_VERSION__: string;

declare module 'prismjs/components/*';

declare module 'opentype.js' {
  export interface ParsedFont {
    names?: Record<string, Record<string, string>>;
    glyphs?: { length?: number };
    numGlyphs?: number;
    unitsPerEm?: number;
  }
  export function parse(buffer: ArrayBuffer): ParsedFont;
}

declare module 'upng-js' {
  export interface DecodedPng {
    width: number;
    height: number;
    depth: number;
    ctype: number;
    frames: Array<{
      rect: { x: number; y: number; width: number; height: number };
      delay: number;
      dispose: number;
      blend: number;
      data: Uint8Array;
    }>;
  }
  export function decode(buffer: ArrayBuffer): DecodedPng;
  export function toRGBA8(img: DecodedPng): ArrayBuffer[];
}

declare module 'gifuct-js' {
  export interface ParsedGifFrame {
    dims: { width: number; height: number; top: number; left: number };
    delay: number;
    disposalType: number;
    patch: Uint8ClampedArray;
  }
  export function parseGIF(buff: ArrayBuffer): unknown;
  export function decompressFrames(gif: unknown, buildImagePatch?: boolean): ParsedGifFrame[];
}
