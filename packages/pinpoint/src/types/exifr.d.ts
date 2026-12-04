// biome-ignore-all lint/suspicious/noExplicitAny: exifr's parse result and tag values are untyped
// Types for the part of exifr (7.1.3) that this package uses: `parse`, `tagKeys` and `tagValues`.
//
// exifr's own index.d.ts starts with `/// <reference types="node" />`, which would pull
// @types/node into a core runtime program (check:core-types rejects that; D20). So tsconfig.json
// and tsconfig.test.json map `exifr` here through `paths` (D22b), and @tpg-kit/sky, which compiles
// this package's exif.ts through `@tpg-kit/pinpoint`, maps it here too. Only the types come from
// this file: the import still loads the real exifr at runtime.
//
// The declarations follow exifr's index.d.ts. `Input` keeps only the inputs every runtime has; it
// leaves out exifr's Buffer (Node), File and HTMLImageElement (DOM).

type Input = ArrayBuffer | SharedArrayBuffer | Uint8Array | DataView | string | Blob;

type Filter = (string | number)[];

interface FormatOptions {
  skip?: Filter;
  pick?: Filter;
  translateKeys?: boolean;
  translateValues?: boolean;
  reviveValues?: boolean;
  parse?: boolean; // XMP only
  multiSegment?: boolean; // XMP and icc only
}

interface Options extends FormatOptions {
  // TIFF segment IFD blocks
  tiff?: FormatOptions | boolean;
  ifd0?: FormatOptions; // cannot be disabled.
  ifd1?: FormatOptions | boolean;
  exif?: FormatOptions | boolean;
  gps?: FormatOptions | boolean;
  interop?: FormatOptions | boolean;
  // notable properties in TIFF
  makerNote?: boolean;
  userComment?: boolean;
  // Other segments
  xmp?: FormatOptions | boolean;
  icc?: FormatOptions | boolean;
  iptc?: FormatOptions | boolean;
  // JPEG only segment
  jfif?: FormatOptions | boolean;
  // PNG only segment
  ihdr?: FormatOptions | boolean;
  // other options
  sanitize?: boolean;
  mergeOutput?: boolean;
  firstChunkSize?: number;
  chunkSize?: number;
  chunkLimit?: number;
}

export function parse(data: Input, options?: Options | Filter | boolean): Promise<any>;

export const tagKeys: Map<string, Map<number, string>>;
export const tagValues: Map<string, Map<number, any>>;

declare const _default: {
  parse: typeof parse;
  tagKeys: typeof tagKeys;
  tagValues: typeof tagValues;
};

export default _default;
