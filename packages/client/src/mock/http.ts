// What the fakes read and answer: a request as a fake sees it (the method, the URL, the headers and
// the body as text), and the two answer kinds the Worker builds (plain text, JSON).

/** A request as the fakes see it. */
export interface MockRequest {
  method: string;
  url: URL;
  headers: Headers;
  /** The body as text, or null when there's none. */
  body: string | null;
}

/** A plain answer: `new Response(body, { status, headers })`, as the Worker writes most of its own. */
export function text(status: number, body: string | null, headers?: Record<string, string>): Response {
  return new Response(body, { status, headers });
}

/** A JSON answer with `Content-Type: application/json` first, then the other headers. */
export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/** The body parsed as JSON. Throws when it isn't JSON, as `request.json()` does in a Worker. */
export function readJson(request: MockRequest): unknown {
  return JSON.parse(request.body ?? '');
}

/** The UTF-8 byte length of a string (`new TextEncoder().encode(s).length`). */
export function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** SHA-256 of a string as lowercase hex (the Worker's backup/validate.ts). */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
