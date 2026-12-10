// The gallery's entry contract (D4): what each ui package's `./gallery` entry exports, and
// what `tools/gallery` renders. Types only, so it adds nothing to any bundle. It lives here, in the
// lowest ui package that has components of its own, so ui, map, widgets and shell can all name it
// without a cycle (tooling/layers.cjs: solid < ui < map < widgets < shell).
//
// A package exports `gallery: GalleryEntry[]` from `src/gallery.tsx`, at its `./gallery` subpath,
// which its main entry never imports (tools/gallery's no-ship test). Each state renders in a document
// of its own (the gallery's standalone page), so a state wraps its own providers, with fresh mocks.
import type { JSX } from '@solidjs/web';

/** The two widths the gallery shows and shoots: 1280 px and 390 px. */
export type GalleryWidth = 'desktop' | 'phone';

/**
 * How a state sits on its page:
 * - `inline`: its natural size, in the flow (a button, a badge);
 * - `block`: the frame's width, its natural height (a card, a form);
 * - `fill`: the frame's width and a fixed height (`height`; a map, a sidebar);
 * - `overlay`: the whole document (a modal, an overlay: portals).
 */
export type GalleryFrame = 'inline' | 'block' | 'fill' | 'overlay';

export interface GalleryState {
  /** Lower-case words joined by dashes, unique in its entry: the URL's last segment and the screenshot's name. */
  id: string;
  /** What it shows, in a few words: the golden case's where there is one. */
  title: string;
  /** The id of the golden case this state shows (the package's `__fixtures__/*-goldens.json`); a test checks it exists. */
  golden?: string;
  /**
   * Runs before the render: sign in on the mock, seed storage, stub the environment (a refusing
   * clipboard, `storage.estimate`). It never changes the component.
   */
  setup?: () => void | Promise<void>;
  /** The state's view, with its own providers around it (fresh mocks each time). */
  render: () => JSX.Element;
  /** DOM events after the mount. It resolves once the state is on screen (a map's: its first idle). */
  play?: (root: HTMLElement) => void | Promise<void>;
  /** The widths it's shown at; default both. */
  widths?: readonly GalleryWidth[];
}

export interface GalleryEntry {
  /** `<package>/<lower-case-dashed>`, unique across the gallery: `ui/button`, `map/map`. */
  id: string;
  /** The component's name, as people look for it. */
  title: string;
  /**
   * The components it shows, by name: main-entry exports, or ones the package's gallery test lists
   * as unexported (the shell's Nav). One at least; each in one entry's covers only, imported by the
   * gallery file. At most three states per component it covers. The coverage test checks all four.
   */
  covers: readonly string[];
  /** One or two plain sentences. */
  notes?: string;
  frame: GalleryFrame;
  /** The frame's height in px, for `fill`; default 480 on a desktop and 560 on a phone. */
  height?: number;
  states: readonly GalleryState[];
}
