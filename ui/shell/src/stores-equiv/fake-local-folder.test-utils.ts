// The local CSV folder, as the player-source cases see it (@tpg-kit/browser/players' local folder
// has its own tests; File System Access can't run here). Its ids and names are the real rules
// (`local:` + the file name, the name without
// `.csv`); listing and loading log what they were asked and answer from `control`.
export class LocalFolderError extends Error {
  constructor(
    public code: 'unsupported' | 'no-folder' | 'no-permission',
    message: string,
  ) {
    super(message);
    this.name = 'LocalFolderError';
  }
}

const LOCAL_ID_PREFIX = 'local:';
export function isLocalId(id: string): boolean {
  return id.startsWith(LOCAL_ID_PREFIX);
}
export function localIdToName(id: string): string {
  return id.slice(LOCAL_ID_PREFIX.length).replace(/\.csv$/i, '');
}

interface LocalPlayer {
  discord_id: string;
  name: string;
  username: string;
  pointCount: number;
}
let players: LocalPlayer[] = [];
let points: Record<string, { lat: number; lng: number; description?: string }[]> = {};
let failure: LocalFolderError['code'] | null = null;
const calls: string[] = [];

export async function listLocalPlayers(forceRefresh = false): Promise<LocalPlayer[]> {
  calls.push(`listLocalPlayers(${forceRefresh})`);
  if (failure) throw new LocalFolderError(failure, `The local folder is ${failure}.`);
  return players.map((p) => ({ ...p }));
}
export async function loadLocalPlayerPoints(id: string): Promise<{ lat: number; lng: number; description?: string }[]> {
  calls.push(`loadLocalPlayerPoints(${id})`);
  if (failure) throw new LocalFolderError(failure, `The local folder is ${failure}.`);
  return (points[id] ?? []).map((p) => ({ ...p }));
}
export function clearLocalCache(): void {
  calls.push('clearLocalCache()');
}

export const control = {
  set(next: { players?: LocalPlayer[]; points?: typeof points; failure?: LocalFolderError['code'] | null }) {
    if (next.players) players = next.players;
    if (next.points) points = next.points;
    if (next.failure !== undefined) failure = next.failure;
  },
  /** What the facade asked the folder since the last call. */
  calls(): string[] {
    return calls.splice(0);
  },
};
