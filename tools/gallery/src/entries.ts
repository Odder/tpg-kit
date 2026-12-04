// The four packages' gallery entries (each package's `./gallery`), loaded on demand: a page loads only
// the packages it shows, and the solo page only its own. Also the gallery's paths, the frame sizes
// and the list the browser run reads (window.__gallery).
import type { GalleryEntry, GalleryFrame, GalleryState, GalleryWidth } from '@tpg-kit/ui';

export const PACKAGES = ['ui', 'map', 'widgets', 'shell'] as const;
export type GalleryPackage = (typeof PACKAGES)[number];

/** Each package's name and what it holds, for the index. */
export const PACKAGE_INFO: Record<GalleryPackage, { name: string; about: string }> = {
  ui: { name: '@tpg-kit/ui', about: 'The primitives: props in, events out.' },
  map: { name: '@tpg-kit/map', about: 'The map, its layers and its menus, over MapLibre.' },
  widgets: { name: '@tpg-kit/widgets', about: 'The TPG components, reading the site through its services.' },
  shell: { name: '@tpg-kit/shell', about: 'The frame: the nav, the sign-in and the settings.' },
};

const LOADERS: Record<GalleryPackage, () => Promise<{ gallery: readonly GalleryEntry[] }>> = {
  ui: () => import('@tpg-kit/ui/gallery'),
  map: () => import('@tpg-kit/map/gallery'),
  widgets: () => import('@tpg-kit/widgets/gallery'),
  shell: () => import('@tpg-kit/shell/gallery'),
};

export const isPackage = (name: string | undefined): name is GalleryPackage => (PACKAGES as readonly string[]).includes(name ?? '');

/** One package's entries. */
export async function loadPackage(pkg: GalleryPackage): Promise<readonly GalleryEntry[]> {
  return (await LOADERS[pkg]()).gallery;
}

export interface PackageEntries {
  pkg: GalleryPackage;
  entries: readonly GalleryEntry[];
}

/** Every package's entries, in the packages' order. */
export async function loadAll(): Promise<PackageEntries[]> {
  return Promise.all(PACKAGES.map(async (pkg) => ({ pkg, entries: await loadPackage(pkg) })));
}

/** The viewport width of each gallery width, in CSS px: the site's desktop and the goldens' phone. */
export const WIDTH_PX: Record<GalleryWidth, number> = { desktop: 1280, phone: 390 };
/** The viewport height the browser run uses at each width. */
export const VIEWPORT_HEIGHT_PX: Record<GalleryWidth, number> = { desktop: 800, phone: 844 };
/** At or under this width a page lays out for a phone (the ui packages' and map.css's breakpoint). */
export const PHONE_MAX_PX = 767;

/** A `fill` frame's height at a width: the entry's own, else 480 on a desktop and 560 on a phone. */
export function fillHeight(entry: Pick<GalleryEntry, 'height'>, width: GalleryWidth): number {
  return entry.height ?? (width === 'phone' ? 560 : 480);
}

/** The widths a state is shown at. */
export const widthsOf = (state: Pick<GalleryState, 'widths'>): readonly GalleryWidth[] => state.widths ?? ['desktop', 'phone'];

export const indexPath = () => '/gallery';
/** An entry's page: its id is `<package>/<name>`, which is also its path under /gallery. */
export const entryPath = (entryId: string) => `/gallery/${entryId}`;
export const statePath = (entryId: string, stateId: string) => `/gallery/${entryId}/${stateId}`;

declare global {
  interface Window {
    /** Set by the index page once the entries are in: what the browser run (scripts/shoot.mjs) shoots. */
    __gallery?: ShotItem[];
  }
}

/** One state as the browser run sees it. */
export interface ShotItem {
  entry: string;
  state: string;
  title: string;
  frame: GalleryFrame;
  widths: readonly GalleryWidth[];
  path: string;
}

/** Every state of every package, for the browser run (window.__gallery on the index page). */
export function shotList(groups: readonly PackageEntries[]): ShotItem[] {
  return groups.flatMap((g) =>
    g.entries.flatMap((e) =>
      e.states.map((s) => ({ entry: e.id, state: s.id, title: s.title, frame: e.frame, widths: widthsOf(s), path: statePath(e.id, s.id) })),
    ),
  );
}

/** Marks the document as ready for the browser run, or as failed with a message. */
export function markReady(): void {
  document.documentElement.removeAttribute('data-gallery-error');
  document.documentElement.setAttribute('data-gallery-ready', '');
}

export function markError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  document.documentElement.removeAttribute('data-gallery-ready');
  document.documentElement.setAttribute('data-gallery-error', message);
  return message;
}
