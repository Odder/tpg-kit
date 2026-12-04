// The slice of UTIF.js Pinpoint's TIFF decoder uses. (@types/utif drags the
// whole of @types/node into the app's globals, so not that.)
declare module 'utif' {
  /** An image file directory: tags as `t<number>` keys (t256 = width, t257 = height). */
  export interface IFD {
    [tag: string]: unknown;
    width?: number;
    height?: number;
    data?: Uint8Array;
  }

  /** Parse the IFDs (cheap — pixel data isn't touched). */
  export function decode(buffer: ArrayBuffer): IFD[];
  /** Decompress one IFD's pixels; fills in width, height and data. */
  export function decodeImage(buffer: ArrayBuffer, ifd: IFD): void;
  /** That IFD as 8-bit RGBA, whatever its bit depth / colour model. */
  export function toRGBA8(ifd: IFD): Uint8Array;

  const UTIF: { decode: typeof decode; decodeImage: typeof decodeImage; toRGBA8: typeof toRGBA8 };
  export default UTIF;
}
