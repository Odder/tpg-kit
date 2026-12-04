// The tool contract and the site contract (docs/architecture.md, "The tool contract" and "The
// site contract"; D47). Every field added since the first skeleton is optional, so a manifest or a
// site written against the skeleton still compiles and behaves as it did.

import type { TpgServer } from '@tpg-kit/base';
import type { DecodeWorkerLike } from '@tpg-kit/browser/photos';
import type { StorageRule } from '@tpg-kit/browser/storage';
import type * as GeoWasm from '@tpg-kit/geo-wasm';
import type { WorkerLike as GeocoderWorkerLike } from '@tpg-kit/geocoder';
import type { GeneratedTarget } from '@tpg-kit/targets';
import type { TrackerParseWorker } from '@tpg-kit/tracker';
import type { Component } from 'solid-js';

/**
 * How a tool shows up. Every status is routed; the nav lists only `stable` and `beta` tools that
 * have a `section`.
 */
export type ToolStatus = 'stable' | 'beta' | 'unlisted' | 'parked';

/** A page loaded on demand, so it's a chunk of its own: `() => import('./Page')`. */
export type LazyComponent<P extends Record<string, unknown> = Record<string, never>> = () => Promise<{ default: Component<P> }>;

/** How a route is listed in the nav, under its tool's section. */
export interface RouteNav {
  /** The page's label in the nav ("Proximity", "My CSV"). */
  label: string;
  /** A small tag beside the label. A `beta` tool's pages get "Beta" unless they say otherwise. */
  badge?: string;
  /** A superseded page, listed under the section's "Classic" menu instead of as a tab. */
  classic?: boolean;
}

export interface ToolRoute {
  /** The URL path, e.g. `/analysis/pinpoint`. */
  path: string;
  /** Loads the page lazily, so each tool is its own chunk: `() => import('./Pinpoint')`. */
  component: () => Promise<{ default: Component }>;
  /** The page's own title, when it differs from the tool's. */
  title?: string;
  /**
   * Lists this page in the nav. When none of a tool's routes has one, the tool is listed once, at
   * its first route, under its title (as in the skeleton).
   */
  nav?: RouteNav;
  /** Only for signed-in users: RequireAuth wraps the page, and the nav hides it when signed out. */
  requiresAuth?: boolean;
  /** A full-bleed page: no nav, the status-bar inset at the root, no tracker start-up (the public board, /verify). */
  standalone?: boolean;
  /** The route's name for `link('<tool>:<name>')`. Unique within the tool. */
  name?: string;
}

/** A feature flag a tool (or the shell) declares: one entry per flag. */
export interface FlagDefinition {
  /** Its name, as flagEnabled takes it (`fairDraw`). Declare it in `FlagRegistry` too, for the types. */
  id: string;
  /** The shipped value. */
  default: boolean;
  /** The handover note: what it gates, why it's off, and what turning it on brings back. */
  note: string;
}

/**
 * A Storage tab category a tool contributes (`@tpg-kit/browser/storage`'s rule), with its place in
 * the list: rules are tried in `order`, lowest first, and the first match wins.
 */
export interface ToolStorageRule extends StorageRule {
  order: number;
}

/** A link in the signed-in user's menu (the nav's user chip). */
export interface UserMenuLink {
  label: string;
  /** A route of this site. */
  path: string;
}

/** What a tool adds to the user chip's menu. */
export interface UserMenuSlot {
  /**
   * A line under the user's name, above their servers: the host's cloud-backup status. It's part of
   * the app's first chunk, so keep its module free of the tool's stores.
   */
  status?: Component;
  /** Links in the menu, above "Sign out" (csv's "My CSV"). */
  links?: UserMenuLink[];
}

/** What the host's Round page hands a round action (`ToolSlots.roundAction`). */
export type RoundActionProps = {
  /** The round is drawing its targets: the action waits (the Generate button's state). */
  busy: boolean;
  /** Puts this target set into the round, as a draw would: applied, the map flown to it, its places looked up. */
  onApply: (targets: GeneratedTarget[]) => void;
};

/** What a tool contributes to the shell's own surfaces (D11: through the manifest, never an import). */
export interface ToolSlots {
  /** Shown at the right of the desktop sub-nav while the tool's section is active (the host's context menu). */
  subNav?: LazyComponent;
  /** Added to the user chip's menu. */
  userMenu?: UserMenuSlot;
  /** Opened by the nav's Share button on a page that hasn't taken it over (proximity's ShareModal). */
  shareFallback?: LazyComponent<{ isOpen: boolean; onClose: () => void }>;
  /**
   * An action on the host's Round page, beside Generate, shown on localhost only: what it renders (a
   * button, a dialog) is its own. The private Rig gives it (D56, D65); a site has at most one.
   */
  roundAction?: LazyComponent<RoundActionProps>;
}

export interface ToolManifest {
  /** Stable kebab-case id, used by link(), storage keys and telemetry. */
  id: string;
  title: string;
  /** One plain sentence. */
  description: string;
  /** The nav section (a `NavSection.id` of the site). Omit it to keep the tool out of the nav. */
  section?: string;
  routes: ToolRoute[];
  /** Old path → a route path. The query string and the hash are kept. */
  redirects?: Record<string, string>;
  status: ToolStatus;
  /** Every route is for signed-in users only (RequireAuth wraps each one; the nav hides them when signed out). */
  requiresAuth?: boolean;
  /** A declared flag's id (the shell's or a tool's) that gates the tool. */
  flag?: string;
  /** Every page is listed under the section's "Classic" menu (a route's `nav.classic` says it per page). */
  classic?: boolean;
  /**
   * An SVG path for the mobile nav.
   * @deprecated The nav's icons are per section (`NavSection.icon`, D47); this one isn't read.
   */
  icon?: string;
  /** The tool's contributions to the nav and the user chip. */
  slots?: ToolSlots;
  /** The flags this tool declares. */
  flags?: FlagDefinition[];
  /** The tool's Storage tab categories. */
  storage?: ToolStorageRule[];
  /**
   * Run once at start-up, before the first render, on every page (proximity restores its overlays).
   * A failure is logged, not thrown.
   */
  start?: () => void | Promise<void>;
}

/** What a tool package's `src/tool.ts` default-exports: one manifest, or several. */
export type ToolExport = ToolManifest | ToolManifest[];

export interface NavSection {
  id: string;
  label: string;
  requiresAuth?: boolean;
  /** The section's accent, a tokens colour name (`accent-blue`); the Nav builds classes from it. */
  color?: string;
  /** An SVG path, beside the section's pages in the mobile nav. */
  icon?: string;
  /** Where the section's link lands (a route); default: its first page. */
  defaultPath?: string;
  /** The tooltip of the section's "Classic" menu. */
  classicTitle?: string;
}

/** The community backend: the site's Worker, or the in-memory mock (D40). */
export type SiteBackend =
  | {
      kind: 'worker';
      /** The community Worker (an absolute http(s) URL). */
      url: string;
      /** The Discord OAuth app's client id: a public id (D18), which lives only in the site's config. */
      discordClientId: string;
      /** The official TPG API's passthrough; default the Worker's `/official`. */
      officialBase?: string;
      /** The official sheets' passthrough; default the Worker's `/sheets`. */
      sheetsBase?: string;
      /** The Challonge passthrough; default `/challonge`. */
      challongeBase?: string;
    }
  | { kind: 'mock' };

/**
 * A community Discord server, as the site's servers registry lists it: `@tpg-kit/base`'s
 * `TpgServer`, which `createServerRegistry` takes.
 */
export type SiteServer = TpgServer;

/**
 * The WASM accelerator (`@tpg-kit/geo-wasm`), as the site imports it. It comes from the site
 * because its thread pool spawns ES-module Workers, which only the site's bundler config can allow
 * (D35); the shell installs it.
 */
export type GeoWasmModule = Pick<typeof GeoWasm, 'init' | 'wasmKernels' | 'delusionalKernels' | 'isWasmReady' | 'wasmParseCSVBytes'>;

/** What the shell installs into the lower packages' slots (D31), and what only the site can supply. */
export interface SitePlatform {
  /**
   * Where `@tpg-kit/geodata`'s `data/` folder is served: an absolute URL ending in "/" (for example
   * `new URL(`${import.meta.env.BASE_URL}data/`, location.href).href`). Without it the
   * geocoder and the country boundaries aren't installed, and their loads fail as an unreachable
   * fetch did.
   */
  dataUrl?: string;
  /** Worker factories: the site writes each Worker's entry file (D37). */
  workers?: {
    /** The geocoder's decoding Worker (`createGeocoderHandler` in its entry). Without it, maps decode on the main thread. */
    geocoder?: () => GeocoderWorkerLike;
    /** One tracker KML parser (`createTrackerParseHandler` in its entry). Without it, the import parses on the main thread. */
    trackerParse?: () => TrackerParseWorker;
    /**
     * One photo decoder, for a HEIC or TIFF photo the browser can't show: `createDecodeHandler`
     * (`@tpg-kit/browser/workers`) in its entry, with the site's HEIC decoder (D41, D60). Each photo
     * gets a Worker of its own (`photoDecoder()`, `@tpg-kit/shell/photos`). Without it, such a photo
     * fails as a failed decode does.
     */
    photoDecode?: () => DecodeWorkerLike;
  };
  /** The WASM accelerator. Without it, geo takes its plain-JS paths (and the CSV byte parser isn't installed). */
  wasm?: {
    module: GeoWasmModule;
    /** The `.wasm` as a URL, a Response or bytes; default the package's own. */
    source?: GeoWasm.InitInput;
    /** The thread pool's size; default `navigator.hardwareConcurrency || 4`. */
    threads?: number;
  };
  /** The Google Maps browser key. */
  googleMapsKey?: string;
  /** A folder of Twemoji's SVGs, for flags on Windows (`@tpg-kit/ui`'s FlagText). */
  twemojiBaseUrl?: string;
}

export interface SiteConfig {
  name: string;
  /** One plain sentence. */
  description: string;
  /** Where `/` goes. */
  home: string;
  /** The nav sections, in order. */
  nav: NavSection[];
  /** The tools this site ships, in nav order. */
  tools: ToolManifest[];
  /** The community backend; default the mock. */
  backend?: SiteBackend;
  /** The TPG bot's API. */
  bot?: { url: string };
  /** The community Discord servers (the servers registry's data). A mock site lists the mock's (`MOCK_SERVERS`). */
  servers?: readonly TpgServer[];
  /** A development build: the dev handles (`window.__tpgMap`) are set. The site passes `import.meta.env.DEV`. */
  dev?: boolean;
  /** The logo's URL, beside the site's name in the nav. */
  logo?: string;
  /** A short name, where the full one doesn't fit (the mobile nav's logo). */
  shortName?: string;
  auth?: {
    /** Where the sign-in lands when it has no page to return to (a route); default the site's home. */
    home?: string;
  };
  tracker?: {
    /** The trackers sheet the import reads until the user picks another. */
    defaultSheetUrl?: string;
  };
  /** The platform the shell installs. Without it, the slots that need it stay empty. */
  platform?: SitePlatform;
  /**
   * Where the site is published, as an http(s) origin (a scheme and a host: no path, no "/" at the end).
   * The links the site writes for other people start with it: announcements and index.html's
   * canonical and Open Graph tags (D60). `siteOrigin()` gives it. The CSV pages' share links (My CSV,
   * a community CSV's page) and Fair Draw's `/verify` link (the client's `fairdraw.verifyUrl`) start
   * with the browser's origin instead.
   */
  origin?: string;
  shortLinks?: {
    /** Where the short links (`/s/CODE`) live, as an origin; default the site's `origin` (`shortLinkOrigin()`). */
    origin?: string;
  };
  /**
   * Who to tell about a problem with something people shared on the site (D61), as the words that end
   * the sentence: a community CSV's page reads "See a problem with this CSV? Hit up <contact>." A
   * channel or a team, never one person's handle (D24). Without it, the page doesn't show the line.
   */
  contact?: string;
  // Not in the contract yet (architecture.md's sketch): `theme` (token overrides; D38 keeps it out).
  // It comes with the part that reads it.
}
