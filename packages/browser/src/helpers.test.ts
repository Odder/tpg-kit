// Characterisation of the small helpers: the downloads, the
// clipboard and clearURLParams, over minimal stand-ins for the DOM they drive.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearURLParams, copyToClipboard, downloadBlob, downloadFile, downloadTSV } from './index';

type G = { document?: unknown; window?: unknown; history?: unknown };
const g = globalThis as G;

function installDocument() {
  const calls: string[] = [];
  const blobs: Blob[] = [];
  const anchor = {
    set href(v: string) {
      calls.push(`href ${v}`);
    },
    set download(v: string) {
      calls.push(`download ${v}`);
    },
    click: () => calls.push('click'),
  };
  g.document = {
    createElement: (tag: string) => {
      calls.push(`create ${tag}`);
      return anchor;
    },
    body: {
      appendChild: () => calls.push('append'),
      removeChild: () => calls.push('remove'),
    },
  };
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
    blobs.push(b as Blob);
    calls.push('createObjectURL');
    return 'blob:x';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => void calls.push(`revoke ${u}`));
  return { calls, blobs };
}

afterEach(() => {
  delete g.document;
  delete g.window;
  delete g.history;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('downloads', () => {
  const STEPS = ['createObjectURL', 'create a', 'href blob:x', 'download f.txt', 'append', 'click', 'remove', 'revoke blob:x'];

  it('downloadBlob clicks a temporary link and revokes the URL straight away', () => {
    const { calls, blobs } = installDocument();
    const blob = new Blob(['x']);
    downloadBlob(blob, 'f.txt');
    expect(calls).toEqual(STEPS);
    expect(blobs).toEqual([blob]);
  });

  it('downloadFile wraps the text in a Blob of the given type', async () => {
    const { calls, blobs } = installDocument();
    downloadFile('a,b', 'f.txt', 'text/csv');
    expect(calls).toEqual(STEPS);
    expect([blobs[0].type, await blobs[0].text()]).toEqual(['text/csv', 'a,b']);
  });

  it('downloadTSV does the same as tab-separated values', async () => {
    const { calls, blobs } = installDocument();
    downloadTSV('a\tb', 'f.txt');
    expect(calls).toEqual(STEPS);
    expect([blobs[0].type, await blobs[0].text()]).toEqual(['text/tab-separated-values', 'a\tb']);
  });
});

describe('copyToClipboard', () => {
  it('writes the text and says so', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyToClipboard('hello')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('answers false and warns when the browser refuses', async () => {
    const err = new Error('denied');
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: async () => {
          throw err;
        },
      },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await copyToClipboard('hello')).toBe(false);
    expect(warn).toHaveBeenCalledWith('Clipboard copy failed:', err);
  });
});

describe('clearURLParams', () => {
  it('replaces the address with the same one without its query, keeping the hash', () => {
    const replaceState = vi.fn();
    g.window = { location: { href: 'https://example.invalid/analysis/proximity?s=abc&x=1#view' } };
    g.history = { replaceState };
    clearURLParams();
    expect(replaceState.mock.calls).toEqual([[null, '', 'https://example.invalid/analysis/proximity#view']]);
  });
});
