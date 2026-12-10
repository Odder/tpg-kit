// The Nav's Settings buttons open the Settings modal (frame/settings-modal.ts). In ShellApp (a fresh
// module graph per test, as the
// frame's tests render it), the desktop button and the phone drawer's entry each open it, and its own
// close button closes it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setViewport } from '../../../../tooling/vitest/jsdom.test-utils';
import { page, quietWarnings, renderShell, shown, siteWith } from '../shell-app.test-utils';

let shell: Awaited<ReturnType<typeof renderShell>> | null = null;
let diagnostics: () => string[] = () => [];
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  diagnostics = quietWarnings();
  Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });
  window.history.replaceState({}, '', '/');
});
afterEach(() => {
  shell?.dispose();
  shell = null;
  // No Solid diagnostic went by under the silenced console.warn.
  expect(diagnostics()).toEqual([]);
  setViewport('desktop');
  document.body.removeAttribute('style');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const modalOpen = () => document.body.textContent?.includes('Settings are saved automatically') ?? false;
const closeButton = () => document.querySelector('h2 + button') as HTMLElement | null;

describe('the Nav opens the Settings modal', () => {
  it('frame/settings-modal.ts is the Settings modal', async () => {
    const { SettingsModal } = await import('../frame/settings-modal');
    expect(SettingsModal).toBe((await import('./SettingsModal')).SettingsModal);
  });

  it('from the desktop Settings button, and the modal closes itself', async () => {
    shell = await renderShell(siteWith({ home: page('home') }), '/home', shown('home'));
    expect(modalOpen()).toBe(false);
    (document.querySelector('nav button[title="Settings"]') as HTMLElement).click();
    await vi.waitFor(() => expect(modalOpen()).toBe(true));
    expect(document.querySelector('h2')?.textContent).toBe('Settings');
    expect(document.body.style.overflow).toBe('hidden');
    closeButton()?.click();
    await vi.waitFor(() => expect(modalOpen()).toBe(false));
    expect(document.body.style.overflow).toBe('');
  });

  it("from the phone drawer's Settings entry", async () => {
    setViewport('phone');
    shell = await renderShell(siteWith({ home: page('home') }), '/home', shown('home'));
    (document.querySelector('nav button[title="Menu"]') as HTMLElement).click();
    const entry = await vi.waitFor(() => {
      const b = [...document.querySelectorAll('button')].find((e) => e.textContent?.trim() === 'Settings' && !e.hasAttribute('title'));
      if (!b) throw new Error('no drawer entry yet');
      return b as HTMLElement;
    });
    entry.click();
    await vi.waitFor(() => expect(modalOpen()).toBe(true));
    closeButton()?.click();
    await vi.waitFor(() => expect(modalOpen()).toBe(false));
  });
});
