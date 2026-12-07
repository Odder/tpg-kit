import type { JSX } from '@solidjs/web';
import { createContext, createMemo, createSignal, For, Show, type StoreSetter, untrack, useContext } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Card } from '@tpg-kit/ui';
import { DataSourcePicker } from '../../DataSourcePicker';
import {
  parseExcelGroups,
  matchGroupsToUsers,
  loadMatchedGroups,
  isValidGroupMember,
  type MatchedGroupRow,
} from '@tpg-kit/import';
import { fuzzySearchUsers } from '@tpg-kit/import';
import { useServices } from '../../services';
import { getColor } from '@tpg-kit/base';
import type { ClosestGroup, ClosestGroupMember, PlayerData } from '@tpg-kit/geo';
import { saveWhenLanded } from './saveWhenLanded';

/**
 * The page's groups, as the closest store exports them (the same names and signatures):
 * the tool passes the store, `roster={closest}`.
 */
export interface GroupsRoster {
  groups: ClosestGroup[];
  setGroups: StoreSetter<ClosestGroup[]>;
  addGroup(group?: ClosestGroup): ClosestGroup;
  removeGroup(id: string): void;
  renameGroup(id: string, name: string): void;
  addMemberToGroup(groupId: string, member?: ClosestGroupMember): ClosestGroupMember;
  removeMemberFromGroup(groupId: string, memberId: string): void;
  toggleMemberEnabled(groupId: string, memberId: string): void;
  renameMember(groupId: string, memberId: string, name: string): void;
  updateMemberData(groupId: string, memberId: string, data: Partial<PlayerData>): void;
  reassignGroupColors(): void;
  saveGroupsToStorage(): void;
}

/** The roster, handed to GroupRow, MemberRow and AddMemberInline through context (so it stays off their props). */
const RosterContext = createContext<GroupsRoster>();

export interface TeamManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The page's groups (was the closest store's). */
  roster: GroupsRoster;
}

export function TeamManagementModal(props: TeamManagementModalProps) {
  const { groups, setGroups, addGroup, reassignGroupColors, saveGroupsToStorage } = props.roster;
  const {
    sources: { fetchUserList, fetchUserPoints },
  } = useServices();
  // What a pasted sheet's names are matched against (@tpg-kit/import's PlayerSource).
  const userSource = { fetchUserList, fetchUserPoints };
  const [excelText, setExcelText] = createSignal('');
  const [excelMatches, setExcelMatches] = createSignal<MatchedGroupRow[]>([]);
  const [excelLoading, setExcelLoading] = createSignal(false);
  const [importing, setImporting] = createSignal(false);
  // Default to rows-are-teams: each row is a team, each column a member.
  const [transpose, setTranspose] = createSignal(false);

  const parseAndMatch = async (text: string, isTransposed: boolean) => {
    if (!text.trim()) {
      setExcelMatches([]);
      return;
    }
    setExcelLoading(true);
    try {
      const parsed = parseExcelGroups(text, isTransposed);
      const matches = await matchGroupsToUsers(parsed, userSource);
      setExcelMatches(matches);
    } catch (e) {
      console.error('Failed to match groups:', e);
      setExcelMatches([]);
    } finally {
      setExcelLoading(false);
    }
  };

  const handleExcelChange = async (text: string) => {
    setExcelText(text);
    await parseAndMatch(text, transpose());
  };

  const handleTransposeToggle = async () => {
    const next = !transpose();
    setTranspose(next);
    await parseAndMatch(excelText(), next);
  };

  const validMatchCount = createMemo(() =>
    excelMatches().reduce(
      (sum, g) => sum + g.members.filter(isValidGroupMember).length,
      0,
    ),
  );

  const handleImport = async () => {
    const matches = excelMatches();
    if (matches.length === 0) return;

    setImporting(true);
    try {
      const loaded = await loadMatchedGroups(matches, userSource);

      const newGroups: ClosestGroup[] = loaded.map((g, i) => ({
        id: crypto.randomUUID(),
        name: `Team ${i + 1}`,
        color: getColor(i),
        members: g.members.map(m => ({
          id: crypto.randomUUID(),
          name: (m.user.name || m.user.username).slice(0, 12),
          enabled: true,
          data: {
            source: 'user' as const,
            name: m.user.name || m.user.username,
            discordId: m.user.discord_id,
            points: m.points,
          },
        })),
      }));

      setGroups(() => newGroups);
      reassignGroupColors();
      saveWhenLanded(saveGroupsToStorage);

      setExcelText('');
      setExcelMatches([]);
    } catch (e) {
      console.error('Failed to import groups:', e);
    } finally {
      setImporting(false);
    }
  };

  return (
    <RosterContext value={props.roster}>
    <Modal isOpen={props.isOpen} onClose={props.onClose} title="Manage Teams" size="lg">
      <div class="p-4 md:p-6 space-y-4 max-h-[calc(95vh-4rem)] overflow-y-auto">
        {/* Excel Import */}
        <ImportCard>
          <div class="space-y-3">
            <p class="text-xs text-text-muted">
              <Show
                when={transpose()}
                fallback={
                  <>
                    Paste rows from Excel where each <span class="text-text-secondary">row</span> is a team and each <span class="text-text-secondary">column</span> is a member.
                    Example: row 1 is Team 1, row 2 is Team 2.
                  </>
                }
              >
                Paste rows from Excel where each <span class="text-text-secondary">column</span> is a team and each <span class="text-text-secondary">row</span> is a member.
                Example: copy two columns where column A is Team 1 and column B is Team 2.
              </Show>
            </p>

            <div class="flex items-center justify-between gap-2 rounded border border-white/10 bg-bg-tertiary/30 px-3 py-2">
              <div class="text-xs">
                <div class="font-medium text-text-primary">
                  {transpose() ? 'Columns are teams' : 'Rows are teams'}
                </div>
                <div class="text-text-muted">
                  {transpose() ? 'Members run down each column' : 'Members run across each row'}
                </div>
              </div>
              <button
                class={`flex-shrink-0 w-9 h-5 rounded-full transition-colors relative ${
                  transpose() ? 'bg-accent-orange/60' : 'bg-white/15'
                }`}
                onClick={handleTransposeToggle}
                title="Toggle whether teams are columns or rows"
              >
                <div
                  class={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${
                    transpose() ? 'left-4' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            <textarea
              value={excelText()}
              onInput={e => handleExcelChange(e.currentTarget.value)}
              placeholder={'Player A\tPlayer C\nPlayer B\tPlayer D'}
              rows={6}
              class="w-full px-3 py-2 text-xs font-mono bg-bg-primary border border-white/10 rounded resize-y focus:outline-none focus:border-accent-orange/50"
            />

            <Show when={excelLoading()}>
              <div class="flex items-center gap-2 text-xs text-text-muted">
                <div class="w-3 h-3 border-2 border-accent-orange border-t-transparent rounded-full animate-spin" />
                Matching players...
              </div>
            </Show>

            <Show when={!excelLoading() && excelMatches().length > 0}>
              <div class="text-xs">
                <div class="font-medium text-text-primary mb-2">
                  Preview: {excelMatches().length} teams, {validMatchCount()} matched players
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  <For each={excelMatches()}>
                    {(group, i) => (
                      <div class="p-2 rounded border border-white/10 bg-bg-tertiary/30">
                        <div
                          class="font-medium text-xs mb-1"
                          style={{ color: getColor(i()) }}
                        >
                          Team {i() + 1}
                        </div>
                        <For each={group.members}>
                          {member => (
                            <div
                              class={`truncate ${
                                member.user
                                  ? 'text-text-secondary'
                                  : 'text-accent-red line-through'
                              }`}
                            >
                              {member.user ? '\u2713' : '\u2717'} {member.name}
                              <Show when={member.user && member.user.name && member.user.name !== member.name}>
                                <span class="text-text-muted"> ({member.user!.name})</span>
                              </Show>
                            </div>
                          )}
                        </For>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            </Show>

            <button
              class={`w-full flex items-center justify-center gap-2 px-4 py-2 rounded font-medium text-sm transition-all ${
                excelMatches().length > 0 && validMatchCount() > 0 && !importing()
                  ? 'bg-accent-green/20 text-accent-green hover:bg-accent-green/30 border border-accent-green/30'
                  : 'bg-white/5 text-text-muted border border-white/10 cursor-not-allowed'
              }`}
              onClick={handleImport}
              disabled={excelMatches().length === 0 || validMatchCount() === 0 || importing()}
            >
              <Show when={importing()}>
                <div class="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
              </Show>
              {importing()
                ? 'Loading player data...'
                : excelMatches().length > 0
                  ? `Import ${excelMatches().length} Teams (replaces current)`
                  : 'Import Teams'}
            </button>
          </div>
        </ImportCard>

        {/* Current Groups */}
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold text-text-primary">
              Current Teams
              <Show when={groups.length > 0}>
                <span class="text-text-muted font-normal"> ({groups.length})</span>
              </Show>
            </h3>
          </div>

          <Show
            when={groups.length > 0}
            fallback={
              <div class="text-xs text-text-muted text-center py-6 border border-dashed border-white/10 rounded">
                No teams yet — paste from Excel above, or add one manually below.
              </div>
            }
          >
            <For each={groups}>{group => <GroupRow group={group} />}</For>
          </Show>

          <button
            class="w-full py-2.5 px-4 rounded-lg border-2 border-dashed border-white/20
                   text-text-secondary hover:text-text-primary hover:border-accent-orange/50
                   hover:bg-accent-orange/5 transition-all text-sm font-medium"
            onClick={() => addGroup()}
          >
            + Add Empty Team
          </button>
        </div>
      </div>
    </Modal>
    </RosterContext>
  );
}

// ============================================================================
// ImportCard — the "Import from Excel" card, folded when the modal opens over teams
// ============================================================================

/**
 * The sheet import's card. Modal makes its content at each opening, so this runs then: the card
 * starts folded when there are teams as the modal opens, and open when there are none (unless its
 * header was clicked before: Card remembers that under its storage key).
 */
function ImportCard(props: { children: JSX.Element }) {
  const { groups } = useContext(RosterContext);
  // Read once, on purpose, and here, where the card is made: Card follows `defaultCollapsed` after
  // it mounts, and this card must stay open when its own import lands and the first teams appear.
  const startsFolded = untrack(() => groups.length > 0);
  return (
    <Card title="Import from Excel" collapsible defaultCollapsed={startsFolded} storageKey="closest_group_import" keepMounted>
      {props.children}
    </Card>
  );
}

// ============================================================================
// GroupRow — a collapsible card per group with member management
// ============================================================================

function GroupRow(props: { group: ClosestGroup }) {
  const { removeGroup, renameGroup } = useContext(RosterContext);
  const [collapsed, setCollapsed] = createSignal(false);
  const [editing, setEditing] = createSignal(false);
  const [draftName, setDraftName] = createSignal(() => props.group.name);

  const enabledCount = () => props.group.members.filter(m => m.enabled).length;
  const totalPoints = () =>
    props.group.members.reduce((sum, m) => sum + m.data.points.length, 0);

  const commitName = () => {
    const name = draftName().trim();
    if (name && name !== props.group.name) {
      renameGroup(props.group.id, name);
    } else {
      setDraftName(props.group.name);
    }
    setEditing(false);
  };

  return (
    <div
      class="rounded-lg border-l-4 bg-bg-tertiary/30 overflow-hidden"
      style={{ 'border-left-color': props.group.color }}
    >
      {/* Header */}
      <div class="flex items-center gap-2 px-3 py-2">
        <button
          class="text-text-muted hover:text-text-primary"
          onClick={() => setCollapsed(c => !c)}
          title={collapsed() ? 'Expand' : 'Collapse'}
        >
          <svg
            class={`w-4 h-4 transition-transform ${collapsed() ? '' : 'rotate-90'}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
          </svg>
        </button>

        <div
          class="w-3 h-3 rounded-full flex-shrink-0"
          style={{ background: props.group.color }}
        />

        <Show
          when={editing()}
          fallback={
            <span
              class="flex-1 text-sm font-medium text-text-primary truncate cursor-text"
              onDblClick={() => {
                setDraftName(props.group.name);
                setEditing(true);
              }}
              title="Double-click to rename"
            >
              {props.group.name}
            </span>
          }
        >
          <input
            type="text"
            value={draftName()}
            onInput={e => setDraftName(e.currentTarget.value)}
            onBlur={commitName}
            onKeyDown={e => {
              if (e.key === 'Enter') commitName();
              if (e.key === 'Escape') {
                setDraftName(props.group.name);
                setEditing(false);
              }
            }}
            class="flex-1 min-w-0 px-2 py-0.5 text-sm bg-bg-primary border border-white/20 rounded focus:outline-none focus:border-accent-orange/50"
            autofocus
          />
        </Show>

        <span class="text-xs text-text-muted whitespace-nowrap">
          {enabledCount()}/{props.group.members.length} active
          <Show when={totalPoints() > 0}>
            <span class="text-text-muted"> · </span>
            <span class="text-accent-orange">{totalPoints().toLocaleString()}</span> pts
          </Show>
        </span>

        <button
          class="p-1 rounded text-text-muted hover:text-accent-red hover:bg-accent-red/10 transition-colors"
          onClick={() => removeGroup(props.group.id)}
          title="Remove team"
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Body */}
      <Show when={!collapsed()}>
        <div class="px-3 pb-3 space-y-1.5 border-t border-white/5 pt-2">
          <Show
            when={props.group.members.length > 0}
            fallback={
              <div class="text-xs text-text-muted italic py-1">No members yet.</div>
            }
          >
            <For each={props.group.members}>
              {member => <MemberRow groupId={props.group.id} member={member} />}
            </For>
          </Show>

          <AddMemberInline groupId={props.group.id} />
        </div>
      </Show>
    </div>
  );
}

// ============================================================================
// MemberRow — collapsible member with toggle, rename, remove, data source picker
// ============================================================================

function MemberRow(props: { groupId: string; member: ClosestGroupMember }) {
  const { removeMemberFromGroup, toggleMemberEnabled, renameMember, updateMemberData } = useContext(RosterContext);
  const [editing, setEditing] = createSignal(false);
  const [expanded, setExpanded] = createSignal(false);
  const [draftName, setDraftName] = createSignal(() => props.member.name);

  const commitName = () => {
    const name = draftName().trim();
    if (name && name !== props.member.name) {
      renameMember(props.groupId, props.member.id, name);
    } else {
      setDraftName(props.member.name);
    }
    setEditing(false);
  };

  const isDisabled = () => !props.member.enabled;
  const pointCount = () => props.member.data.points.length;

  const sourceLabel = () => {
    const data = props.member.data;
    if (!data.source || data.points.length === 0) return null;
    switch (data.source) {
      case 'user':
        return `Player · ${data.name}`;
      case 'csv':
        return `CSV · ${data.name}`;
      case 'community':
        return `Community · ${data.name}`;
      default:
        return data.name;
    }
  };

  return (
    <div
      class={`rounded transition-colors overflow-hidden ${
        isDisabled()
          ? 'bg-accent-red/5 border border-accent-red/20'
          : 'bg-white/5 border border-white/10'
      }`}
    >
      {/* Header row */}
      <div class={`flex items-center gap-2 px-2 py-1.5 ${isDisabled() ? 'opacity-60' : ''}`}>
        {/* Expand toggle */}
        <button
          class="text-text-muted hover:text-text-primary flex-shrink-0"
          onClick={() => setExpanded(e => !e)}
          title={expanded() ? 'Collapse' : 'Expand to change data source'}
        >
          <svg
            class={`w-3.5 h-3.5 transition-transform ${expanded() ? 'rotate-90' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
          </svg>
        </button>

        {/* Enable toggle */}
        <button
          class={`flex-shrink-0 w-8 h-4 rounded-full transition-colors relative ${
            props.member.enabled ? 'bg-accent-green/60' : 'bg-accent-red/40'
          }`}
          onClick={() => toggleMemberEnabled(props.groupId, props.member.id)}
          title={props.member.enabled ? 'Click to disable' : 'Click to enable'}
        >
          <div
            class={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${
              props.member.enabled ? 'left-4' : 'left-0.5'
            }`}
          />
        </button>

        {/* Name (rename on dbl click) */}
        <Show
          when={editing()}
          fallback={
            <span
              class={`flex-1 text-xs truncate cursor-text ${
                isDisabled() ? 'line-through text-accent-red/80' : 'text-text-primary'
              }`}
              onDblClick={() => {
                setDraftName(props.member.name);
                setEditing(true);
              }}
              title="Double-click to rename"
            >
              {props.member.name || <span class="italic text-text-muted">(unnamed)</span>}
            </span>
          }
        >
          <input
            type="text"
            value={draftName()}
            onInput={e => setDraftName(e.currentTarget.value)}
            onBlur={commitName}
            onKeyDown={e => {
              if (e.key === 'Enter') commitName();
              if (e.key === 'Escape') {
                setDraftName(props.member.name);
                setEditing(false);
              }
            }}
            class="flex-1 min-w-0 px-2 py-0.5 text-xs bg-bg-primary border border-white/20 rounded focus:outline-none focus:border-accent-orange/50"
            autofocus
          />
        </Show>

        <span
          class={`text-[10px] whitespace-nowrap ${
            isDisabled() ? 'text-accent-red/70' : 'text-text-muted'
          }`}
        >
          {pointCount() > 0 ? `${pointCount()} pts` : 'no data'}
        </span>

        <button
          class="p-0.5 rounded text-text-muted hover:text-accent-red hover:bg-accent-red/10 transition-colors"
          onClick={() => removeMemberFromGroup(props.groupId, props.member.id)}
          title="Remove member"
        >
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Expanded body — data source picker */}
      <Show when={expanded()}>
        <div class="px-3 pb-3 pt-2 border-t border-white/5 space-y-2">
          <Show when={sourceLabel()}>
            <div class="text-[10px] text-text-muted">
              Current: <span class="text-text-secondary">{sourceLabel()}</span>
            </div>
          </Show>

          <DataSourcePicker
            storageKey={`closest_group_member_${props.member.id}`}
            onDataLoaded={(points, source, name, discordId) => {
              // Preserve the member's display label — only overwrite the underlying data
              updateMemberData(props.groupId, props.member.id, {
                source,
                name,
                discordId,
                points,
              });
            }}
          />
        </div>
      </Show>
    </div>
  );
}

// ============================================================================
// AddMemberInline — text input that fuzzy-matches a player on Enter
// ============================================================================

function AddMemberInline(props: { groupId: string }) {
  const { addMemberToGroup, updateMemberData } = useContext(RosterContext);
  const {
    sources: { fetchUserList, fetchUserPoints },
  } = useServices();
  const [value, setValue] = createSignal('');
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const handleAdd = async () => {
    const name = value().trim();
    if (!name || loading()) return;

    setLoading(true);
    setError(null);
    try {
      const users = await fetchUserList();
      const matches = fuzzySearchUsers(name, users, 1);
      if (matches.length === 0) {
        // No match — still add them with an empty dataset so the user can correct it.
        addMemberToGroup(props.groupId, {
          id: crypto.randomUUID(),
          name,
          enabled: true,
          data: { source: null, name, points: [] },
        });
        setError('No match found — added as empty entry.');
      } else {
        const user = matches[0];
        const points = await fetchUserPoints(user.discord_id);
        const member = addMemberToGroup(props.groupId, {
          id: crypto.randomUUID(),
          name: (user.name || user.username).slice(0, 12),
          enabled: true,
          data: {
            source: 'user' as const,
            name: user.name || user.username,
            discordId: user.discord_id,
            points,
          },
        });
        // Ensure data is persisted after addMember/points update
        updateMemberData(props.groupId, member.id, { points });
      }
      setValue('');
    } catch (e) {
      console.error('Failed to add member:', e);
      setError('Failed to load player.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div class="space-y-1 pt-1">
      <div class="flex items-center gap-2">
        <input
          type="text"
          value={value()}
          onInput={e => setValue(e.currentTarget.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder="Add member by username..."
          disabled={loading()}
          class="flex-1 min-w-0 px-2 py-1 text-xs bg-bg-primary border border-white/10 rounded focus:outline-none focus:border-accent-orange/50 disabled:opacity-50"
        />
        <button
          class="px-3 py-1 rounded text-xs font-medium bg-accent-orange/20 text-accent-orange hover:bg-accent-orange/30 disabled:opacity-50 disabled:cursor-not-allowed"
          disabled={!value().trim() || loading()}
          onClick={handleAdd}
        >
          <Show when={loading()} fallback="Add">
            <div class="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" />
          </Show>
        </button>
      </div>
      <Show when={error()}>
        <div class="text-[10px] text-accent-red">{error()}</div>
      </Show>
    </div>
  );
}
