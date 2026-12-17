import { Portal } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, Match, onSettled, Show, Switch } from 'solid-js';
import { InternalLink } from '../InternalLink';
import { fuzzySearchPlayers, type User } from '@tpg-kit/import';
import { LocalFolderError } from '@tpg-kit/browser/players';
import type { CommunityCsvListEntry } from '@tpg-kit/client';
import { useServices } from '../services';
import { listKey, PICKER_KEYS } from '@tpg-kit/base';

export interface UserSearchProps {
  /** Called when a player is selected. */
  onSelect: (user: User) => void;
  /** Placeholder text for the input */
  placeholder?: string;
  /** Initial search query value */
  initialQuery?: string;
  /** Auto-focus the input on mount */
  autofocus?: boolean;
  /** Additional class names for the input */
  inputClass?: string;
  /**
   * Optional list of community-uploaded CSVs to merge into the search
   * results. If provided, players who have uploaded a CSV show their
   * community CSV as a second pickable row right under their player row,
   * styled with a green accent. Community CSVs whose uploader has no
   * player entry fall in at the bottom of the list.
   */
  communityEntries?: CommunityCsvListEntry[];
  /** Called when a community CSV result is selected. */
  onSelectCommunity?: (entry: CommunityCsvListEntry) => void;
}

/** Internal result row — either a player or a community CSV. */
type SearchResult = { kind: 'user'; user: User; hasCommunityBelow: boolean } | { kind: 'community'; entry: CommunityCsvListEntry; linkedToUser: boolean };
/** A result's player, or null when it's a community CSV; and the community CSV's result, or null when it's a player. */
const userOf = (r: SearchResult) => (r.kind === 'user' ? r.user : null);
const communityOf = (r: SearchResult) => (r.kind === 'community' ? r : null);

export function UserSearch(props: UserSearchProps) {
  const {
    settings: { playerSource },
    sources: { fetchPlayers, trackerReady },
    link,
  } = useServices();
  const [users, setUsers] = createSignal<User[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  // Seeded from the initial query: it follows that prop until something is typed or picked.
  const [searchQuery, setSearchQuery] = createSignal(() => props.initialQuery ?? '');
  const [dropdownOpen, setDropdownOpen] = createSignal(false);
  const [highlightIndex, setHighlightIndex] = createSignal(-1);
  const [dropdownPosition, setDropdownPosition] = createSignal({ top: 0, left: 0, width: 0 });

  let searchInputRef: HTMLInputElement | undefined;
  let dropdownRef: HTMLDivElement | undefined;

  // Filtered players based on search.
  const filteredUsers = () => {
    const query = searchQuery();
    const allUsers = users();
    if (!query.trim()) {
      return allUsers.slice(0, 50);
    }
    return fuzzySearchPlayers(query, allUsers, 6);
  };

  // Merged result list (players + community), interleaved so each player is
  // followed by their community CSV if a community upload's display name
  // matches. Matching is by normalized name because the local-folder and
  // tracker sources don't carry real Discord IDs.
  const norm = (s: string) => s.toLowerCase().trim();
  const results = createMemo<SearchResult[]>(() => {
    const matchedUsers = filteredUsers();
    const community = props.communityEntries ?? [];

    if (community.length === 0) {
      return matchedUsers.map((user) => ({ kind: 'user' as const, user, hasCommunityBelow: false }));
    }

    const communityByName = new Map(community.map((e) => [norm(e.display_name), e]));
    const usedCommunityIds = new Set<string>();
    const out: SearchResult[] = [];

    for (const user of matchedUsers) {
      const key = norm(user.name || user.username || '');
      const linked = key ? communityByName.get(key) : undefined;
      out.push({ kind: 'user', user, hasCommunityBelow: !!linked });
      if (linked) {
        out.push({ kind: 'community', entry: linked, linkedToUser: true });
        usedCommunityIds.add(linked.discord_id);
      }
    }

    // Community-only matches: CSVs whose display_name matches the query but
    // didn't already get attached to a player above.
    const q = searchQuery().trim().toLowerCase();
    if (q) {
      for (const entry of community) {
        if (usedCommunityIds.has(entry.discord_id)) continue;
        if (entry.display_name.toLowerCase().includes(q)) {
          out.push({ kind: 'community', entry, linkedToUser: false });
        }
      }
    }

    return out;
  });

  // The tracker source has no players until a dataset is imported — surface a
  // nudge instead of a bare "No users found" so people know where the data is.
  const needsTrackerImport = () => playerSource() === 'tracker' && !trackerReady();

  // Update dropdown position when it opens
  function updateDropdownPosition() {
    if (searchInputRef) {
      const rect = searchInputRef.getBoundingClientRect();
      setDropdownPosition({
        top: rect.bottom + 4,
        left: rect.left,
        width: rect.width,
      });
    }
  }

  onSettled(() => {
    if (props.autofocus && searchInputRef) {
      searchInputRef.focus();
    }
  });

  // Whether the players are being asked for, outside Solid: a second focus in the same task gets
  // here before `loading` shows the first one's write.
  let usersRequested = false;
  async function loadUsers() {
    if (users().length > 0 || usersRequested) return;

    usersRequested = true;
    setLoading(true);
    setLoadError(null);
    try {
      const userList = await fetchPlayers();
      setUsers(userList);
    } catch (error) {
      console.error('Failed to load users:', error);
      if (error instanceof LocalFolderError) {
        setLoadError(
          error.code === 'no-permission'
            ? 'Reconnect your local CSV folder in Settings.'
            : error.code === 'no-folder'
              ? 'Choose a local CSV folder in Settings.'
              : 'Local CSV folders need a Chromium browser (Chrome/Edge).',
        );
      } else {
        setLoadError('Failed to load players.');
      }
    } finally {
      usersRequested = false;
      setLoading(false);
    }
  }

  function selectUser(user: User) {
    setSearchQuery(user.name || user.username);
    setDropdownOpen(false);
    setHighlightIndex(-1);
    props.onSelect(user);
  }

  function selectCommunity(entry: CommunityCsvListEntry) {
    setSearchQuery(entry.display_name);
    setDropdownOpen(false);
    setHighlightIndex(-1);
    props.onSelectCommunity?.(entry);
  }

  function selectResult(result: SearchResult) {
    if (result.kind === 'user') selectUser(result.user);
    else selectCommunity(result.entry);
  }

  function handleKeyDown(e: KeyboardEvent) {
    const isOpen = dropdownOpen();

    const list = isOpen ? results() : [];

    const action = listKey(e.key, { open: isOpen, highlight: highlightIndex(), count: list.length }, PICKER_KEYS);
    if (action.kind === 'ignore') return;
    e.preventDefault();
    switch (action.kind) {
      case 'move':
        setHighlightIndex(action.highlight);
        break;
      case 'run':
        selectResult(list[action.index]);
        break;
      case 'close':
        setDropdownOpen(false);
        setHighlightIndex(-1);
        break;
    }
  }

  // Close dropdown when clicking outside
  function handleClickOutside(e: MouseEvent) {
    const target = e.target as Node;
    if (searchInputRef && !searchInputRef.contains(target) && dropdownRef && !dropdownRef.contains(target)) {
      setDropdownOpen(false);
    }
  }

  // While the dropdown is open: placed under the field, and kept there.
  createEffect(dropdownOpen, (isOpen) => {
    if (!isOpen) return;
    updateDropdownPosition();
    document.addEventListener('click', handleClickOutside);
    window.addEventListener('scroll', updateDropdownPosition, true);
    window.addEventListener('resize', updateDropdownPosition);
    return () => {
      document.removeEventListener('click', handleClickOutside);
      window.removeEventListener('scroll', updateDropdownPosition, true);
      window.removeEventListener('resize', updateDropdownPosition);
    };
  });

  return (
    <div class="relative">
      <input
        ref={searchInputRef}
        type="text"
        class={
          props.inputClass ??
          'w-full bg-bg-tertiary border border-white/10 rounded-lg px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent-blue/50'
        }
        placeholder={props.placeholder ?? 'Search users...'}
        value={searchQuery()}
        onInput={(e) => {
          setSearchQuery((e.target as HTMLInputElement).value);
          setHighlightIndex(-1);
        }}
        onFocus={() => {
          setDropdownOpen(true);
          loadUsers();
        }}
        onKeyDown={handleKeyDown}
      />

      {/* Dropdown rendered via Portal */}
      <Show when={dropdownOpen()}>
        <Portal>
          <div
            ref={dropdownRef}
            class="fixed z-[9999] bg-bg-secondary border border-white/10 rounded-lg shadow-2xl max-h-64 overflow-y-auto"
            style={{
              top: `${dropdownPosition().top}px`,
              left: `${dropdownPosition().left}px`,
              width: `${dropdownPosition().width}px`,
            }}
          >
            <Show when={loading()}>
              <div class="px-3 py-4 text-sm text-text-muted text-center">Loading users...</div>
            </Show>

            <Show when={!loading() && results().length === 0}>
              <Show when={needsTrackerImport()} fallback={<div class="px-3 py-4 text-sm text-text-muted text-center">{loadError() ?? 'No users found'}</div>}>
                <div class="px-3 py-3">
                  <p class="text-sm text-text-secondary">Heads up — you haven't imported any player data yet.</p>
                  <p class="text-xs text-text-muted mt-0.5">Import the trackers + official TPG API to search the public playerbase.</p>
                  <InternalLink
                    href={link('tracker:settings')}
                    class="inline-block mt-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-purple hover:bg-accent-purple/80 text-white transition-colors"
                    onClick={() => setDropdownOpen(false)}
                  >
                    Go to import →
                  </InternalLink>
                </div>
              </Show>
            </Show>

            <Show when={!loading() && results().length > 0}>
              {/* The results are worked out anew at every keystroke, and when the players or the community
                  CSVs arrive. A row is its place in the list, as the highlight is: it stays, and shows the
                  result at its place. */}
              <For each={results()} keyed={false}>
                {(result, index) => (
                  <Switch>
                    <Match when={userOf(result())}>
                      {(user) => (
                        <div
                          class={`px-3 py-2 cursor-pointer flex items-center justify-between transition-colors ${
                            highlightIndex() === index ? 'bg-accent-blue/20' : 'hover:bg-white/5'
                          }`}
                          onClick={() => selectUser(user())}
                          onMouseEnter={() => setHighlightIndex(index)}
                        >
                          <div>
                            <span class="text-sm text-text-primary">{user().name || user().username}</span>
                            <Show when={user().username && user().name}>
                              <span class="text-xs text-text-muted ml-2">@{user().username}</span>
                            </Show>
                          </div>
                        </div>
                      )}
                    </Match>
                    {/* Community CSV row — green accent. Indented when it sits
                        under a player row, flush-left when it's standalone. */}
                    <Match when={communityOf(result())}>
                      {(row) => (
                        <div
                          class={`${row().linkedToUser ? 'pl-6' : 'pl-3'} pr-3 py-2 cursor-pointer flex items-center justify-between transition-colors border-l-2 border-accent-green/40 ${
                            highlightIndex() === index ? 'bg-accent-green/15' : 'bg-accent-green/[0.04] hover:bg-accent-green/10'
                          }`}
                          onClick={() => selectCommunity(row().entry)}
                          onMouseEnter={() => setHighlightIndex(index)}
                        >
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-2">
                              <span class="text-sm text-text-primary truncate">{row().entry.display_name}</span>
                              <span class="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent-green/20 text-accent-green border border-accent-green/30 flex-shrink-0">
                                CSV
                              </span>
                            </div>
                            <div class="text-[11px] text-text-muted">{row().entry.point_count.toLocaleString('en-US')} pts · community-uploaded</div>
                          </div>
                        </div>
                      )}
                    </Match>
                  </Switch>
                )}
              </For>
              <Show when={!searchQuery().trim() && users().length > 50}>
                <div class="px-3 py-2 text-xs text-text-muted text-center border-t border-white/5">Type to search {users().length - 50} more...</div>
              </Show>
            </Show>
          </div>
        </Portal>
      </Show>
    </div>
  );
}
