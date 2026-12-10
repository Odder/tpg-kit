// The platform the primitives read, as one capability slot (D31, D44). The app installs it once,
// before the first render; the components never read localStorage or a site URL themselves.
//
// - `storage`: where Card and CollapsibleSidebar remember whether they're collapsed. The keys are
//   `tpg_collapse_<storageKey>` and `tpg_sidebar_<storageKey>`, so a site that passes
//   `localStorage` keeps everyone's remembered states.
// - `onStorageError`: told when that storage throws (a browser that refuses site data, or a full
//   one). The read answers null and the write is dropped, so the component carries on from its
//   default and remembers nothing; the site decides how to tell the person (the shell shows a
//   notice). Without it the failure goes to `console.error`: never nowhere.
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

/** One call the storage refused. */
export interface UiStorageFailure {
  /** What was being done. */
  op: 'read' | 'write';
  key: string;
  error: unknown;
}

export interface UiPlatform {
  /** Where collapse states are remembered (the shell passes `localStorage`). */
  storage?: UiStorage;
  /** Called each time `storage` throws. The call that failed has already been answered (null, or nothing written). */
  onStorageError?: (failure: UiStorageFailure) => void;
  /** The folder of Twemoji's SVGs, for flags on Windows. A trailing slash makes no difference. */
  twemojiBaseUrl?: string;
}

let installed: UiPlatform | null = null;

/** Installs the platform (the shell does, at start-up). `null` removes it. */
export function setUiPlatform(platform: UiPlatform | null): void {
  installed = platform;
}

function report(failure: UiStorageFailure): void {
  if (installed?.onStorageError) installed.onStorageError(failure);
  else console.error(`@tpg-kit/ui: the storage refused to ${failure.op} "${failure.key}"`, failure.error);
}

/**
 * What Card and CollapsibleSidebar call: the installed storage, or none (reads null, writes
 * nowhere). It never throws: a storage that does is reported (`onStorageError`), the read answers
 * null and the write is dropped.
 */
export const uiStorage: UiStorage = {
  getItem: (key) => {
    try {
      return installed?.storage ? installed.storage.getItem(key) : null;
    } catch (error) {
      report({ op: 'read', key, error });
      return null;
    }
  },
  setItem: (key, value) => {
    try {
      installed?.storage?.setItem(key, value);
    } catch (error) {
      report({ op: 'write', key, error });
    }
  },
};

/** The installed Twemoji folder, without a trailing slash, or null. */
export function twemojiBaseUrl(): string | null {
  const base = installed?.twemojiBaseUrl;
  return base ? base.replace(/\/+$/, '') : null;
}
