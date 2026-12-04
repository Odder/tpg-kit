// vite-plugin-pwa as the service worker's tests see it: VitePWA writes down the options it was given
// (on globalThis, so a module reset keeps them). sw.equivalence.test.ts mocks the package with this
// file for vite/pwa.ts.

const holder = globalThis as { __vitePwaOptions?: unknown[] };

/** Every VitePWA call's options since the last reset. */
export function vitePwaCalls(): unknown[] {
  holder.__vitePwaOptions ??= [];
  return holder.__vitePwaOptions;
}

export function resetVitePwa(): void {
  holder.__vitePwaOptions = [];
}

export function VitePWA(options: unknown): { name: string }[] {
  vitePwaCalls().push(options);
  return [{ name: 'vite-plugin-pwa (stand-in)' }];
}
