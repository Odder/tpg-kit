// My CSV — manage your one published CSV in the Community Library.
//
// The /csv/mine route is wrapped in <RequireAuth>, so this only renders when
// signed in. The CSV editor is the way in: a file or a Google Sheet is handed
// to the editor (lib/datasets/handoff.ts) for its column check, and the editor
// sends you back with ?dataset=<id>&publish=1. Two states:
//   1. No published CSV → three sources: an editor dataset (first), a file,
//      or a Google Sheet.
//   2. Published CSV exists → CommunityCsvCard, where it comes from (Open in
//      the editor, Refresh from sheet), share link, the same three sources to
//      publish something else, sharing, delete.
//
// Live link: when the user publishes a dataset from the CSV editor, we remember
// its `datasetId` in localStorage and poll its modifiedAt (dataset index) every
// 2 seconds. When it changes, we re-publish (debounced, with retry). Links made
// to old editor files (`editorFileId`) follow that file's dataset copy.
// Arriving with ?dataset=<id> opens the picker with that dataset first.

import { createEffect, createSignal, onSettled, Show } from 'solid-js';
import { isAuthenticated, currentUser, accessToken, ensureFreshToken, refreshAccessToken, logout, myTpgServers } from '@tpg-kit/shell/auth';
import { ServerSelect } from '@tpg-kit/widgets';
import { siteApi, siteFetch } from '@tpg-kit/shell/api';
import { CommunityApiError } from '@tpg-kit/client';
import type { CommunityCsvMeta } from '@tpg-kit/client';
import { computeCommunityStats } from './compute-stats';
import { validateCommunityCsv } from '@tpg-kit/import';
import { CommunityCsvCard } from '@tpg-kit/widgets';
import { CommunityMap } from '@tpg-kit/widgets';
import { MapPreviewModal } from '@tpg-kit/widgets';
import { PublishFromEditorPicker, type PublishPick } from '@tpg-kit/widgets';
import { VisibilityPanel } from '@tpg-kit/widgets';
import { ShareLinkButton } from '@tpg-kit/widgets';
import { parseCSV } from '@tpg-kit/import';
import type { Point } from '@tpg-kit/geo';
import { useNavigate, useSearchParams } from '@solidjs/router';
import { cell } from '@tpg-kit/solid';
import { handToEditor } from './handoff';
import { refreshSavedFromSheet } from '@tpg-kit/browser/datasets';
import { pointsToPublishCsv } from '@tpg-kit/import';
import { loadIndex as loadDatasetIndex } from '@tpg-kit/browser/datasets';
import { loadDatasetPoints } from '@tpg-kit/shell/sources';
import { datasetIdForLegacy, migrateLegacyFiles } from '@tpg-kit/browser/datasets';
import { syncSavedDataset, trackerNewerThan } from '@tpg-kit/shell/sources';
import { initTracker } from '@tpg-kit/shell/tracker';
import { loadLiveLink as loadLink, saveLiveLink as saveLink, type LiveLink as EditorLink } from './live-link';

// Live-link sync tuning. The 3s debounce pairs with the Worker's 5s
// minimum-interval rate limit so a normal stream of edits will never hit
// the 429 path during routine use.
const SYNC_DEBOUNCE_MS = 3_000;
const SYNC_POLL_INTERVAL_MS = 2_000;
const SYNC_BACKOFF_MAX_MS = 60_000;

/** The linked source as the sync loop sees it; points load only when needed. */
interface LinkedSource {
  modifiedAt: number;
  points: () => Promise<Point[] | null>;
}

function resolveLinkedSource(link: EditorLink): LinkedSource | null {
  const id = link.datasetId ?? (link.editorFileId ? datasetIdForLegacy(link.editorFileId) : undefined);
  const meta = id ? loadDatasetIndex().find((m) => m.id === id) : undefined;
  return meta ? { modifiedAt: meta.modifiedAt, points: () => loadDatasetPoints(meta.id) } : null;
}

/** A link made to an old editor file follows that file's dataset copy from now on. */
function upgradeLegacyLink(link: EditorLink | null): EditorLink | null {
  if (!link || link.datasetId || !link.editorFileId) return link;
  const datasetId = datasetIdForLegacy(link.editorFileId);
  return datasetId ? { datasetId, lastSyncedModTime: link.lastSyncedModTime } : link;
}

/** Live-link sync state for the editor → cloud auto-publish flow. */
interface SyncState {
  /** Wall-clock time of the last successful sync, or null if never synced. */
  lastSyncedAt: number | null;
  /** modTime of the change we're currently trying to push, or null if idle. */
  pendingModTime: number | null;
  /** When we first saw the pending change. Used for debounce. */
  pendingFirstSeenAt: number | null;
  /** Earliest time we're allowed to retry after a failure. */
  nextRetryAt: number | null;
  failureCount: number;
  lastErrorMessage: string | null;
  /** True while an upload is in flight. Blocks concurrent ticks. */
  isSyncing: boolean;
}

const INITIAL_SYNC_STATE: SyncState = {
  lastSyncedAt: null,
  pendingModTime: null,
  pendingFirstSeenAt: null,
  nextRetryAt: null,
  failureCount: 0,
  lastErrorMessage: null,
  isSyncing: false,
};

export function MyCsv() {
  const { community: communityBackend, withAuth } = siteApi();
  const [ownMeta, setOwnMeta] = createSignal<CommunityCsvMeta | null>(null);
  const [ownPoints, setOwnPoints] = createSignal<Point[]>([]);
  // What an action of this page just did to the CSV (published, deleted, re-shared) is newer than
  // anything the Worker was asked before it: `told` counts those, for the card and for the points,
  // and the page's own read of the CSV (below) drops an answer that one of them overtook. A renewed
  // token starts that read again, often in the middle of the very action that needed the renewal.
  const told = { meta: 0, points: 0 };
  const tellOwn = (meta: CommunityCsvMeta | null, points?: Point[]) => {
    told.meta++;
    setOwnMeta(meta);
    if (!points) return;
    told.points++;
    setOwnPoints(points);
  };
  const [previewOpen, setPreviewOpen] = createSignal(false);
  const [isPickingSource, setIsPickingSource] = createSignal(false);
  const [uploadStatus, setUploadStatus] = createSignal<'idle' | 'working' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = createSignal<string | null>(null);
  // The live link, the sync's state and the sheet's "reading" mark are cells (@tpg-kit/solid's): the page
  // shows them, and the sync's own steps ask how they are now, a line after writing them.
  const [editorLink, setEditorLink, linkNow] = cell<EditorLink | null>(loadLink());
  const [syncState, setSyncState, syncNow] = cell<SyncState>(INITIAL_SYNC_STATE);
  // Wall-clock signal that ticks with the sync poll. Drives "X ago"
  // labels so they update without a manual refresh.
  const [now, setNow] = createSignal(Date.now());
  // Permissions save state.
  const [savingPermissions, setSavingPermissions] = createSignal(false);
  const [permissionsError, setPermissionsError] = createSignal<string | null>(null);
  // Arriving from the dataset editor's "Publish to My CSV": open the picker with that dataset first.
  const [searchParams, setSearchParams] = useSearchParams();
  const highlightDatasetId = () => (typeof searchParams.dataset === 'string' ? searchParams.dataset : null);
  // The editor is where data comes in; this page is where it's shared. Files
  // and sheets are handed to the editor (its column check), never uploaded raw.
  const navigate = useNavigate();
  onSettled(() => {
    // Back from the editor's "Publish to My CSV": publish it, no picker.
    const toPublish = searchParams.publish ? highlightDatasetId() : null;
    if (toPublish) {
      setSearchParams({ publish: undefined, dataset: undefined }, { replace: true });
      void publishDataset(toPublish);
    } else if (highlightDatasetId()) setIsPickingSource(true);
    // Old editor files become datasets; a live link to one follows its copy.
    void migrateLegacyFiles().then(() => {
      const upgraded = upgradeLegacyLink(linkNow());
      if (upgraded !== linkNow()) {
        setEditorLink(upgraded);
        saveLink(upgraded);
      }
      // A sheet-linked source is re-read on every visit; if the sheet changed,
      // the dataset's modifiedAt moves and the live loop below publishes it.
      void refreshFromSheet(true);
    });
  });

  /** The dataset a link follows on this device. */
  const metaOf = (link: EditorLink | null) => {
    const id = link?.datasetId;
    return id ? (loadDatasetIndex().find((m) => m.id === id) ?? null) : null;
  };
  /** The dataset this CSV follows on this device, re-read as the clock ticks. */
  const linkedMeta = () => {
    now();
    return metaOf(editorLink());
  };

  const [sheetRefreshing, setSheetRefreshing, sheetRefreshingNow] = cell(false);
  async function refreshFromSheet(quiet = false) {
    const meta = metaOf(linkNow());
    if (!meta?.sheet || sheetRefreshingNow()) return;
    setSheetRefreshing(true);
    try {
      const out = await refreshSavedFromSheet(meta.id, siteFetch());
      if (out === 'changed') {
        setUploadStatus('idle');
        setStatusMessage('Your sheet changed — publishing the new rows…');
      } else if (!quiet) {
        setUploadStatus('idle');
        setStatusMessage('Already up to date with the sheet.');
      }
    } catch (e) {
      if (quiet) console.warn('[my-csv] sheet refresh failed', e);
      else {
        setUploadStatus('error');
        setStatusMessage(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setSheetRefreshing(false);
    }
  }

  /** Publish a dataset straight from its id (the editor sent us here to do it). */
  async function publishDataset(id: string) {
    const name = loadDatasetIndex().find((m) => m.id === id)?.name ?? 'your dataset';
    const points = await loadDatasetPoints(id);
    if (!points || points.length === 0) {
      setUploadStatus('error');
      setStatusMessage(points ? `${name} has no points with a location yet.` : `${name} couldn't be opened.`);
      return;
    }
    const result = validateCommunityCsv(pointsToPublishCsv(points));
    if (!result.ok) {
      setUploadStatus('error');
      setStatusMessage(result.errors[0] ?? `${name} can't be published as it is.`);
      return;
    }
    await handleSourcePick({ canonicalCsv: result.canonicalCsv, rowCount: result.rowCount, label: name, datasetId: id });
  }

  // Into the editor — with the column check open, and a publish bar waiting.
  let editorFileInput!: HTMLInputElement;
  const toEditor = () => navigate('/csv/editor?for=mycsv');
  const sendFileToEditor = (file: File) => {
    handToEditor({ kind: 'file', file });
    toEditor();
  };
  const linkSheetInEditor = () => {
    handToEditor({ kind: 'sheet' });
    toEditor();
  };
  /** A CSV published straight from a file (or from another device) starts a dataset from what's live. */
  const editPublishedInEditor = () => {
    handToEditor({ kind: 'points', name: 'My CSV', points: ownPoints() });
    toEditor();
  };

  /** How many editor datasets there are to pick from (re-read as the clock ticks). */
  const datasetCount = () => {
    now();
    return loadDatasetIndex().length;
  };

  /**
   * Where points come from — the editor first (it's where they're checked and
   * kept), then the two ways in from outside. For a first publish and for
   * switching later. (A function: each call builds its own nodes.)
   */
  const sourceChoices = () => {
    const card = 'flex flex-col gap-1.5 p-3.5 rounded-lg border text-left transition-colors';
    const idle = `${card} border-white/10 bg-bg-primary/50 hover:bg-white/5 hover:border-white/20`;
    const icon = (d: string, tone = 'text-text-secondary') => (
      <svg
        class={`w-5 h-5 ${tone}`}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d={d} />
      </svg>
    );
    return (
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <button
          type="button"
          class={`${card} border-accent-green/40 bg-accent-green/[0.06] hover:bg-accent-green/10`}
          // No datasets yet: the editor is still the place to start one.
          onClick={() => (datasetCount() === 0 ? toEditor() : setIsPickingSource(true))}
        >
          {icon('M15.2 5.2l3.6 3.6M4 20h4L19 9a2.5 2.5 0 00-3.6-3.6L4 16.4V20z', 'text-accent-green')}
          <span class="text-sm font-semibold text-text-primary">From the CSV editor</span>
          <span class="text-xs text-text-muted">
            {datasetCount() === 0
              ? 'Start a dataset there — paste, import or click points on the map.'
              : datasetCount() === 1
                ? 'Your dataset in the editor; its edits publish here.'
                : `Pick one of your ${datasetCount()} datasets; its edits publish here.`}
          </span>
        </button>
        <button type="button" class={idle} onClick={() => editorFileInput.click()}>
          {icon('M14 3v5h5M6 3h8l5 5v13a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2z')}
          <span class="text-sm font-semibold text-text-primary">Upload a file</span>
          <span class="text-xs text-text-muted">CSV, KML or GeoJSON from your computer.</span>
        </button>
        <button type="button" class={idle} onClick={linkSheetInEditor}>
          {icon('M5 3h14a1 1 0 011 1v16a1 1 0 01-1 1H5a1 1 0 01-1-1V4a1 1 0 011-1zM4 9h16M4 15h16M10 3v18')}
          <span class="text-sm font-semibold text-text-primary">Link a Google Sheet</span>
          <span class="text-xs text-text-muted">Keep editing the sheet; Refresh brings changes in.</span>
        </button>
      </div>
    );
  };

  // Load the user's existing CSV when they're authenticated.
  // Token is required so the Worker returns the user's own private/list
  // CSVs (anonymous reads only see public).
  // The request starts with each sign-in and each token (a refresh swaps the token, and asks
  // again); an answer that was overtaken is dropped. What it brings is the page's to change after
  // (a publish, a delete, new sharing), so it lands in signals.
  createEffect(
    () => (isAuthenticated() ? { id: currentUser()?.discord_id, signedIn: !!accessToken() } : null),
    (who) => {
      if (!who) {
        setOwnMeta(null);
        setOwnPoints([]);
        return;
      }
      const id = who.id;
      if (!id || !who.signedIn) return;
      let live = true;
      const asked = { ...told };
      void (async () => {
        const token = await ensureFreshToken();
        if (!token) return;
        const meta = await communityBackend.getMeta(id, token);
        if (!live) return;
        if (asked.meta === told.meta) setOwnMeta(meta);
        if (!meta || asked.points !== told.points) return;
        const csv = await communityBackend.getCsv(id, token);
        if (live && asked.points === told.points && csv) setOwnPoints(parseCSV(csv));
      })().catch((e) => console.warn('[my-csv] your CSV failed to load', e));
      return () => {
        live = false;
      };
    },
  );

  // Live-link sync poller. The state machine + debounce + retry logic lives
  // in `tickSync()`. The interval also drives the `now` signal so any
  // "X seconds ago" labels in the UI re-render automatically.
  let trackerSyncRunning = false;
  onSettled(() => {
    const poll = window.setInterval(() => {
      setNow(Date.now());
      void tickSync();
    }, SYNC_POLL_INTERVAL_MS);
    return () => window.clearInterval(poll);
  });

  /**
   * Single tick of the live-link sync state machine. Called every
   * SYNC_POLL_INTERVAL_MS. Idempotent — safe to call when there's nothing
   * to do.
   */
  async function tickSync(): Promise<void> {
    const link = linkNow();
    if (!link || !isAuthenticated() || syncNow().isSyncing) return;

    // A tracker-linked dataset follows the tracker: when the tracker has been
    // re-imported since its last sync, bring the dataset up to date first. Its
    // modifiedAt then moves (if anything changed) and the normal path publishes.
    if (link.datasetId && !trackerSyncRunning) {
      const meta = loadDatasetIndex().find((m) => m.id === link.datasetId);
      if (meta?.link) {
        await initTracker();
        if (trackerNewerThan(meta.link.syncedAt)) {
          trackerSyncRunning = true;
          try {
            await syncSavedDataset(meta.id);
          } finally {
            trackerSyncRunning = false;
          }
          return;
        }
      }
    }

    const file = resolveLinkedSource(link);
    if (!file) {
      // Linked file was deleted in the Editor. Leave the link in place
      // (re-creating the file will resume sync) but clear pending state.
      if (syncNow().pendingModTime !== null) {
        setSyncState({ ...INITIAL_SYNC_STATE, lastSyncedAt: syncNow().lastSyncedAt });
      }
      return;
    }

    if (file.modifiedAt <= link.lastSyncedModTime) {
      // Cloud is up to date. Drop any pending state.
      if (syncNow().pendingModTime !== null) {
        setSyncState({
          ...syncNow(),
          pendingModTime: null,
          pendingFirstSeenAt: null,
          lastErrorMessage: null,
          // Keep nextRetryAt cleared too — fresh slate.
          nextRetryAt: null,
          failureCount: 0,
        });
      }
      return;
    }

    // There's a change waiting to upload.
    const tickNow = Date.now();
    const state = syncNow();

    // New change relative to what we were tracking → reset the debounce
    // timer (and any retry backoff — fresh edits get a fresh chance).
    if (state.pendingModTime !== file.modifiedAt) {
      setSyncState({
        ...state,
        pendingModTime: file.modifiedAt,
        pendingFirstSeenAt: tickNow,
        nextRetryAt: null,
        failureCount: 0,
        lastErrorMessage: null,
      });
      return;
    }

    // Same change as last tick. Honor the debounce window…
    const elapsedSinceFirstSeen = tickNow - (state.pendingFirstSeenAt ?? tickNow);
    if (elapsedSinceFirstSeen < SYNC_DEBOUNCE_MS) return;

    // …and any retry backoff window from a prior failure.
    if (state.nextRetryAt !== null && tickNow < state.nextRetryAt) return;

    await uploadLinkedForSync(link, file);
  }

  /**
   * Upload an editor file as part of the live-sync flow. Distinct from
   * the manual `handleSourcePick` path because it must update sync state
   * (success/failure/retry) instead of the one-shot status banner.
   */
  async function uploadLinkedForSync(link: EditorLink, file: LinkedSource): Promise<void> {
    // Renew the Discord token first if it's near expiry, so a long-running
    // linked session keeps syncing without ever surfacing a 401.
    const token = await ensureFreshToken();
    if (!token) return;

    setSyncState({ ...syncNow(), isSyncing: true });

    try {
      const points = await file.points();
      if (!points) throw new Error("The linked dataset couldn't be opened");
      const meta = await performUpload(points, token);

      // Success → update everything atomically.
      tellOwn(meta, points);
      const newLink: EditorLink = { ...link, lastSyncedModTime: file.modifiedAt };
      setEditorLink(newLink);
      saveLink(newLink);
      setSyncState({
        ...INITIAL_SYNC_STATE,
        lastSyncedAt: Date.now(),
      });
    } catch (e) {
      const isApiErr = e instanceof CommunityApiError;

      // Auth failure: the Worker rejected the token. Try a silent refresh.
      // If it works, retry on the very next tick with the new token; if the
      // refresh token is also dead, refreshAccessToken() signs the user out,
      // so the sync loop stops and the sign-in gate takes over — no endless
      // "Retrying… Unauthorized" loop on a token that can never succeed. A
      // renewal that only failed for now (offline, Discord hiccup) falls
      // through to the normal backoff below.
      if (isApiErr && e.status === 401) {
        const recovered = await refreshAccessToken(token);
        if (recovered || !isAuthenticated()) {
          const s = syncNow();
          setSyncState({
            ...s,
            isSyncing: false,
            nextRetryAt: recovered ? Date.now() : null,
            failureCount: recovered ? 0 : s.failureCount,
            lastErrorMessage: recovered ? null : 'Session expired — please sign in again.',
          });
          return;
        }
      }

      const isRateLimit = isApiErr && e.status === 429;
      const explicitRetryMs = isApiErr ? e.retryAfterMs : undefined;

      const s = syncNow();
      const failureCount = s.failureCount + 1;
      // Exponential backoff: 5s, 10s, 20s, 40s, capped at 60s. Server's
      // Retry-After (if present, e.g. on 429) overrides the schedule.
      const computedBackoff = Math.min(SYNC_BACKOFF_MAX_MS, 5_000 * Math.pow(2, failureCount - 1));
      const backoffMs = explicitRetryMs ?? computedBackoff;
      setSyncState({
        ...s,
        isSyncing: false,
        failureCount,
        nextRetryAt: Date.now() + backoffMs,
        lastErrorMessage: isRateLimit ? 'Rate limited — will retry' : e instanceof Error ? e.message : String(e),
      });
    }
  }

  /** Shared upload pipeline used by both the manual and live-sync paths. */
  async function performUpload(points: Point[], token: string): Promise<CommunityCsvMeta> {
    const csv = pointsToPublishCsv(points);
    const result = validateCommunityCsv(csv);
    if (!result.ok) {
      throw new Error(result.errors[0] ?? 'Validation failed');
    }
    const stats = await computeCommunityStats(points);
    return communityBackend.uploadCsv(
      {
        csv: result.canonicalCsv,
        point_count: stats.point_count,
        countries: stats.countries,
        continents: stats.continents,
      },
      token,
    );
  }

  const handleSourcePick = async (pick: PublishPick) => {
    setIsPickingSource(false);
    setUploadStatus('working');
    setStatusMessage('Uploading…');
    try {
      // Parse canonical CSV → points for stat computation + later preview.
      const points = parseCSV(pick.canonicalCsv);
      const meta = await withAuth((token) => performUpload(points, token));
      if (!meta) {
        setUploadStatus('error');
        setStatusMessage('Your session expired — please sign in again.');
        return;
      }
      tellOwn(meta, points);

      // Set or clear the editor link.
      if (pick.datasetId) {
        const link: EditorLink = { datasetId: pick.datasetId, lastSyncedModTime: 0 };
        link.lastSyncedModTime = resolveLinkedSource(link)?.modifiedAt ?? Date.now();
        setEditorLink(link);
        saveLink(link);
      } else {
        setEditorLink(null);
        saveLink(null);
      }

      // Reset live-sync state — a manual publish counts as "synced now".
      setSyncState({
        ...INITIAL_SYNC_STATE,
        lastSyncedAt: Date.now(),
      });

      setUploadStatus('idle');
      setStatusMessage(`Published — ${meta.point_count.toLocaleString('en-US')} points.`);
    } catch (e) {
      setUploadStatus('error');
      setStatusMessage(`Upload failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleDeleteCsv = async () => {
    if (!confirm("Delete your CSV? Can't undo this one.")) return;
    try {
      const ok = await withAuth(async (token) => {
        await communityBackend.deleteCsv(token);
        return true;
      });
      if (!ok) {
        setStatusMessage('Your session expired — please sign in again.');
        return;
      }
      tellOwn(null, []);
      setEditorLink(null);
      saveLink(null);
      setSyncState(INITIAL_SYNC_STATE);
      setStatusMessage('CSV deleted.');
    } catch (e) {
      setStatusMessage(`Delete failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleDeleteData = async () => {
    if (
      !confirm(
        'Wipe everything? Your CSV and cached display name go away, and you get signed out. No hidden account to clean up — that really is the whole footprint.',
      )
    )
      return;
    // Best-effort server-side wipe before we sign out locally.
    try {
      await withAuth((token) => communityBackend.deleteCsv(token));
    } catch {}
    tellOwn(null, []);
    setEditorLink(null);
    saveLink(null);
    setSyncState(INITIAL_SYNC_STATE);
    logout();
  };

  const handleSavePermissions = async (visibility: import('@tpg-kit/client').Visibility, allowedUsers: string[]) => {
    setSavingPermissions(true);
    setPermissionsError(null);
    try {
      const updated = await withAuth((token) =>
        communityBackend.patchMeta(
          {
            visibility,
            ...(visibility === 'list' && { allowed_users: allowedUsers }),
          },
          token,
        ),
      );
      if (!updated) {
        setPermissionsError('Your session expired — please sign in again.');
        return;
      }
      tellOwn(updated);
    } catch (e) {
      setPermissionsError(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingPermissions(false);
    }
  };

  const handleSaveServer = async (server: string | null) => {
    try {
      const updated = await withAuth((token) => communityBackend.patchMeta({ server }, token));
      if (updated) tellOwn(updated);
    } catch (e) {
      setStatusMessage(`Couldn't update the server tag: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** The public page for this CSV — what "Share my CSV" hands out. */
  const shareUrl = () => {
    const meta = ownMeta();
    return meta ? `${window.location.origin}/csv/community/${meta.discord_id}` : '';
  };

  return (
    <div class="h-full overflow-y-auto px-4 md:px-6 py-6 md:py-8">
      <div class="max-w-2xl mx-auto">
        <header class="mb-6">
          <h1 class="text-2xl font-semibold text-text-primary">My CSV</h1>
          <p class="text-text-secondary text-sm mt-1">
            Share a CSV of coordinates with the rest of the community. One per person — yours to edit, replace, or delete whenever.
          </p>
        </header>

        {/* Signed-in only: the /csv/mine route is wrapped in <RequireAuth>. */}
        {/* Status message */}
        <Show when={statusMessage()}>
          <div
            class={`mb-4 px-3 py-2 rounded-md text-xs ${
              uploadStatus() === 'error'
                ? 'bg-accent-red/10 border border-accent-red/30 text-accent-red'
                : 'bg-white/5 border border-white/10 text-text-secondary'
            }`}
          >
            {statusMessage()}
          </div>
        </Show>

        <Show
          when={ownMeta()}
          fallback={
            <Show
              when={isPickingSource()}
              fallback={
                <div class="p-5 rounded-lg border border-dashed border-white/15 bg-bg-secondary">
                  <h2 class="text-base font-semibold text-text-primary">You haven't published a CSV yet</h2>
                  <p class="text-sm text-text-secondary mt-1">
                    Where do your points live? Whichever you pick, you'll check which column names each point in the editor — then it's one click to publish.
                  </p>
                  <div class="mt-4">{sourceChoices()}</div>
                </div>
              }
            >
              <div class="p-5 rounded-lg border border-white/10 bg-bg-secondary">
                <div class="flex items-center justify-between mb-4">
                  <h2 class="text-base font-semibold text-text-primary">Pick a dataset from the editor</h2>
                  <button class="text-xs text-text-muted hover:text-text-primary" onClick={() => setIsPickingSource(false)}>
                    Cancel
                  </button>
                </div>
                <PublishFromEditorPicker onPick={handleSourcePick} highlightDatasetId={highlightDatasetId()} />
              </div>
            </Show>
          }
        >
          {/* Published CSV view */}
          {(meta) => (
            <div class="space-y-4">
              <CommunityCsvCard meta={meta()} isOwn onView={() => setPreviewOpen(true)} />

              {/* Where it comes from: the editor dataset, and the sheet behind
                      it — or a way into the editor when there's none. */}
              <div class="p-4 rounded-lg border border-white/10 bg-bg-secondary space-y-3">
                <Show
                  when={linkedMeta()}
                  fallback={
                    <div class="flex items-center gap-3">
                      <div class="min-w-0 flex-1">
                        <div class="text-sm text-text-primary">Published from a file</div>
                        <div class="text-xs text-text-muted">
                          Or from a dataset on another device. To change it — or fix which column names each point — bring it into the editor.
                        </div>
                      </div>
                      <button
                        class="shrink-0 px-3 py-1.5 rounded-md text-xs font-semibold bg-accent-green/20 hover:bg-accent-green/30 text-accent-green border border-accent-green/30"
                        onClick={editPublishedInEditor}
                      >
                        Edit in the editor
                      </button>
                    </div>
                  }
                >
                  {(m) => (
                    <>
                      <div class="flex items-center gap-3">
                        <div class="min-w-0 flex-1">
                          <div class="text-sm text-text-primary truncate">From “{m().name}” in the editor</div>
                          <div class="text-xs text-text-muted">Edits there publish here while this page is open.</div>
                        </div>
                        <button
                          class="shrink-0 px-3 py-1.5 rounded-md text-xs font-semibold bg-accent-green/20 hover:bg-accent-green/30 text-accent-green border border-accent-green/30"
                          onClick={() => navigate(`/csv/editor?dataset=${m().id}`)}
                        >
                          Open in the editor
                        </button>
                      </div>
                      <Show when={m().sheet}>
                        {(sheet) => (
                          <div class="flex items-center gap-3 rounded-md bg-bg-primary/60 border border-white/5 px-3 py-2">
                            <svg
                              class="w-4 h-4 text-accent-green shrink-0"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              aria-hidden="true"
                            >
                              <rect x="4" y="3" width="16" height="18" rx="1" />
                              <path d="M4 9h16M4 15h16M10 3v18" />
                            </svg>
                            <div class="min-w-0 flex-1">
                              <div class="text-xs text-text-primary">That dataset follows a Google Sheet</div>
                              <div class="text-[11px] text-text-muted">
                                Read {formatRelativeShort(now() - sheet().readAt)} · re-read whenever you open this page
                              </div>
                            </div>
                            <button
                              class="shrink-0 px-3 py-1.5 rounded-md text-xs font-medium bg-white/5 hover:bg-white/10 text-text-primary border border-white/15 disabled:opacity-50"
                              disabled={sheetRefreshing()}
                              onClick={() => void refreshFromSheet()}
                            >
                              {sheetRefreshing() ? 'Reading…' : 'Refresh from sheet'}
                            </button>
                          </div>
                        )}
                      </Show>
                    </>
                  )}
                </Show>
              </div>

              {/* Share link — right under the card so it's always within reach */}
              <ShareLinkButton class="w-full" url={shareUrl()} title={`${meta().display_name}'s CSV`} label="Share my CSV" />

              <Show when={editorLink()}>
                <SyncStatusBadge state={syncState()} now={now()} />
              </Show>

              <Show
                when={isPickingSource()}
                fallback={
                  // Switching source is a first-class choice, not a footnote.
                  <div class="p-4 rounded-lg border border-white/10 bg-bg-secondary">
                    <h2 class="text-sm font-semibold text-text-primary">Publish something else</h2>
                    <p class="text-xs text-text-muted mt-0.5 mb-3">Replaces what's published. Your link and your sharing settings stay the same.</p>
                    {sourceChoices()}
                  </div>
                }
              >
                <div class="p-5 rounded-lg border border-white/10 bg-bg-secondary">
                  <div class="flex items-center justify-between mb-4">
                    <h2 class="text-base font-semibold text-text-primary">Pick a dataset from the editor</h2>
                    <button class="text-xs text-text-muted hover:text-text-primary" onClick={() => setIsPickingSource(false)}>
                      Cancel
                    </button>
                  </div>
                  <PublishFromEditorPicker onPick={handleSourcePick} highlightDatasetId={highlightDatasetId()} />
                </div>
              </Show>

              {/* Inline map preview */}
              <Show when={ownPoints().length > 0}>
                <CommunityMap points={ownPoints()} class="h-80 w-full" showCountBadge />
              </Show>

              {/* Visibility / allow-list controls — collapsed by default */}
              <VisibilityPanel
                initialVisibility={meta().visibility ?? 'public'}
                initialAllowedUsers={meta().allowed_users ?? []}
                isSaving={savingPermissions()}
                saveError={permissionsError()}
                onSave={handleSavePermissions}
              />

              {/* Server tag — which Discord community this CSV belongs to. Only
                      offered when you're in a known TPG server; purely for the
                      library's "yours first" grouping, never restricts access. */}
              <Show when={myTpgServers().length > 0}>
                <div class="flex items-center justify-between gap-3 text-xs">
                  <div class="min-w-0">
                    <span class="text-text-secondary font-medium">Server</span>
                    <span class="text-text-muted"> · tags which community this CSV is for</span>
                  </div>
                  <ServerSelect
                    class="shrink-0 bg-bg-tertiary border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-text-primary focus:outline-none focus:border-accent-blue/50"
                    value={meta().server}
                    noneLabel="No server"
                    onChange={(s) => handleSaveServer(s?.id ?? null)}
                  />
                </div>
              </Show>

              {/* Compact danger zone */}
              <div class="pt-3 mt-2 border-t border-white/5 flex items-center justify-between gap-3 text-xs">
                <span class="text-text-muted">
                  Done with it? You can{' '}
                  <button class="text-accent-red hover:underline" onClick={handleDeleteCsv}>
                    delete your CSV
                  </button>{' '}
                  or{' '}
                  <button class="text-accent-red hover:underline" onClick={handleDeleteData}>
                    wipe everything
                  </button>
                  .
                </span>
              </div>
            </div>
          )}
        </Show>
      </div>

      {/* "Upload a file" (CSV workshop): the file goes to the editor's column check. */}
      <input
        ref={editorFileInput}
        type="file"
        class="hidden"
        accept=".csv,.tsv,.txt,.kml,.geojson,.json,text/csv,text/plain,application/json"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) sendFileToEditor(file);
        }}
      />

      <MapPreviewModal isOpen={previewOpen()} onClose={() => setPreviewOpen(false)} title={ownMeta()?.display_name ?? 'My CSV'} points={ownPoints()} />
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────
// SyncStatusBadge — visual representation of the live-link sync state.

interface SyncStatusBadgeProps {
  state: SyncState;
  /** Current wall-clock time, ticked by the polling effect. */
  now: number;
}

function SyncStatusBadge(props: SyncStatusBadgeProps) {
  // Derive the visible status from the underlying state machine. The order
  // of these branches matters — `isSyncing` always wins, then explicit
  // failure (retry pending), then "synced" if we have a successful baseline.
  const status = (): {
    label: string;
    detail?: string;
    tone: 'idle' | 'syncing' | 'error' | 'pending';
  } => {
    const s = props.state;
    if (s.isSyncing) return { label: 'Syncing…', tone: 'syncing' };

    if (s.nextRetryAt !== null && props.now < s.nextRetryAt) {
      const seconds = Math.max(1, Math.ceil((s.nextRetryAt - props.now) / 1000));
      return {
        label: `Retrying in ${seconds}s`,
        detail: s.lastErrorMessage ?? undefined,
        tone: 'error',
      };
    }

    if (s.pendingModTime !== null) {
      // Debounce window — change detected but still settling.
      return { label: 'Pending sync…', tone: 'pending' };
    }

    if (s.lastSyncedAt !== null) {
      return {
        label: `Synced ${formatRelativeShort(props.now - s.lastSyncedAt)}`,
        tone: 'idle',
      };
    }

    return { label: 'Linked — no edits yet', tone: 'idle' };
  };

  const toneStyles: Record<string, string> = {
    idle: 'border-accent-green/20 bg-accent-green/5 text-text-secondary',
    pending: 'border-accent-blue/30 bg-accent-blue/10 text-text-secondary',
    syncing: 'border-accent-blue/40 bg-accent-blue/10 text-accent-blue',
    error: 'border-accent-orange/40 bg-accent-orange/10 text-accent-orange',
  };

  return (
    <div class={`px-3 py-2 rounded-md border text-xs flex items-start gap-2 ${toneStyles[status().tone]}`}>
      <svg class="w-4 h-4 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
        />
      </svg>
      <div class="min-w-0 flex-1">
        <div class="font-medium">
          {status().label}
          <span class="text-text-muted font-normal"> · linked to Editor (this device)</span>
        </div>
        <Show when={status().detail}>
          <div class="text-[11px] text-text-muted mt-0.5 truncate">{status().detail}</div>
        </Show>
      </div>
    </div>
  );
}

function formatRelativeShort(deltaMs: number): string {
  if (deltaMs < 5_000) return 'just now';
  const sec = Math.floor(deltaMs / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export default MyCsv;
