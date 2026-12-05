// These pin what usePageTitle does. `document` is a stub: the hook only ever writes
// document.title.
import { createRoot, createSignal, flush } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePageTitle } from './usePageTitle';

const SITE = 'Example Site';
let doc: { title: string };

beforeEach(() => {
  doc = { title: 'before' };
  vi.stubGlobal('document', doc);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Mounts a "page" that calls usePageTitle and lets it settle; returns its dispose. */
const mount = (title: string | (() => string), siteName = SITE) => {
  const dispose = createRoot((dispose) => {
    usePageTitle(title, siteName);
    return dispose;
  });
  flush();
  return dispose;
};

describe('usePageTitle', () => {
  it('titles the tab "<page> · <site name>" while mounted, and the bare site name after', () => {
    const dispose = mount('Proximity');
    expect(doc.title).toBe('Proximity · Example Site');
    dispose();
    expect(doc.title).toBe('Example Site');
  });

  it('takes the site name from its caller', () => {
    const dispose = mount('Pinpoint', 'Another Site');
    expect(doc.title).toBe('Pinpoint · Another Site');
    dispose();
    expect(doc.title).toBe('Another Site');
  });

  it('an empty title gives the bare site name', () => {
    const dispose = mount('');
    expect(doc.title).toBe('Example Site');
    dispose();
  });

  it('follows an accessor until the page is gone', () => {
    const [name, setName] = createSignal('Loading');
    const dispose = mount(() => name());
    expect(doc.title).toBe('Loading · Example Site');
    setName('Season 3');
    expect(doc.title).toBe('Loading · Example Site'); // at the next flush, like any effect
    flush();
    expect(doc.title).toBe('Season 3 · Example Site');
    setName('');
    flush();
    expect(doc.title).toBe('Example Site');
    setName('Season 4');
    flush();
    dispose();
    expect(doc.title).toBe('Example Site');
    setName('Season 5'); // unmounted: the title stays put
    flush();
    expect(doc.title).toBe('Example Site');
  });
});
