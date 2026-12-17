/**
 * DataSourcePicker — the "omnibox" dataset loader.
 *
 * One search field across every data source: tracker players, community
 * CSVs, files from the CSV page, plus file upload (pinned at the dropdown's
 * foot and as the persistent button inside the field). A loaded selection
 * collapses the control into a chip (source icon + name + point count) that
 * doubles as the status display — there is no separate status tag.
 *
 * The dropdown shows a "Recent" group (global across all picker instances)
 * when the query is empty. Uploads are excluded from recents because their
 * content is persisted per-picker and can't reliably reload elsewhere.
 */
import { type JSX, Portal } from '@solidjs/web';
import { createEffect, createMemo, createSignal, flush, For, onSettled, Show } from 'solid-js';
import { InternalLink } from '../InternalLink';
import { useIsMobile } from '@tpg-kit/solid';
import { MobileSearchOverlay } from '@tpg-kit/ui';
import type { Point } from '@tpg-kit/geo';
import { searchDatasetSources, type User } from '@tpg-kit/import';
import { listKey, PICKER_KEYS } from '@tpg-kit/base';
import { LocalFolderError } from '@tpg-kit/browser/players';
import { TrackerPausedNotice } from '../community/TrackerPausedNotice';
import { parseCSV } from '@tpg-kit/import';
import { parseCSVFromFile } from '@tpg-kit/browser/datasets';
import { preloadBoundaries } from '@tpg-kit/import';
import { deduplicateByProximity } from '@tpg-kit/geo';
import type { CommunityCsvListEntry } from '@tpg-kit/client';
import type { EditorFile, DatasetRecentEntry } from '@tpg-kit/browser/datasets';
import { useServices } from '../services';

/** External source discriminator — unchanged contract with all parents. */
type StoredMode = 'user' | 'csv' | 'community';
type CsvSourceType = 'upload' | 'editor';

/** Internal display kind for icons/colors — finer-grained than StoredMode. */
type SourceKind = 'player' | 'community' | 'file' | 'upload';

const SELECTION_STORAGE_PREFIX = 'tpg_selection_';

// Persisted per-picker selection — format unchanged for back-compat.
interface StoredSelection {
  mode: StoredMode;
  discordId?: string;
  userName?: string;
  filename?: string;
  editorFileId?: string;
  csvSourceType?: CsvSourceType;
  /** For mode='community': the uploader's Discord ID (= R2 key). */
  communityId?: string;
  /** For mode='community': cached display name from the meta file. */
  communityName?: string;
}

type RecentEntry = DatasetRecentEntry;

const KIND_DOT: Record<SourceKind, string> = {
  player: 'bg-accent-blue/15 text-accent-blue',
  community: 'bg-accent-green/15 text-accent-green',
  file: 'bg-accent-purple/15 text-accent-purple',
  upload: 'bg-accent-orange/15 text-accent-orange',
};

function SourceIcon(props: { kind: SourceKind; class?: string }) {
  const cls = () => props.class ?? 'w-3.5 h-3.5';
  return (
    <svg class={cls()} fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round">
      <Show when={props.kind === 'player'}>
        <circle cx="12" cy="8" r="4" />
        <path d="M5 21a7 7 0 0 1 14 0" />
      </Show>
      <Show when={props.kind === 'community'}>
        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      </Show>
      <Show when={props.kind === 'file'}>
        <path d="M14 3v5h5M6 3h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
      </Show>
      <Show when={props.kind === 'upload'}>
        <path d="M12 17V5m0 0-5 5m5-5 5 5M4 21h16" />
      </Show>
    </svg>
  );
}

function SourceDot(props: { kind: SourceKind }) {
  return (
    <span class={`w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 ${KIND_DOT[props.kind]}`}>
      <SourceIcon kind={props.kind} />
    </span>
  );
}

function GroupHead(props: { children: JSX.Element }) {
  return <div class="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">{props.children}</div>;
}

/** What the picker currently holds — drives the collapsed chip. */
interface LoadedInfo {
  kind: SourceKind;
  name: string;
  pointCount: number;
  linkedToEditor?: boolean;
}

/** A selectable dropdown row. */
interface DropdownItem {
  kind: SourceKind;
  name: string;
  /** Secondary label (e.g. the canonical name when `name` is a matched alias). */
  sub?: string;
  count?: number;
  select: () => void;
}

interface Section {
  title: string;
  start: number;
  items: DropdownItem[];
}

interface DataSourcePickerProps {
  label?: string;
  storageKey?: string;
  onDataLoaded: (
    points: Point[],
    source: StoredMode,
    name: string,
    /** discordId for `user`, communityId for `community`, undefined for `csv`. */
    discordId?: string,
  ) => void;
  /**
   * An externally-requested user to load + display (e.g. an imported deep link).
   * When this becomes non-null the picker selects that user — so the control
   * reflects the selection, not just the map. Cleared via `onUserRequestConsumed`.
   */
  userRequest?: { id: string; name: string } | null;
  onUserRequestConsumed?: () => void;
  /**
   * Hand over every point as loaded instead of merging the ones within 10 m
   * of each other — for pages where a few metres is a different answer (the
   * hashed TPG: neighbouring photos hash thousands of kilometres apart).
   */
  keepNearby?: boolean;
}

export function DataSourcePicker(props: DataSourcePickerProps) {
  const {
    settings: { playerSource },
    auth: { accessToken },
    api: { community: communityBackend },
    aliases: { ensureAliasMap, allNamesFor },
    sources: {
      fetchPlayers,
      fetchPlayerData,
      trackerReady,
      saveToStorage,
      loadFromStorage,
      loadEditorFiles,
      loadEditorFilePoints,
      resolveEditorFileId,
      loadDatasetRecents: loadRecents,
      pushDatasetRecent: pushRecent,
      EDITOR_FILES_KEY,
      migrateLegacyFiles,
    },
    storage,
    link,
  } = useServices();
  // On phones the anchored dropdown becomes a full-screen search overlay —
  // a fixed dropdown inside the bottom sheet loses the fight against the
  // on-screen keyboard (layout-viewport positioning, no room below the input).
  const isMobile = useIsMobile();

  const [query, setQuery] = createSignal('');
  const [open, setOpen] = createSignal(false);
  const [loaded, setLoaded] = createSignal<LoadedInfo | null>(null);
  // True while the user re-opened the search from the chip; the previous
  // selection stays live in the parent until a new pick lands.
  const [editing, setEditing] = createSignal(false);
  const [status, setStatus] = createSignal<'idle' | 'loading' | 'error'>('idle');
  const [errorReason, setErrorReason] = createSignal<'community-unavailable' | 'generic' | null>(null);
  const [highlightIndex, setHighlightIndex] = createSignal(-1);
  const [dropdownPosition, setDropdownPosition] = createSignal({ top: 0, left: 0, width: 0 });

  // Source lists
  const [users, setUsers] = createSignal<User[]>([]);
  const [usersLoading, setUsersLoading] = createSignal(false);
  const [usersError, setUsersError] = createSignal<string | null>(null);
  const [communityEntries, setCommunityEntries] = createSignal<CommunityCsvListEntry[]>([]);
  const [editorFiles, setEditorFiles] = createSignal<EditorFile[]>(loadEditorFiles());
  const [recents, setRecents] = createSignal<RecentEntry[]>(loadRecents());

  // Editor live-sync bookkeeping
  const [selectedEditorFileId, setSelectedEditorFileId] = createSignal<string | null>(null);
  let lastEditorFileModTime = 0;

  let inputRef: HTMLInputElement | undefined;
  let overlayInputRef: HTMLInputElement | undefined;
  let dropdownRef: HTMLDivElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;

  // ---------------------------------------------------------------- sources

  // Re-fetch the community list whenever auth state changes — anonymous
  // and authenticated users see different sets (own private + list-allowed).
  createEffect(accessToken, (token) => {
    void (async () => {
      try {
        const list = await communityBackend.listCsvs(token);
        setCommunityEntries(list);
      } catch (e) {
        console.warn('[DataSourcePicker] failed to load community list:', e);
      }
    })();
  });

  // Whether the players are being asked for, outside Solid: two opens in one task (a focus and its
  // click) both get here before `usersLoading` shows the first one's write.
  let usersRequested = false;
  async function loadUsers() {
    if (users().length > 0 || usersRequested) return;
    usersRequested = true;
    setUsersLoading(true);
    setUsersError(null);
    // Warm the Discord alias map (offline-first) so aliases of one person
    // collapse to a single searchable identity. Non-blocking.
    void ensureAliasMap();
    try {
      setUsers(await fetchPlayers());
    } catch (error) {
      console.error('Failed to load players:', error);
      if (error instanceof LocalFolderError) {
        setUsersError(
          error.code === 'no-permission'
            ? 'Reconnect your local CSV folder in Settings.'
            : error.code === 'no-folder'
              ? 'Choose a local CSV folder in Settings.'
              : 'Local CSV folders need a Chromium browser (Chrome/Edge).',
        );
      } else {
        setUsersError('Failed to load players.');
      }
    } finally {
      usersRequested = false;
      setUsersLoading(false);
    }
  }

  // The tracker source has no players until a dataset is imported — surface a
  // nudge instead of a bare "no matches" so people know where the data is.
  const needsTrackerImport = () => playerSource() === 'tracker' && !trackerReady();

  // ---------------------------------------------------- selection + persist

  function loadSelection(key: string): StoredSelection | null {
    try {
      const raw = storage.getItem(SELECTION_STORAGE_PREFIX + key);
      if (!raw) return null;
      return JSON.parse(raw) as StoredSelection;
    } catch {
      return null;
    }
  }

  function saveSelection(selection: StoredSelection) {
    if (!props.storageKey) return;
    try {
      storage.setItem(SELECTION_STORAGE_PREFIX + props.storageKey, JSON.stringify(selection));
    } catch (e) {
      console.warn('Failed to save selection:', e);
    }
  }

  /** Deduplicate, notify the parent, and return the deduplicated points. */
  function notifyDataLoaded(points: Point[], source: StoredMode, name: string, discordId?: string): Point[] {
    const deduplicated = props.keepNearby ? points : deduplicateByProximity(points);
    props.onDataLoaded(deduplicated, source, name, discordId);
    return deduplicated;
  }

  function beginLoad() {
    setOpen(false);
    setEditing(false);
    setHighlightIndex(-1);
    setStatus('loading');
    setErrorReason(null);
  }

  function failLoad(reason: 'community-unavailable' | 'generic') {
    setErrorReason(reason);
    setStatus('error');
  }

  function clearEditorLink() {
    setSelectedEditorFileId(null);
    lastEditorFileModTime = 0;
  }

  // ------------------------------------------------------------ load flows

  // A requested user (`userRequest`) beats the restored selection, whenever it arrives: once a request
  // is taken the restore doesn't start, and one still on its way drops its answer, a failure too
  // (a restored file's goes with the link the request's load clears, in selectEditorFile).
  // Kept outside Solid: it is read in the tick it is written, and nothing renders from it.
  let requestTaken = false;
  /** For a load the restore began (`restore`): whether a request took the picker over meanwhile. */
  const overtaken = (opts: { restore?: boolean }) => !!opts.restore && requestTaken;

  async function loadPlayer(discordId: string, fallbackName?: string, opts: { recent?: boolean; restore?: boolean } = {}) {
    beginLoad();
    clearEditorLink();
    try {
      const data = await fetchPlayerData(discordId);
      if (overtaken(opts)) return;
      const name = data.name || data.username || fallbackName || discordId;
      saveSelection({ mode: 'user', discordId, userName: name });
      const points = notifyDataLoaded(data.points, 'user', name, discordId);
      setLoaded({ kind: 'player', name, pointCount: points.length });
      setStatus('idle');
      if (opts.recent) setRecents(pushRecent({ kind: 'player', id: discordId, name }));
    } catch (error) {
      console.error('Failed to load player points:', error);
      if (!overtaken(opts)) failLoad('generic');
    }
  }

  async function loadCommunityCsv(communityId: string, cachedName?: string, opts: { recent?: boolean; restore?: boolean } = {}) {
    beginLoad();
    clearEditorLink();
    try {
      const token = accessToken();
      const [meta, csv] = await Promise.all([communityBackend.getMeta(communityId, token), communityBackend.getCsv(communityId, token)]);
      if (overtaken(opts)) return;
      if (!meta || !csv) {
        // CSV was deleted by the uploader OR went private/restricted since
        // the user last linked it. Either way: can no longer load it.
        failLoad('community-unavailable');
        return;
      }
      const name = meta.display_name || cachedName || 'Community CSV';
      saveSelection({ mode: 'community', communityId, communityName: name });
      const points = notifyDataLoaded(parseCSV(csv), 'community', name, communityId);
      setLoaded({ kind: 'community', name, pointCount: points.length });
      setStatus('idle');
      if (opts.recent) setRecents(pushRecent({ kind: 'community', id: communityId, name }));
    } catch (e) {
      console.error('Failed to load community CSV:', e);
      if (!overtaken(opts)) failLoad('generic');
    }
  }

  /** Load a dataset from the CSV editor. `storedId` keeps a restored selection's saved id as-is. */
  async function selectEditorFile(file: EditorFile, opts: { recent?: boolean; storedId?: string; quiet?: boolean } = {}) {
    // a background refresh (the dataset was edited) swaps the points without a loading state
    if (!opts.quiet) beginLoad();
    setSelectedEditorFileId(file.id);
    lastEditorFileModTime = file.modifiedAt;
    const raw = await loadEditorFilePoints(file.id);
    if (selectedEditorFileId() !== file.id) return; // another pick landed meanwhile (a request over a restore too)
    if (!raw) return failLoad('generic');
    saveSelection({ mode: 'csv', csvSourceType: 'editor', editorFileId: opts.storedId ?? file.id, filename: file.name });
    const points = notifyDataLoaded(raw, 'csv', file.name);
    setLoaded({ kind: 'file', name: file.name, pointCount: points.length, linkedToEditor: true });
    setStatus('idle');
    if (opts.recent) setRecents(pushRecent({ kind: 'file', id: file.id, name: file.name }));
  }

  async function handleFileUpload(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!file) return;

    beginLoad();
    clearEditorLink();

    const { points, isLargeFile } = await parseCSVFromFile(file);

    if (isLargeFile) {
      // Large file: skip storage (exceeds localStorage 5MB limit)
      // and skip deduplicateByProximity (already deduped inline via Set)
      if (props.storageKey) {
        saveSelection({ mode: 'csv', csvSourceType: 'upload', filename: file.name });
      }
      props.onDataLoaded(points, 'csv', file.name);
      setLoaded({ kind: 'upload', name: file.name, pointCount: points.length });
      setStatus('idle');
    } else {
      // Small file: existing flow with storage + external dedup
      const text = await file.text();
      if (props.storageKey) {
        saveToStorage(props.storageKey, text, file.name);
        saveSelection({ mode: 'csv', csvSourceType: 'upload', filename: file.name });
      }
      const deduped = notifyDataLoaded(points, 'csv', file.name);
      setLoaded({ kind: 'upload', name: file.name, pointCount: deduped.length });
      setStatus('idle');
    }
  }

  function clearSelection() {
    setLoaded(null);
    setEditing(false);
    setQuery('');
    setStatus('idle');
    setErrorReason(null);
    clearEditorLink();
    if (props.storageKey) {
      try {
        storage.removeItem(SELECTION_STORAGE_PREFIX + props.storageKey);
      } catch {}
    }
    props.onDataLoaded([], 'csv', '');
  }

  // ------------------------------------------------------------ restore

  onSettled(() => {
    // Preload location boundaries in background
    preloadBoundaries();

    if (!props.storageKey) return;
    // A request that was there at mount is taken already (effects run before this): it stands.
    if (requestTaken) return;

    const stored = loadSelection(props.storageKey);
    if (!stored) return;

    if (stored.mode === 'user' && stored.discordId) {
      void loadPlayer(stored.discordId, stored.userName, { restore: true });
    } else if (stored.mode === 'community' && stored.communityId) {
      void loadCommunityCsv(stored.communityId, stored.communityName, { restore: true });
    } else if (stored.mode === 'csv') {
      if (stored.csvSourceType === 'editor' && stored.editorFileId) {
        // Selections saved before the editor moved to datasets carry old file ids.
        const storedId = stored.editorFileId;
        void migrateLegacyFiles().then(() => {
          if (requestTaken) return;
          const id = resolveEditorFileId(storedId);
          const file = loadEditorFiles().find((f) => f.id === id);
          if (file) void selectEditorFile(file, { storedId });
        });
      } else if (stored.filename) {
        const storedCsv = loadFromStorage(props.storageKey!);
        if (storedCsv) {
          const points = notifyDataLoaded(parseCSV(storedCsv.content), 'csv', stored.filename);
          setLoaded({ kind: 'upload', name: stored.filename, pointCount: points.length });
        }
      }
    }
  });

  // Load an externally-requested user (e.g. an imported deep link) and reflect
  // it in the control. It overrides the restored selection whichever comes first: at mount this
  // effect runs before the restore above, which then stands down, and a request that arrives while
  // the restore is still loading has it drop its answer (`requestTaken`).
  //
  // A request is one object, and the page makes a new one for each. The memo keeps the last one while
  // the page takes it away again (what onUserRequestConsumed asks of it), so the effect runs once a
  // request, and not a second time for the clearing it asked for itself.
  const userRequest = createMemo<{ id: string; name: string } | null>((last) => props.userRequest ?? last ?? null);
  createEffect(userRequest, (req) => {
    if (!req) return;
    requestTaken = true;
    void loadPlayer(req.id, req.name, { recent: true });
    props.onUserRequestConsumed?.();
  });

  // ------------------------------------------------ editor files live-sync

  let lastEditorFilesSignature = '';

  function getEditorFilesSignature(files: EditorFile[]): string {
    // Only include id and modifiedAt - enough to detect real changes without deep comparison
    return files.map((f) => `${f.id}:${f.modifiedAt}:${f.pointCount}`).join('|');
  }

  onSettled(() => {
    function refreshEditorFiles(): EditorFile[] {
      const files = loadEditorFiles();
      const signature = getEditorFilesSignature(files);
      if (signature !== lastEditorFilesSignature) {
        lastEditorFilesSignature = signature;
        setEditorFiles(files);
      }
      return files;
    }

    function handleStorageChange(e: StorageEvent) {
      if (e.key === EDITOR_FILES_KEY) refreshEditorFiles();
    }

    window.addEventListener('storage', handleStorageChange);

    // Also poll for changes from same-tab updates (storage event doesn't fire
    // for the same tab). When the linked file changes, re-load it silently.
    const interval = setInterval(() => {
      const files = refreshEditorFiles();
      const selectedId = selectedEditorFileId();
      if (selectedId) {
        const file = files.find((f) => f.id === selectedId);
        // NOTE: compare modifiedAt, not point count — the loaded count is
        // deduplicated and wouldn't match the raw file.
        if (file && file.modifiedAt !== lastEditorFileModTime) {
          lastEditorFileModTime = file.modifiedAt;
          const stored = props.storageKey ? loadSelection(props.storageKey) : null;
          void selectEditorFile(file, { storedId: stored?.editorFileId, quiet: true });
        }
      }
    }, 2000);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      clearInterval(interval);
    };
  });

  // ------------------------------------------------------------ dropdown

  function updateDropdownPosition() {
    if (inputRef) {
      const rect = inputRef.getBoundingClientRect();
      setDropdownPosition({ top: rect.bottom + 4, left: rect.left, width: rect.width });
    }
  }

  function openDropdown() {
    setRecents(loadRecents());
    setOpen(true);
    void loadUsers();
  }

  function closeDropdown() {
    setOpen(false);
    setEditing(false);
    setHighlightIndex(-1);
  }

  function handleClickOutside(e: MouseEvent) {
    const target = e.target as Node;
    if (inputRef && !inputRef.contains(target) && dropdownRef && !dropdownRef.contains(target)) {
      closeDropdown();
    }
  }

  // While the anchored dropdown is open: placed under the field, and kept there.
  createEffect(
    () => open() && !isMobile(),
    (anchored) => {
      if (!anchored) return;
      updateDropdownPosition();
      document.addEventListener('click', handleClickOutside);
      window.addEventListener('scroll', updateDropdownPosition, true);
      window.addEventListener('resize', updateDropdownPosition);
      return () => {
        document.removeEventListener('click', handleClickOutside);
        window.removeEventListener('scroll', updateDropdownPosition, true);
        window.removeEventListener('resize', updateDropdownPosition);
      };
    },
  );

  // --------------------------------------------------------- result model

  const sections = createMemo<{ secs: Section[]; total: number }>(() => {
    const q = query().trim();
    const secs: Section[] = [];

    // `matched` is the alias that best fit the query — we show it as the label
    // (search an alias → that alias) with the canonical name as a quiet sub-label,
    // so all of a person's aliases search as one identity.
    const playerItem = (user: User, matched?: string): DropdownItem => {
      const canonical = user.name || user.username;
      const label = matched || canonical;
      return {
        kind: 'player',
        name: label,
        sub: label.toLowerCase() !== canonical.toLowerCase() ? canonical : undefined,
        count: user.pointCount || undefined,
        select: () => void loadPlayer(user.discord_id, canonical, { recent: true }),
      };
    };
    const communityItem = (entry: CommunityCsvListEntry, matched?: string): DropdownItem => {
      const canonical = entry.display_name;
      const label = matched || canonical;
      return {
        kind: 'community',
        name: label,
        sub: label.toLowerCase() !== canonical.toLowerCase() ? canonical : undefined,
        count: entry.point_count,
        select: () => void loadCommunityCsv(entry.discord_id, canonical, { recent: true }),
      };
    };
    const fileItem = (file: EditorFile): DropdownItem => ({
      kind: 'file',
      name: file.name,
      count: file.pointCount,
      select: () => void selectEditorFile(file, { recent: true }),
    });

    if (q) {
      // Search mode — groups are ranked by their best match, so whichever
      // source fits the query best sits on top (searchDatasetSources: one
      // relevance scale for all three, ties keep Players → Community → Files).
      const groups = searchDatasetSources(q, {
        players: users(),
        community: communityEntries(),
        files: editorFiles(),
        // Match the CSV's display name, the owner's username, AND their other
        // aliases, so any of their names finds the CSV. Keep the best spelling.
        communityNames: (entry) => allNamesFor(entry.display_name, entry.username),
      });
      for (const g of groups) {
        if (g.kind === 'players') secs.push({ title: 'Players', start: 0, items: g.hits.map((s) => playerItem(s.player, s.matchedName)) });
        else if (g.kind === 'community') secs.push({ title: 'Community', start: 0, items: g.hits.map((s) => communityItem(s.item, s.matched)) });
        else secs.push({ title: 'Your CSV files', start: 0, items: g.hits.map((s) => fileItem(s.item)) });
      }
    } else {
      // Browse mode — Recent first, then a fixed source order. Entries shown
      // under Recent are hidden from the groups below; file recents must
      // still exist on the CSV page.
      const recentIds = new Set<string>();
      const allFiles = editorFiles();
      const recentItems: DropdownItem[] = recents()
        .filter((r) => r.kind !== 'file' || allFiles.some((f) => f.id === resolveEditorFileId(r.id)))
        .slice(0, 5)
        .map((r) => {
          recentIds.add(`${r.kind}:${r.id}`);
          return {
            kind: r.kind,
            name: r.name,
            select:
              r.kind === 'player'
                ? () => void loadPlayer(r.id, r.name, { recent: true })
                : r.kind === 'community'
                  ? () => void loadCommunityCsv(r.id, r.name, { recent: true })
                  : () => {
                      const file = editorFiles().find((f) => f.id === resolveEditorFileId(r.id));
                      if (file) void selectEditorFile(file, { recent: true });
                    },
          };
        });
      if (recentItems.length) secs.push({ title: 'Recent', start: 0, items: recentItems });

      const playerMatches = users()
        .slice(0, 8)
        .filter((u) => !recentIds.has(`player:${u.discord_id}`))
        .map((u) => playerItem(u));
      if (playerMatches.length) secs.push({ title: 'Players', start: 0, items: playerMatches });

      const communityMatches = communityEntries()
        .filter((e) => !recentIds.has(`community:${e.discord_id}`))
        .slice(0, 3)
        .map((e) => communityItem(e));
      if (communityMatches.length) secs.push({ title: 'Community', start: 0, items: communityMatches });

      const fileMatches = allFiles
        .filter((f) => ![...recentIds].some((k) => k.startsWith('file:') && resolveEditorFileId(k.slice(5)) === f.id))
        .slice(0, 3)
        .map(fileItem);
      if (fileMatches.length) secs.push({ title: 'Your CSV files', start: 0, items: fileMatches });
    }

    let idx = 0;
    for (const s of secs) {
      s.start = idx;
      idx += s.items.length;
    }
    return { secs, total: idx };
  });

  const flatItems = () => sections().secs.flatMap((s) => s.items);

  function handleKeyDown(e: KeyboardEvent) {
    const isOpen = open();
    // The pinned upload row sits at flat index `total`.
    const last = isOpen ? sections().total : 0;
    const action = listKey(e.key, { open: isOpen, highlight: highlightIndex(), count: last + 1 }, PICKER_KEYS);
    if (action.kind === 'ignore') return;
    e.preventDefault();
    switch (action.kind) {
      case 'move':
        setHighlightIndex(action.highlight);
        break;
      case 'run':
        if (action.index < last) flatItems()[action.index].select();
        else {
          closeDropdown();
          fileInputRef?.click();
        }
        break;
      case 'close':
        closeDropdown();
        break;
    }
  }

  // ------------------------------------------------------------- render

  const showChip = () => loaded() !== null && !editing() && status() !== 'loading';

  function startEditing() {
    const current = loaded();
    setEditing(true);
    setQuery(current?.name ?? '');
    openDropdown();
    if (isMobile()) {
      // iOS shows the keyboard only for a focus made inside the tap, and the overlay mounts when
      // Solid flushes: flush now, so its input is there to focus before the tap is over.
      flush();
      overlayInputRef?.focus();
      overlayInputRef?.select();
    } else {
      queueMicrotask(() => {
        inputRef?.focus();
        inputRef?.select();
      });
    }
  }

  /** Mobile: open the full-screen overlay from the (input-less) tap target. */
  function openMobileSearch() {
    openDropdown();
    // As in startEditing: the overlay's input is there to focus only once Solid has flushed.
    flush();
    overlayInputRef?.focus();
  }

  /**
   * The result list — shared between the desktop dropdown and the mobile
   * overlay. `large` bumps rows to comfortable touch-target heights.
   */
  function ListContent(p: { large?: boolean }) {
    const rowPad = () => (p.large ? 'px-3 py-2.5 min-h-[44px]' : 'px-3 py-1.5');
    const uploadPad = () => (p.large ? 'px-3 py-3 min-h-[48px]' : 'px-3 py-2');
    return (
      <>
        {/* Searching players you imported? Say so when that dataset has gone
            stale and can't refresh — this is where it changes what you see. */}
        <Show when={playerSource() === 'tracker'}>
          <TrackerPausedNotice class="m-2 mb-1" />
        </Show>

        <Show when={usersLoading()}>
          <div class="px-3 py-3 text-xs text-text-muted">Loading players…</div>
        </Show>

        <Show when={!usersLoading() && sections().total === 0}>
          <Show
            when={needsTrackerImport()}
            fallback={
              <div class="px-3 py-3 text-sm text-text-muted">
                {usersError() ?? (query().trim() ? `No matches for “${query().trim()}”` : 'No datasets found')}
              </div>
            }
          >
            <div class="px-3 py-3">
              <Show when={query().trim()}>
                <p class="text-xs text-text-muted mb-1.5">No matches for “{query().trim()}” —</p>
              </Show>
              <p class="text-sm text-text-secondary">Heads up — you haven't imported any player data yet.</p>
              <p class="text-xs text-text-muted mt-0.5">Import the trackers + official TPG API to search the public playerbase.</p>
              <InternalLink
                href={link('tracker:settings')}
                class="inline-block mt-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-purple hover:bg-accent-purple/80 text-white transition-colors"
                onClick={closeDropdown}
              >
                Go to import →
              </InternalLink>
            </div>
          </Show>
        </Show>

        <For each={sections().secs}>
          {(section) => (
            <>
              <GroupHead>{section.title}</GroupHead>
              <For each={section.items}>
                {(item, i) => {
                  const flatIdx = () => section.start + i();
                  return (
                    <button
                      class={`w-full flex items-center gap-2 ${rowPad()} text-left transition-colors ${
                        highlightIndex() === flatIdx() ? 'bg-accent-blue/15' : 'hover:bg-white/5'
                      }`}
                      onClick={item.select}
                      onMouseEnter={() => setHighlightIndex(flatIdx())}
                    >
                      <SourceDot kind={item.kind} />
                      <span class="text-sm text-text-primary truncate">{item.name}</span>
                      <Show when={item.sub}>
                        <span class="text-xs text-text-muted truncate shrink-0">{item.sub}</span>
                      </Show>
                      <Show when={item.count}>
                        <span class="ml-auto text-xs text-text-muted flex-shrink-0">{item.count!.toLocaleString('en-US')} pts</span>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </>
          )}
        </For>

        {/* Pinned upload action */}
        <button
          class={`w-full flex items-center gap-2 ${uploadPad()} text-left text-sm font-medium border-t border-white/5 transition-colors ${
            highlightIndex() === sections().total ? 'bg-accent-blue/15 text-text-primary' : 'text-text-secondary hover:text-text-primary hover:bg-white/5'
          }`}
          onClick={() => {
            closeDropdown();
            fileInputRef?.click();
          }}
          onMouseEnter={() => setHighlightIndex(sections().total)}
        >
          <SourceIcon kind="upload" />
          Upload a CSV file…
        </button>
      </>
    );
  }

  return (
    <div class="space-y-1.5">
      <Show when={props.label}>
        <label class="block text-xs font-medium text-text-secondary">{props.label}</label>
      </Show>

      {/* Loading row */}
      <Show when={status() === 'loading'}>
        <div class="flex items-center gap-2 bg-bg-tertiary/60 border border-white/10 rounded-lg px-3 py-2 text-sm text-text-muted">
          <svg class="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" />
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8v3a5 5 0 0 0-5 5H4z" />
          </svg>
          Loading points…
        </div>
      </Show>

      {/* Loaded chip — the collapsed control + status in one */}
      <Show when={showChip()}>
        <div
          class={`flex items-center gap-2 bg-bg-tertiary border border-accent-blue/30 rounded-lg px-2.5 cursor-pointer hover:border-accent-blue/60 transition-colors ${
            isMobile() ? 'py-2.5 min-h-[44px]' : 'py-2'
          }`}
          onClick={startEditing}
          title="Click to change"
        >
          <SourceDot kind={loaded()!.kind} />
          <span class="text-sm font-medium text-text-primary truncate">{loaded()!.name}</span>
          <span class="text-xs text-text-secondary flex-shrink-0">{loaded()!.pointCount.toLocaleString('en-US')} pts</span>
          <Show when={loaded()!.linkedToEditor}>
            <span class="text-text-muted flex-shrink-0" title="Linked to the CSV page — changes sync automatically">
              <svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
            </span>
          </Show>
          <span class="flex-1" />
          <button
            class={`rounded text-text-muted hover:text-accent-red hover:bg-accent-red/10 transition-colors flex-shrink-0 ${isMobile() ? 'p-2 -mr-1' : 'p-1'}`}
            aria-label="Clear dataset"
            onClick={(e) => {
              e.stopPropagation();
              clearSelection();
            }}
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      </Show>

      {/* Search field */}
      <Show when={!showChip() && status() !== 'loading'}>
        <Show
          when={!isMobile()}
          fallback={
            /* Mobile: an input-less tap target — the real input lives in the
               full-screen overlay, so the keyboard never opens down here in
               the bottom sheet. */
            <div
              role="button"
              tabindex="0"
              class="relative flex items-center gap-2 w-full bg-bg-tertiary border border-white/10 rounded-lg pl-3 pr-11 py-2.5 min-h-[44px] text-sm text-text-muted cursor-pointer active:bg-bg-tertiary/70 transition-colors"
              onClick={openMobileSearch}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openMobileSearch();
                }
              }}
            >
              <svg class="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round">
                <circle cx="11" cy="11" r="7" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <span class="truncate">Search players, community & files…</span>
              <button
                class="absolute right-1 top-1/2 -translate-y-1/2 p-2.5 rounded text-text-muted active:text-text-primary active:bg-white/10 transition-colors"
                title="Upload a CSV file"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef?.click();
                }}
              >
                <SourceIcon kind="upload" />
              </button>
            </div>
          }
        >
          <div class="relative">
            <span class="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round">
                <circle cx="11" cy="11" r="7" />
                <path d="m21 21-4.3-4.3" />
              </svg>
            </span>
            <input
              ref={inputRef}
              type="text"
              class="w-full bg-bg-tertiary border border-white/10 rounded-lg pl-8 pr-9 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent-blue/50"
              placeholder="Search players, community & files…"
              value={query()}
              onInput={(e) => {
                setQuery((e.target as HTMLInputElement).value);
                setHighlightIndex(-1);
              }}
              onFocus={openDropdown}
              onKeyDown={handleKeyDown}
            />
            <button
              class="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors"
              title="Upload a CSV file"
              onClick={() => fileInputRef?.click()}
            >
              <SourceIcon kind="upload" />
            </button>
          </div>
        </Show>
      </Show>

      {/* Error line */}
      <Show when={status() === 'error'}>
        <p class="text-xs text-accent-red">
          {errorReason() === 'community-unavailable' ? 'That community CSV is no longer available to you.' : 'Failed to load data — try another dataset.'}
        </p>
      </Show>

      <input ref={fileInputRef} type="file" accept=".csv,.txt" class="hidden" onChange={handleFileUpload} />

      {/* Desktop dropdown rendered via Portal — pickers live inside
          overflow-hidden cards */}
      <Show when={open() && !isMobile()}>
        <Portal>
          <div
            ref={dropdownRef}
            class="fixed z-[9999] bg-bg-secondary border border-white/10 rounded-lg shadow-2xl max-h-72 overflow-y-auto overscroll-contain"
            style={{
              top: `${dropdownPosition().top}px`,
              left: `${dropdownPosition().left}px`,
              width: `${dropdownPosition().width}px`,
            }}
          >
            <ListContent />
          </div>
        </Portal>
      </Show>

      {/* Mobile full-screen search overlay — input pinned to the top so the
          on-screen keyboard can only ever cover results, never the field. */}
      <MobileSearchOverlay
        open={open() && isMobile()}
        onClose={() => {
          // Backing out abandons the search — the tap target can't show a
          // stale query, so don't keep one.
          setQuery('');
          closeDropdown();
        }}
        placeholder="Search players, community & files…"
        query={query()}
        onInput={(v) => {
          setQuery(v);
          setHighlightIndex(-1);
        }}
        onKeyDown={handleKeyDown}
        inputRef={(el) => (overlayInputRef = el)}
        action={
          <button
            class="p-2.5 rounded-lg text-text-secondary active:text-text-primary active:bg-white/10 transition-colors flex-shrink-0"
            title="Upload a CSV file"
            onClick={() => {
              closeDropdown();
              fileInputRef?.click();
            }}
          >
            <SourceIcon kind="upload" class="w-5 h-5" />
          </button>
        }
      >
        <ListContent large />
      </MobileSearchOverlay>
    </div>
  );
}
