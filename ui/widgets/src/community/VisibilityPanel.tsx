// VisibilityPanel — UI for the My CSV page that lets the owner choose
// who can see their published CSV.
//
// Collapsed by default — the panel takes up a lot of vertical space when
// expanded and most people don't need to touch it after the first time.
// Header is always visible and shows the current state at a glance.
//
// Three options:
//   - Public         — anyone can find it in the library
//   - Specific people — only listed Discord users + the owner
//   - Just me        — only the owner
//
// When "Specific people" is selected, an allow-list editor appears with:
//   - The current allow list rendered as removable chips ("Anonymous #XXXX",
//     the last four digits of each Discord ID)
//   - A UserSearch input for finding people by name
//   - A "Have a Discord ID instead?" fallback — paste a 17-20 digit Discord
//     ID directly
//
// Internal state is seeded from the props on mount and re-syncs whenever
// the parent passes new initial values (e.g., after a successful save).
// `Save changes` is only visible when the working state differs from the
// last-saved state.

import { Show, For, createSignal, createMemo, createEffect, on, batch } from 'solid-js';
import type { User } from '@tpg-kit/import';
import { UserSearch } from '../UserSearch';
import type { Visibility } from '@tpg-kit/client';

const MAX_ALLOWED_USERS = 50;
const DISCORD_ID_RE = /^\d{17,20}$/;

interface VisibilityPanelProps {
  initialVisibility: Visibility;
  initialAllowedUsers: string[];
  isSaving: boolean;
  saveError: string | null;
  /** Called when the user clicks Save. Parent handles the API call + refresh. */
  onSave: (visibility: Visibility, allowedUsers: string[]) => void;
}

interface VisibilityOption {
  value: Visibility;
  label: string;
  description: string;
  iconPath: string;
}

const OPTIONS: VisibilityOption[] = [
  {
    value: 'public',
    label: 'Public',
    description: 'Anyone can find it in the Community library.',
    // globe icon
    iconPath:
      'M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  },
  {
    value: 'list',
    label: 'Specific people',
    description: 'Pick exactly who can see it.',
    // users-group icon
    iconPath:
      'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z',
  },
  {
    value: 'private',
    label: 'Just me',
    description: 'Only you can see this CSV.',
    // lock icon
    iconPath: 'M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z',
  },
];

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function VisibilityPanel(props: VisibilityPanelProps) {
  const [visibility, setVisibility] = createSignal<Visibility>(props.initialVisibility);
  const [allowedIds, setAllowedIds] = createSignal<string[]>(props.initialAllowedUsers);
  const [showPaste, setShowPaste] = createSignal(false);
  const [pasteId, setPasteId] = createSignal('');
  const [pasteError, setPasteError] = createSignal<string | null>(null);
  const [collapsed, setCollapsed] = createSignal(true);

  // Re-sync internal state whenever the parent ships a new "saved" state.
  // This handles the post-save refresh — the parent passes the freshly
  // returned meta as the new initial values and we adopt them.
  createEffect(
    on(
      () => [props.initialVisibility, props.initialAllowedUsers] as const,
      ([nextVis, nextAllowed]) => {
        batch(() => {
          setVisibility(nextVis);
          setAllowedIds(nextAllowed);
          setPasteError(null);
        });
      },
      { defer: true },
    ),
  );

  const isDirty = createMemo(() => {
    if (visibility() !== props.initialVisibility) return true;
    if (visibility() === 'list') {
      // Allow list is only meaningful for 'list' visibility.
      return !arraysEqual(allowedIds(), props.initialAllowedUsers);
    }
    return false;
  });

  /** One-line summary shown in the collapsed header. */
  const summaryLabel = createMemo(() => {
    const v = props.initialVisibility;
    if (v === 'public') return 'Public';
    if (v === 'private') return 'Just me';
    const n = props.initialAllowedUsers.length;
    if (n === 0) return 'Shared (nobody yet)';
    return `Shared with ${n} ${n === 1 ? 'person' : 'people'}`;
  });

  const displayNameFor = (id: string): string => `Anonymous #${id.slice(-4)}`;

  const handleAddFromSearch = (user: User) => {
    setPasteError(null);
    if (allowedIds().includes(user.discord_id)) return;
    if (allowedIds().length >= MAX_ALLOWED_USERS) {
      setPasteError(`Allow list is full (max ${MAX_ALLOWED_USERS}).`);
      return;
    }
    setAllowedIds([...allowedIds(), user.discord_id]);
  };

  const handleAddFromPaste = (e?: Event) => {
    e?.preventDefault();
    const id = pasteId().trim();
    if (!DISCORD_ID_RE.test(id)) {
      setPasteError("That doesn't look like a Discord ID (should be 17–20 digits).");
      return;
    }
    if (allowedIds().includes(id)) {
      setPasteError('Already on the allow list.');
      return;
    }
    if (allowedIds().length >= MAX_ALLOWED_USERS) {
      setPasteError(`Allow list is full (max ${MAX_ALLOWED_USERS}).`);
      return;
    }
    setAllowedIds([...allowedIds(), id]);
    setPasteId('');
    setPasteError(null);
  };

  const handleRemove = (id: string) => {
    setAllowedIds(allowedIds().filter((x) => x !== id));
    setPasteError(null);
  };

  const handleSave = () => {
    props.onSave(visibility(), visibility() === 'list' ? allowedIds() : []);
  };

  return (
    <div class="rounded-lg border border-white/10 bg-bg-secondary overflow-hidden">
      {/* Always-visible collapse header */}
      <button
        type="button"
        class="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.03] transition-colors"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed()}
      >
        <div class="flex items-center gap-2 min-w-0">
          <h3 class="text-sm font-semibold text-text-primary">Who can see this?</h3>
          <Show when={isDirty()}>
            <span class="text-[10px] uppercase tracking-wider text-accent-orange font-semibold">· unsaved</span>
          </Show>
        </div>
        <div class="flex items-center gap-2 flex-shrink-0">
          <span class="text-xs text-text-muted truncate">{summaryLabel()}</span>
          <svg class={`w-4 h-4 text-text-muted transition-transform ${collapsed() ? '-rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      <Show when={!collapsed()}>
        <div class="px-4 pb-4 border-t border-white/5 pt-4">
          <div class="space-y-1.5">
            <For each={OPTIONS}>
              {(opt) => {
                const selected = () => visibility() === opt.value;
                return (
                  <button
                    class={`w-full flex items-start gap-3 px-3 py-2.5 rounded-md border text-left transition-colors ${
                      selected() ? 'border-accent-green/40 bg-accent-green/10' : 'border-white/5 bg-bg-primary/30 hover:bg-white/5'
                    }`}
                    onClick={() => setVisibility(opt.value)}
                  >
                    <span
                      class={`mt-0.5 w-4 h-4 rounded-full border flex-shrink-0 flex items-center justify-center ${
                        selected() ? 'border-accent-green' : 'border-white/30'
                      }`}
                    >
                      <Show when={selected()}>
                        <span class="w-2 h-2 rounded-full bg-accent-green" />
                      </Show>
                    </span>
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5">
                        <svg class="w-4 h-4 text-text-secondary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d={opt.iconPath} />
                        </svg>
                        <span class="text-sm font-medium text-text-primary">{opt.label}</span>
                      </div>
                      <div class="text-[11px] text-text-muted mt-0.5">{opt.description}</div>
                    </div>
                  </button>
                );
              }}
            </For>
          </div>

          <Show when={visibility() === 'list'}>
            <div class="mt-4 pt-4 border-t border-white/5 space-y-3">
              <div class="flex items-center justify-between">
                <h4 class="text-xs font-semibold uppercase tracking-wider text-text-muted">Allow list</h4>
                <span class="text-[11px] text-text-muted">
                  {allowedIds().length}/{MAX_ALLOWED_USERS}
                </span>
              </div>

              <Show when={allowedIds().length > 0} fallback={<p class="text-xs text-text-muted">Nobody added yet. Search below to start sharing.</p>}>
                <div class="flex flex-wrap gap-1.5">
                  <For each={allowedIds()}>
                    {(id) => (
                      <span class="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs bg-bg-primary/60 border border-white/10 text-text-primary">
                        <span class="truncate max-w-[160px]">{displayNameFor(id)}</span>
                        <button
                          class="text-text-muted hover:text-accent-red transition-colors"
                          onClick={() => handleRemove(id)}
                          aria-label={`Remove ${displayNameFor(id)}`}
                        >
                          <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </span>
                    )}
                  </For>
                </div>
              </Show>

              <div>
                <UserSearch onSelect={handleAddFromSearch} placeholder="Add by name…" />
              </div>

              <div>
                <Show
                  when={showPaste()}
                  fallback={
                    <button class="text-xs text-text-muted hover:text-text-primary underline-offset-2 hover:underline" onClick={() => setShowPaste(true)}>
                      Have a Discord ID instead?
                    </button>
                  }
                >
                  <form class="flex gap-2 items-start" onSubmit={handleAddFromPaste}>
                    <div class="flex-1">
                      <input
                        type="text"
                        inputmode="numeric"
                        placeholder="123456789012345678"
                        class="w-full px-3 py-2 rounded-md bg-bg-primary border border-white/10 text-sm text-text-primary placeholder-text-muted font-mono focus:outline-none focus:border-accent-green/40"
                        value={pasteId()}
                        onInput={(e) => {
                          setPasteId(e.currentTarget.value);
                          setPasteError(null);
                        }}
                      />
                    </div>
                    <button
                      type="submit"
                      class="px-3 py-2 rounded-md text-xs font-medium bg-accent-green/20 hover:bg-accent-green/30 text-accent-green border border-accent-green/30 transition-colors"
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      class="px-2 py-2 text-xs text-text-muted hover:text-text-primary"
                      onClick={() => {
                        setShowPaste(false);
                        setPasteId('');
                        setPasteError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </form>
                  <Show when={pasteError()}>
                    <p class="mt-1 text-[11px] text-accent-red">{pasteError()}</p>
                  </Show>
                </Show>
              </div>
            </div>
          </Show>

          <Show when={isDirty() || props.saveError}>
            <div class="mt-4 pt-4 border-t border-white/5 flex items-center justify-between gap-3">
              <Show when={props.saveError} fallback={<span class="text-[11px] text-text-muted">Unsaved changes</span>}>
                <span class="text-[11px] text-accent-red truncate">{props.saveError}</span>
              </Show>
              <button
                class="px-4 py-1.5 rounded-md text-xs font-semibold bg-accent-green/20 hover:bg-accent-green/30 text-accent-green border border-accent-green/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                onClick={handleSave}
                disabled={props.isSaving || !isDirty()}
              >
                {props.isSaving ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
