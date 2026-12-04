// Which local source the published My CSV follows (live sync). Written by the
// My CSV page; read there and by the dataset editor to show "Live on My CSV".

export const LIVE_LINK_KEY = 'tpg_community_link';

/** An old editor file, or a dataset from the new editor. */
export interface LiveLink {
  editorFileId?: string;
  datasetId?: string;
  lastSyncedModTime: number;
}

export function loadLiveLink(): LiveLink | null {
  try {
    const raw = localStorage.getItem(LIVE_LINK_KEY);
    if (raw) return JSON.parse(raw) as LiveLink;
  } catch {}
  return null;
}

export function saveLiveLink(link: LiveLink | null): void {
  try {
    if (link) localStorage.setItem(LIVE_LINK_KEY, JSON.stringify(link));
    else localStorage.removeItem(LIVE_LINK_KEY);
  } catch {}
}
