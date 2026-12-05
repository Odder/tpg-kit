// The platform the primitives read, as one capability slot (D31, D44). The app installs it once,
// before the first render; the components never read localStorage or a site URL themselves.
//
// - `storage`: where Card and CollapsibleSidebar remember whether they're collapsed. The keys are
//   `tpg_collapse_<storageKey>` and `tpg_sidebar_<storageKey>`, so a site that passes
//   `localStorage` keeps everyone's remembered states. Calls go straight through to it: Card
//   swallows a storage error, and CollapsibleSidebar doesn't (an uncaught error halts Solid 2).
// - `twemojiBaseUrl`: the folder FlagText, FlagName and CountryFlag load flag images from on
//   Windows, which draws no flag emoji (`<base>/<codepoints>.svg`). Cellery passes jsDelivr's
//   Twemoji folder (see the README).
//
// Without a platform, or without one of the two:
// - nothing is remembered. Card and CollapsibleSidebar start from `defaultCollapsed` on every mount,
//   still fold and unfold, and write nothing; `setCardCollapsed` does nothing;
// - the flag components render the flag emoji as text, as they do off Windows.

/** `localStorage`'s two methods: all the primitives use. */
export interface UiStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface UiPlatform {
  /** Where collapse states are remembered (the shell passes `localStorage`). */
  storage?: UiStorage;
  /** The folder of Twemoji's SVGs, for flags on Windows. A trailing slash makes no difference. */
  twemojiBaseUrl?: string;
}

let installed: UiPlatform | null = null;

/** Installs the platform (the shell does, at start-up). `null` removes it. */
export function setUiPlatform(platform: UiPlatform | null): void {
  installed = platform;
}

/** What Card and CollapsibleSidebar call: the installed storage, or none (reads null, writes nowhere). */
export const uiStorage: UiStorage = {
  getItem: (key) => (installed?.storage ? installed.storage.getItem(key) : null),
  setItem: (key, value) => {
    installed?.storage?.setItem(key, value);
  },
};

/** The installed Twemoji folder, without a trailing slash, or null. */
export function twemojiBaseUrl(): string | null {
  const base = installed?.twemojiBaseUrl;
  return base ? base.replace(/\/+$/, '') : null;
}
