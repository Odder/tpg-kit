import { createEffect, createMemo, createSignal, For, Show, type StoreSetter } from 'solid-js';
import { InternalLink } from '../../InternalLink';
import { Card } from '@tpg-kit/ui';
import { SmartInput, type SmartInputRow } from '@tpg-kit/ui';
import { EntityCard } from './EntityCard';
import { DataSourcePicker } from '../../DataSourcePicker';
import { PolygonFilter } from '../../PolygonFilter';
import type { PolygonFilterWidgetState } from '../../PolygonFilter/PolygonFilter';
import { classifyRosterPaste, searchDatasetSources } from '@tpg-kit/import';
import { parseExcelPlayers, matchPlayersToUsers, loadMatchedPlayers, isValidPlayerMatch, type MatchedPlayerRow } from '@tpg-kit/import';
import type { User } from '@tpg-kit/import';
import { parseCSV } from '@tpg-kit/import';
import { deduplicateByProximity } from '@tpg-kit/geo';
import type { CommunityCsvListEntry } from '@tpg-kit/client';
import type { EditorFile, DatasetRecentEntry } from '@tpg-kit/browser/datasets';
import { getColor } from '@tpg-kit/base';
import type { ClosestPlayer, PlayerData, Point } from '@tpg-kit/geo';
import { useServices } from '../../services';
import { saveWhenLanded } from './saveWhenLanded';

/**
 * The page's players, as the closest store exports them (the same names and signatures):
 * the tool passes the store, `roster={closest}`.
 */
export interface PlayersRoster {
  players: ClosestPlayer[];
  setPlayers: StoreSetter<ClosestPlayer[]>;
  addPlayer(player?: ClosestPlayer): ClosestPlayer;
  removePlayer(id: string): void;
  updatePlayer(playerId: string, data: Partial<PlayerData>): void;
  savePlayersToStorage(): void;
}

/**
 * The page's polygon filter: what PolygonFilter reads, and the store's applyPolygonFilter,
 * which the header's filtered count runs.
 */
export interface PlayersPolygonFilter extends PolygonFilterWidgetState {
  applyPolygonFilter(points: Point[], insideSet?: Set<string>): Point[];
}

export interface DatasetsPlayersProps {
  /** Storage key prefix for collapse state persistence */
  storageKey?: string;
  /** The page's players (was the closest store's). */
  roster: PlayersRoster;
  /** The page's polygon filter (was the polygon-filter store). */
  polygonFilter: PlayersPolygonFilter;
}

/**
 * Self-contained component for managing player datasets.
 *
 * The collection-level SmartInput absorbs every way of building a roster:
 * type a name (playerbase search — one click adds that player with their
 * dataset), paste a Discord thread (every submission becomes a player), or
 * paste a list of names, one per line (the old "Excel import"). Add/remove/
 * update and collapse state are handled internally via the closest store.
 */
export function DatasetsPlayers(props: DatasetsPlayersProps) {
  const { players, setPlayers, addPlayer, removePlayer, updatePlayer, savePlayersToStorage } = props.roster;
  const { applyPolygonFilter, polygonFilterActive } = props.polygonFilter;
  const {
    settings: { playerSource },
    auth: { accessToken },
    api: { community: communityBackend },
    sources: {
      fetchPlayers,
      fetchPlayerData,
      fetchUserList,
      fetchUserPoints,
      trackerReady,
      loadEditorFiles,
      loadEditorFilePoints,
      resolveEditorFileId,
      loadDatasetRecents,
      pushDatasetRecent,
    },
    link,
  } = useServices();
  // What a pasted name list is matched against (@tpg-kit/import's PlayerSource).
  const userSource = { fetchUserList, fetchUserPoints };
  // Track which cards are expanded (default: all collapsed)
  const [expandedCards, setExpandedCards] = createSignal<Set<string>>(new Set());

  const toggleCardCollapse = (id: string) => {
    setExpandedCards((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleAddBlank = () => {
    const newPlayer = addPlayer();
    setExpandedCards((prev) => {
      const next = new Set(prev);
      next.add(newPlayer.id);
      return next;
    });
  };

  const handleRemove = (id: string) => {
    removePlayer(id);
    setExpandedCards((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const getPlayerSummary = (player: ClosestPlayer) => {
    const count = player.data.points.length;
    return count > 0 ? `${count} pts` : '';
  };

  const totalPoints = () => players.reduce((sum, p) => sum + p.data.points.length, 0);
  const filteredPoints = createMemo(() => {
    if (!polygonFilterActive()) return totalPoints();
    return players.reduce((sum, p) => sum + applyPolygonFilter(p.data.points).length, 0);
  });

  // ================= smart input: sources =================

  const [users, setUsers] = createSignal<User[]>([]);
  const [usersLoading, setUsersLoading] = createSignal(false);
  const [community, setCommunity] = createSignal<CommunityCsvListEntry[]>([]);
  const [editorFiles, setEditorFiles] = createSignal<EditorFile[]>([]);
  const [recents, setRecents] = createSignal<DatasetRecentEntry[]>([]);

  function loadSources() {
    setEditorFiles(loadEditorFiles());
    setRecents(loadDatasetRecents());
    if (!community().length) {
      void communityBackend
        .listCsvs(accessToken())
        .then(setCommunity)
        .catch((e) => console.warn('[DatasetsPlayers] failed to load community list:', e));
    }
    if (!users().length && !usersRequested) {
      usersRequested = true;
      setUsersLoading(true);
      void fetchPlayers()
        .then(setUsers)
        .catch((e) => console.warn('[DatasetsPlayers] failed to load players:', e))
        .finally(() => {
          usersRequested = false;
          setUsersLoading(false);
        });
    }
  }
  // Whether the players are being asked for, outside Solid: a second open in the same task gets
  // here before `usersLoading` shows the first one's write.
  let usersRequested = false;

  const needsTrackerImport = () => playerSource() === 'tracker' && !trackerReady();

  const [raw, setRaw] = createSignal('');

  // What the text is (@tpg-kit/import's classifyRosterPaste): a Discord thread (usernames +
  // coordinates + image attachments), else a multi-line name list (one username per line,
  // fuzzy-matched — async), else a single-line query.
  const paste = createMemo(() => classifyRosterPaste(raw()));

  // Discord thread?
  const threadSubmissions = () => {
    const p = paste();
    return p.kind === 'thread' ? p.submissions : [];
  };

  // Multi-line name list?
  const nameLines = () => {
    const p = paste();
    return p.kind === 'names' ? p.lines : [];
  };

  // The matching waits on a timer (a debounce) and a request, both outside Solid: an effect starts
  // them, and only their answer is written. What shows meanwhile is read off the pasted names, in the
  // flush they change: the last matches stay listed while the next are worked out, none are once there
  // are no names, and the matching is on until the names asked about are the ones answered. The
  // question is the text with its lines, a new one for every change of the text.
  //
  // An answer lands only while its question is still the one asked: the next question (or the card
  // going away) overtakes it, and what it found is dropped. So the newest names' matches are the ones
  // listed, and the matching goes off when they arrive, whatever order the requests answer in.
  const nameQuery = createMemo(() => ({ text: raw(), lines: nameLines() }));
  const [nameMatches, setNameMatches] = createSignal<MatchedPlayerRow[]>((last = []) => (nameLines().length === 0 && last.length > 0 ? [] : last));
  const [namesMatched, setNamesMatched] = createSignal<unknown>(null);
  const matching = () => nameLines().length > 0 && namesMatched() !== nameQuery();
  createEffect(nameQuery, (query) => {
    if (query.lines.length === 0) return;
    let overtaken = false;
    const timer = setTimeout(async () => {
      let matches: MatchedPlayerRow[] = [];
      try {
        matches = await matchPlayersToUsers(parseExcelPlayers(query.text), userSource);
      } catch (e) {
        console.warn('[DatasetsPlayers] name matching failed:', e);
      }
      if (overtaken) return;
      setNameMatches(matches);
      setNamesMatched(query);
    }, 300);
    return () => {
      overtaken = true;
      clearTimeout(timer);
    };
  });

  // Single-line query → live search across ALL dataset sources, at parity
  // with the DataSourcePicker omnibox: playerbase, community CSVs and your
  // CSV-page files, groups ranked by best match (@tpg-kit/import's
  // searchDatasetSources). Works without a tracker import — community
  // and files don't need one.
  const isSearchQuery = () => paste().kind === 'query';

  const searchGroups = createMemo((): SmartInputRow[][] => {
    const p = paste();
    if (p.kind !== 'query') return [];
    const groups = searchDatasetSources(p.query, { players: users(), community: community(), files: editorFiles() });
    return groups.map((group): SmartInputRow[] => {
      if (group.kind === 'players') {
        return group.hits.map(({ player }) => ({
          section: 'Players',
          label: player.name || player.username,
          flagged: true,
          sub: player.pointCount ? `${player.pointCount.toLocaleString('en-US')} pts` : undefined,
          run: () => addFromSearch(player),
        }));
      }
      if (group.kind === 'community') {
        return group.hits.map(({ item: entry }) => ({
          section: 'Community',
          label: entry.display_name,
          flagged: true,
          sub: `${entry.point_count.toLocaleString('en-US')} pts · community`,
          run: () => addFromCommunity(entry.discord_id, entry.display_name),
        }));
      }
      return group.hits.map(({ item: file }) => ({
        section: 'Your CSV files',
        label: file.name,
        sub: `${file.pointCount.toLocaleString('en-US')} pts`,
        run: () => void addFromFile(file),
      }));
    });
  });

  // ================= smart input: actions =================

  function playersFromSubmissions(startIndex: number) {
    return threadSubmissions().map((s, i) => ({
      id: crypto.randomUUID(),
      name: s.username.slice(0, 8),
      color: getColor(startIndex + i),
      data: {
        source: 'csv' as const,
        name: s.username,
        points: [{ lat: s.coordinate.lat, lng: s.coordinate.lng }],
      },
    }));
  }

  async function playersFromMatches(startIndex: number) {
    const valid = nameMatches().filter(isValidPlayerMatch);
    const loaded = await loadMatchedPlayers(valid, userSource);
    return loaded.map((l, i) => ({
      id: crypto.randomUUID(),
      name: (l.user.name || l.user.username).slice(0, 8),
      color: getColor(startIndex + i),
      data: {
        source: 'user' as const,
        name: l.user.name || l.user.username,
        discordId: l.user.discord_id,
        points: l.points,
      },
    }));
  }

  function replaceRoster(newPlayers: ClosestPlayer[]) {
    setPlayers(() => newPlayers);
    saveWhenLanded(savePlayersToStorage);
  }

  function appendRoster(newPlayers: ClosestPlayer[]) {
    setPlayers((list) => {
      list.push(...newPlayers);
    });
    saveWhenLanded(savePlayersToStorage);
  }

  /** New player entity with its dataset loading in the background. */
  function addLoadingEntity(displayName: string, data: Partial<ClosestPlayer['data']>) {
    return addPlayer({
      id: crypto.randomUUID(),
      name: displayName.slice(0, 8),
      color: getColor(players.length),
      data: { source: null, name: displayName, points: [], ...data },
    });
  }

  function addFromSearch(user: User) {
    const displayName = user.name || user.username;
    const entity = addLoadingEntity(displayName, { source: 'user', discordId: user.discord_id });
    pushDatasetRecent({ kind: 'player', id: user.discord_id, name: displayName });
    void (async () => {
      try {
        const data = await fetchPlayerData(user.discord_id);
        updatePlayer(entity.id, { points: data.points });
      } catch (e) {
        console.warn('[DatasetsPlayers] failed to load player points:', e);
      }
    })();
  }

  function addFromCommunity(communityId: string, displayName: string) {
    const entity = addLoadingEntity(displayName, { source: 'community', communityId });
    pushDatasetRecent({ kind: 'community', id: communityId, name: displayName });
    void (async () => {
      try {
        const csv = await communityBackend.getCsv(communityId, accessToken());
        if (csv) updatePlayer(entity.id, { points: deduplicateByProximity(parseCSV(csv)) });
      } catch (e) {
        console.warn('[DatasetsPlayers] failed to load community CSV:', e);
      }
    })();
  }

  async function addFromFile(file: EditorFile) {
    const points = await loadEditorFilePoints(file.id);
    if (!points) return;
    addPlayer({
      id: crypto.randomUUID(),
      name: file.name.replace(/\.csv$/i, '').slice(0, 8),
      color: getColor(players.length),
      data: { source: 'csv', name: file.name, points: deduplicateByProximity(points) },
    });
    pushDatasetRecent({ kind: 'file', id: file.id, name: file.name });
  }

  function addFromRecent(entry: DatasetRecentEntry) {
    if (entry.kind === 'player') {
      addFromSearch({ discord_id: entry.id, name: entry.name, username: entry.name, pointCount: 0 });
    } else if (entry.kind === 'community') {
      addFromCommunity(entry.id, entry.name);
    } else {
      const file = editorFiles().find((f) => f.id === resolveEditorFileId(entry.id));
      if (file) void addFromFile(file);
    }
  }

  const rows = (): SmartInputRow[] => {
    const out: SmartInputRow[] = [];

    const thread = threadSubmissions();
    if (thread.length > 0) {
      const preview =
        thread
          .slice(0, 4)
          .map((s) => s.username)
          .join(', ') + (thread.length > 4 ? ', …' : '');
      out.push({
        section: 'Discord thread detected',
        label: `Add ${thread.length} player${thread.length !== 1 ? 's' : ''} from thread`,
        sub: preview,
        run: () => appendRoster(playersFromSubmissions(players.length)),
      });
      if (players.length > 0) {
        out.push({
          section: 'Discord thread detected',
          label: `Replace roster with the ${thread.length} player${thread.length !== 1 ? 's' : ''}`,
          run: () => replaceRoster(playersFromSubmissions(0)),
        });
      }
      return out;
    }

    if (nameLines().length > 0) {
      const valid = nameMatches().filter(isValidPlayerMatch);
      const missing = nameMatches().filter((m) => !isValidPlayerMatch(m));
      if (valid.length > 0) {
        const sub =
          missing.length > 0
            ? `no match for: ${missing
                .slice(0, 3)
                .map((m) => m.playerName)
                .join(', ')}${missing.length > 3 ? ', …' : ''}`
            : valid
                .slice(0, 4)
                .map((m) => m.playerUser!.name || m.playerUser!.username)
                .join(', ') + (valid.length > 4 ? ', …' : '');
        out.push({
          section: 'Name list detected',
          label: `Add ${valid.length} matched player${valid.length !== 1 ? 's' : ''}`,
          sub,
          run: () => void playersFromMatches(players.length).then(appendRoster),
        });
        if (players.length > 0) {
          out.push({
            section: 'Name list detected',
            label: `Replace roster with the ${valid.length} player${valid.length !== 1 ? 's' : ''}`,
            run: () => void playersFromMatches(0).then(replaceRoster),
          });
        }
      }
      return out;
    }

    if (isSearchQuery()) {
      for (const rows of searchGroups()) out.push(...rows);
      return out;
    }

    if (!raw().trim()) {
      const files = editorFiles();
      for (const entry of recents()) {
        if (entry.kind === 'file' && !files.some((f) => f.id === resolveEditorFileId(entry.id))) continue;
        out.push({
          section: 'Recent',
          label: entry.name,
          flagged: true,
          sub: entry.kind === 'player' ? 'player' : entry.kind === 'community' ? 'community' : 'CSV file',
          run: () => addFromRecent(entry),
        });
      }
      out.push({
        section: 'More',
        label: 'Add a blank player',
        sub: 'choose their dataset manually',
        run: handleAddBlank,
      });
    }

    return out;
  };

  const hint = () => {
    if (usersLoading() || matching()) return 'Loading…';
    if (raw().trim() && rows().length === 0) {
      if (nameLines().length > 0) return 'No names matched the playerbase.';
      if (needsTrackerImport() && users().length === 0) {
        return (
          <span>
            Nothing found — community datasets and your CSV files are searchable, but the playerbase needs a{' '}
            <InternalLink href={link('tracker:settings')} class="text-accent-purple hover:underline">
              tracker import
            </InternalLink>
            .
          </span>
        );
      }
      return 'No matches — or paste a Discord thread / a list of names (one per line).';
    }
    if (!raw().trim()) {
      return 'Search players, community datasets & your CSV files — or paste a Discord thread / name list.';
    }
    return null;
  };

  return (
    <Card
      title="Players"
      collapsible
      storageKey={`${props.storageKey || 'datasets'}_players`}
      keepMounted
      headerRight={
        <div class="flex items-center gap-2 text-xs">
          <span class="text-text-primary">{players.length}</span>
          <span class="text-text-muted">{players.length === 1 ? 'player' : 'players'}</span>
          <Show when={totalPoints() > 0}>
            <span class="text-text-muted">·</span>
            <span class="text-accent-orange">
              <Show when={polygonFilterActive()} fallback={totalPoints().toLocaleString('en-US')}>
                {filteredPoints().toLocaleString('en-US')}/{totalPoints().toLocaleString('en-US')}
              </Show>
            </span>
            <span class="text-text-muted">pts</span>
          </Show>
        </div>
      }
    >
      <div class="space-y-1.5">
        {/* Player Cards */}
        <For each={players}>
          {(player) => (
            <EntityCard
              name={player.name}
              color={player.color}
              summary={getPlayerSummary(player)}
              isCollapsed={!expandedCards().has(player.id)}
              onToggle={() => toggleCardCollapse(player.id)}
              onRemove={() => handleRemove(player.id)}
            >
              <DataSourcePicker
                storageKey={`${props.storageKey || 'datasets'}_player_${player.id}`}
                onDataLoaded={(points, source, name, discordId) => {
                  updatePlayer(player.id, {
                    source,
                    name,
                    discordId,
                    points,
                  });
                }}
              />
            </EntityCard>
          )}
        </For>

        {/* Collection-level smart input — search / thread paste / name list */}
        <SmartInput
          placeholder="Add player — search, or paste a thread / name list"
          accent="orange"
          rows={rows}
          hint={hint}
          onRawText={setRaw}
          onOpen={loadSources}
        />

        {/* Filter on the datasets above */}
        <PolygonFilter
          filter={props.polygonFilter}
          storageKey={`${props.storageKey || 'datasets'}_players_polygon_filter`}
          totalPoints={totalPoints}
          filteredPoints={filteredPoints}
        />
      </div>
    </Card>
  );
}
