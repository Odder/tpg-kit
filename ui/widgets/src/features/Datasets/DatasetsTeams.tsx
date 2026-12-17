import { createEffect, createMemo, createSignal, For, Show, type StoreSetter } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { SmartInput, type SmartInputRow } from '@tpg-kit/ui';
import { EntityCard } from './EntityCard';
import { DataSourcePicker } from '../../DataSourcePicker';
import { PolygonFilter } from '../../PolygonFilter';
import { parseExcelTeams, matchTeamsToUsers, loadMatchedTeams, isValidTeamMatch, type MatchedTeamRow } from '@tpg-kit/import';
import { getColor } from '@tpg-kit/base';
import type { PolygonFilterWidgetState } from '../../PolygonFilter/PolygonFilter';
import { useServices } from '../../services';
import type { PlayerData, Team } from '@tpg-kit/geo';
import { saveWhenLanded } from './saveWhenLanded';

/**
 * The page's teams, as the analysis store exports them (the same names and signatures):
 * the tool passes the store, `roster={analysis}`.
 */
export interface TeamsRoster {
  teams: Team[];
  setTeams: StoreSetter<Team[]>;
  addTeam(team?: Team): Team;
  removeTeam(id: string): void;
  updateTeamPlayer(teamId: string, player: 'A' | 'B', data: Partial<PlayerData>): void;
  saveTeamsToStorage(): void;
}

export interface DatasetsTeamsProps {
  /** Storage key prefix for collapse state persistence */
  storageKey?: string;
  /** The page's teams (was the analysis store's). */
  roster: TeamsRoster;
  /** The page's polygon filter (was the polygon-filter store), for its PolygonFilter. */
  polygonFilter: PolygonFilterWidgetState;
}

/**
 * Self-contained component for managing team datasets.
 * Each team has two players (A and B), each with their own data source.
 *
 * The collection-level SmartInput absorbs the old "Import from Excel" card:
 * paste team rows (two names per row) and every matched pair becomes a team
 * with both datasets loaded. Add/remove/update via the analysis store.
 */
export function DatasetsTeams(props: DatasetsTeamsProps) {
  const { teams, setTeams, addTeam, removeTeam, updateTeamPlayer, saveTeamsToStorage } = props.roster;
  const {
    sources: { fetchUserList, fetchUserPoints },
  } = useServices();
  // What pasted team rows are matched against (@tpg-kit/import's PlayerSource).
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
    const newTeam = addTeam();
    setExpandedCards((prev) => {
      const next = new Set(prev);
      next.add(newTeam.id);
      return next;
    });
  };

  const handleRemove = (id: string) => {
    removeTeam(id);
    setExpandedCards((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const getTeamSummary = (team: Team) => {
    const countA = team.playerA.points.length;
    const countB = team.playerB.points.length;
    if (countA === 0 && countB === 0) return '';
    return `${countA} × ${countB}`;
  };

  const totalCombinations = () => {
    return teams.reduce((sum, t) => {
      return sum + t.playerA.points.length * t.playerB.points.length;
    }, 0);
  };

  const totalPoints = () => teams.reduce((sum, t) => sum + t.playerA.points.length + t.playerB.points.length, 0);

  // ================= smart input: paste team rows =================

  const [raw, setRaw] = createSignal('');
  // The matching waits on a timer (a debounce) and a request, both outside Solid: an effect starts
  // them, and only their answer is written. What shows meanwhile is read off the pasted text, in the
  // flush it changes: the last matches stay listed while the next are worked out, none are once the
  // field is empty, and the matching is on until the text asked about is the one answered. The
  // question is a new object for every change of the text, so the same rows pasted again ask again.
  //
  // An answer lands only while its question is still the one asked: the next question (or the card
  // going away) overtakes it, and what it found is dropped. So the newest rows' matches are the ones
  // listed, and the matching goes off when they arrive, whatever order the requests answer in.
  const rowsQuery = createMemo(() => ({ text: raw() }));
  const [rowMatches, setRowMatches] = createSignal<MatchedTeamRow[]>((last = []) => (!raw().trim() && last.length > 0 ? [] : last));
  const [rowsMatched, setRowsMatched] = createSignal<unknown>(null);
  const matching = () => !!raw().trim() && rowsMatched() !== rowsQuery();
  const [importing, setImporting] = createSignal(false);

  createEffect(rowsQuery, (query) => {
    if (!query.text.trim()) return;
    let overtaken = false;
    const timer = setTimeout(async () => {
      let matches: MatchedTeamRow[] = [];
      try {
        matches = await matchTeamsToUsers(parseExcelTeams(query.text), userSource);
      } catch (e) {
        console.warn('[DatasetsTeams] team matching failed:', e);
      }
      if (overtaken) return;
      setRowMatches(matches);
      setRowsMatched(query);
    }, 300);
    return () => {
      overtaken = true;
      clearTimeout(timer);
    };
  });

  async function teamsFromMatches(startIndex: number): Promise<Team[]> {
    const valid = rowMatches().filter(isValidTeamMatch);
    const loaded = await loadMatchedTeams(valid, userSource);
    return loaded.map((l, i) => ({
      id: crypto.randomUUID(),
      name: `${(l.playerA.user.name || l.playerA.user.username).slice(0, 4)} + ${(l.playerB.user.name || l.playerB.user.username).slice(0, 4)}`,
      color: getColor(startIndex + i),
      playerA: {
        source: 'user' as const,
        name: l.playerA.user.name || l.playerA.user.username,
        discordId: l.playerA.user.discord_id,
        points: l.playerA.points,
      },
      playerB: {
        source: 'user' as const,
        name: l.playerB.user.name || l.playerB.user.username,
        discordId: l.playerB.user.discord_id,
        points: l.playerB.points,
      },
    }));
  }

  async function importTeams(replace: boolean) {
    setImporting(true);
    try {
      const newTeams = await teamsFromMatches(replace ? 0 : teams.length);
      if (replace) setTeams(() => newTeams);
      else
        setTeams((list) => {
          list.push(...newTeams);
        });
      saveWhenLanded(saveTeamsToStorage);
    } catch (e) {
      console.error('[DatasetsTeams] failed to import teams:', e);
    } finally {
      setImporting(false);
    }
  }

  const rows = (): SmartInputRow[] => {
    const out: SmartInputRow[] = [];
    const valid = rowMatches().filter(isValidTeamMatch);
    const invalid = rowMatches().filter((m) => !isValidTeamMatch(m));

    if (valid.length > 0) {
      const sub =
        invalid.length > 0
          ? `${invalid.length} row${invalid.length !== 1 ? 's' : ''} unmatched`
          : valid
              .slice(0, 3)
              .map((m) => `${m.playerAUser!.name || m.playerAUser!.username} + ${m.playerBUser!.name || m.playerBUser!.username}`)
              .join(' · ') + (valid.length > 3 ? ' · …' : '');
      out.push({
        section: 'Team rows detected',
        label: `Add ${valid.length} team${valid.length !== 1 ? 's' : ''}`,
        sub,
        run: () => void importTeams(false),
      });
      if (teams.length > 0) {
        out.push({
          section: 'Team rows detected',
          label: `Replace all with the ${valid.length} team${valid.length !== 1 ? 's' : ''}`,
          run: () => void importTeams(true),
        });
      }
      return out;
    }

    if (!raw().trim()) {
      out.push({
        section: 'More',
        label: 'Add a blank team',
        sub: 'choose both datasets manually',
        run: handleAddBlank,
      });
    }

    return out;
  };

  const hint = () => {
    if (matching() || importing()) return importing() ? 'Loading team datasets…' : 'Matching names…';
    if (raw().trim() && rowMatches().filter(isValidTeamMatch).length === 0) {
      return 'No teams matched — paste rows with two player names each (from a sheet, tab or comma separated).';
    }
    if (!raw().trim()) {
      return 'Paste team rows from a sheet — two player names per row — or add a blank team.';
    }
    return null;
  };

  return (
    <Card
      title="Teams"
      collapsible
      storageKey={`${props.storageKey || 'datasets'}_teams`}
      keepMounted
      headerRight={
        <div class="flex items-center gap-2 text-xs">
          <span class="text-text-primary">{teams.length}</span>
          <span class="text-text-muted">{teams.length === 1 ? 'team' : 'teams'}</span>
          <Show when={totalCombinations() > 0}>
            <span class="text-text-muted">·</span>
            <span class="text-accent-green">{totalCombinations().toLocaleString('en-US')}</span>
            <span class="text-text-muted">pts</span>
          </Show>
        </div>
      }
    >
      <div class="space-y-1.5">
        {/* Team Cards */}
        <For each={teams}>
          {(team) => (
            <EntityCard
              name={team.name}
              color={team.color}
              summary={getTeamSummary(team)}
              isCollapsed={!expandedCards().has(team.id)}
              onToggle={() => toggleCardCollapse(team.id)}
              onRemove={() => handleRemove(team.id)}
            >
              {/* Player A */}
              <div>
                <div class="text-xs text-accent-blue mb-1.5 font-medium">Player A</div>
                <DataSourcePicker
                  storageKey={`${props.storageKey || 'datasets'}_team_${team.id}_a`}
                  onDataLoaded={(points, source, name, discordId) => {
                    updateTeamPlayer(team.id, 'A', {
                      source,
                      name,
                      discordId,
                      points,
                    });
                  }}
                />
              </div>

              {/* Player B */}
              <div>
                <div class="text-xs text-accent-purple mb-1.5 font-medium">Player B</div>
                <DataSourcePicker
                  storageKey={`${props.storageKey || 'datasets'}_team_${team.id}_b`}
                  onDataLoaded={(points, source, name, discordId) => {
                    updateTeamPlayer(team.id, 'B', {
                      source,
                      name,
                      discordId,
                      points,
                    });
                  }}
                />
              </div>
            </EntityCard>
          )}
        </For>

        {/* Collection-level smart input — paste team rows / blank team */}
        <SmartInput placeholder="Add team — paste rows (two names each)" accent="blue" rows={rows} hint={hint} onRawText={setRaw} />

        {/* Filter on the datasets above */}
        <PolygonFilter filter={props.polygonFilter} storageKey={`${props.storageKey || 'datasets'}_teams_polygon_filter`} totalPoints={totalPoints} />
      </div>
    </Card>
  );
}
