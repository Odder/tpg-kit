// The globals every JS runtime has (browsers, Web Workers, Node, Deno, Bun, Cloudflare Workers).
// core.json compiles with `lib: ["ES2022"]` and no DOM, and this file adds back only these, so a
// stray `window`, `document`, `localStorage` or `indexedDB` in a core package fails the typecheck.
//
// The signatures follow TypeScript's lib.dom.d.ts (TS 5.9), so code written against the DOM types
// checks the same here. Two differences, both because a non-browser runtime behaves differently:
// a timer handler must be a function (no string handlers), and the members that need a DOM type
// (Blob's stream and bytes, MessagePort …) are left out; SubtleCrypto is HMAC-only (below).
//
// Keep this list in step with docs/architecture.md ("How the rules are enforced"). Adding a global
// here is a layer decision, not a convenience.

// console
interface Console {
  assert(condition?: boolean, ...data: unknown[]): void;
  clear(): void;
  count(label?: string): void;
  countReset(label?: string): void;
  debug(...data: unknown[]): void;
  dir(item?: unknown, options?: unknown): void;
  dirxml(...data: unknown[]): void;
  error(...data: unknown[]): void;
  group(...data: unknown[]): void;
  groupCollapsed(...data: unknown[]): void;
  groupEnd(): void;
  info(...data: unknown[]): void;
  log(...data: unknown[]): void;
  table(tabularData?: unknown, properties?: string[]): void;
  time(label?: string): void;
  timeEnd(label?: string): void;
  timeLog(label?: string, ...data: unknown[]): void;
  timeStamp(label?: string): void;
  trace(...data: unknown[]): void;
  warn(...data: unknown[]): void;
}
declare var console: Console;

// setTimeout / clearTimeout. The id is typed as a number, as in the DOM; Node returns an object,
// so treat it as an opaque handle that only goes back into clearTimeout.
declare function setTimeout(handler: (...args: never[]) => unknown, timeout?: number, ...args: unknown[]): number;
declare function clearTimeout(id: number | undefined): void;

// queueMicrotask
declare function queueMicrotask(callback: () => void): void;

// structuredClone
interface StructuredSerializeOptions {
  transfer?: ArrayBuffer[];
}
declare function structuredClone<T = unknown>(value: T, options?: StructuredSerializeOptions): T;

// TextEncoder / TextDecoder
interface TextEncoderEncodeIntoResult {
  read: number;
  written: number;
}
interface TextEncoderCommon {
  readonly encoding: string;
}
interface TextEncoder extends TextEncoderCommon {
  encode(input?: string): Uint8Array<ArrayBuffer>;
  encodeInto(source: string, destination: Uint8Array<ArrayBufferLike>): TextEncoderEncodeIntoResult;
}
declare var TextEncoder: {
  prototype: TextEncoder;
  new (): TextEncoder;
};

type AllowSharedBufferSource = ArrayBufferLike | ArrayBufferView<ArrayBufferLike>;
interface TextDecodeOptions {
  stream?: boolean;
}
interface TextDecoderOptions {
  fatal?: boolean;
  ignoreBOM?: boolean;
}
interface TextDecoderCommon {
  readonly encoding: string;
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;
}
interface TextDecoder extends TextDecoderCommon {
  decode(input?: AllowSharedBufferSource, options?: TextDecodeOptions): string;
}
declare var TextDecoder: {
  prototype: TextDecoder;
  new (label?: string, options?: TextDecoderOptions): TextDecoder;
};

// URL / URLSearchParams (URL.createObjectURL and revokeObjectURL need Blob, so they're left out)
interface URL {
  hash: string;
  host: string;
  hostname: string;
  href: string;
  toString(): string;
  readonly origin: string;
  password: string;
  pathname: string;
  port: string;
  protocol: string;
  search: string;
  readonly searchParams: URLSearchParams;
  username: string;
  toJSON(): string;
}
declare var URL: {
  prototype: URL;
  new (url: string | URL, base?: string | URL): URL;
  canParse(url: string | URL, base?: string | URL): boolean;
  parse(url: string | URL, base?: string | URL): URL | null;
};

interface URLSearchParamsIterator<T> extends IteratorObject<T, BuiltinIteratorReturn, unknown> {
  [Symbol.iterator](): URLSearchParamsIterator<T>;
}
interface URLSearchParams {
  readonly size: number;
  append(name: string, value: string): void;
  delete(name: string, value?: string): void;
  get(name: string): string | null;
  getAll(name: string): string[];
  has(name: string, value?: string): boolean;
  set(name: string, value: string): void;
  sort(): void;
  toString(): string;
  forEach(callbackfn: (value: string, key: string, parent: URLSearchParams) => void, thisArg?: unknown): void;
  [Symbol.iterator](): URLSearchParamsIterator<[string, string]>;
  entries(): URLSearchParamsIterator<[string, string]>;
  keys(): URLSearchParamsIterator<string>;
  values(): URLSearchParamsIterator<string>;
}
declare var URLSearchParams: {
  prototype: URLSearchParams;
  new (init?: string[][] | Record<string, string> | string | URLSearchParams): URLSearchParams;
};

// performance.now
interface Performance {
  now(): number;
}
declare var performance: Performance;

// crypto.getRandomValues, and crypto.subtle for HMAC only (board's livePlayerId, shared with
// the Cloudflare Worker). Workers, Node 19+, Deno and Bun always have crypto.subtle; browsers only
// on secure pages (https, localhost), like randomUUID. Only a raw-key importKey and sign are
// declared, with lib.dom.d.ts's signatures narrowed to that; other algorithms stay undeclared until
// code needs them.
type KeyUsage = 'decrypt' | 'deriveBits' | 'deriveKey' | 'encrypt' | 'sign' | 'unwrapKey' | 'verify' | 'wrapKey';
type KeyType = 'private' | 'public' | 'secret';
type BufferSource = ArrayBufferView<ArrayBuffer> | ArrayBuffer;
interface Algorithm {
  name: string;
}
type AlgorithmIdentifier = Algorithm | string;
interface KeyAlgorithm {
  name: string;
}
interface HmacImportParams extends Algorithm {
  hash: AlgorithmIdentifier;
  length?: number;
}
interface CryptoKey {
  readonly algorithm: KeyAlgorithm;
  readonly extractable: boolean;
  readonly type: KeyType;
  readonly usages: KeyUsage[];
}
interface SubtleCrypto {
  importKey(format: 'raw', keyData: BufferSource, algorithm: HmacImportParams, extractable: boolean, keyUsages: KeyUsage[]): Promise<CryptoKey>;
  sign(algorithm: 'HMAC' | Algorithm, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer>;
}
interface Crypto {
  getRandomValues<T extends ArrayBufferView>(array: T): T;
  randomUUID(): `${string}-${string}-${string}-${string}-${string}`;
  readonly subtle: SubtleCrypto;
}
declare var crypto: Crypto;

// atob / btoa
declare function atob(data: string): string;
declare function btoa(data: string): string;

// Blob (Node has it as a global since 18, and so do Deno, Bun and Cloudflare Workers). Two members
// are left out: stream() needs ReadableStream, which isn't declared here, and bytes(), because
// @types/node types it differently (Uint8Array<ArrayBufferLike>), so in a test program Node's
// File would stop being a Blob.
interface BlobPropertyBag {
  endings?: 'native' | 'transparent';
  type?: string;
}
type BlobPart = ArrayBufferView<ArrayBuffer> | ArrayBuffer | Blob | string;
interface Blob {
  readonly size: number;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  slice(start?: number, end?: number, contentType?: string): Blob;
  text(): Promise<string>;
}
declare var Blob: {
  prototype: Blob;
  new (blobParts?: BlobPart[], options?: BlobPropertyBag): Blob;
};
