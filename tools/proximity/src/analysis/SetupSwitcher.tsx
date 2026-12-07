/**
 * The Analysis Lab's setup switcher — the setup's NAME is the trigger.
 *
 * Quiet by default: a lone, never-named setup reads "Setup ▾" exactly where
 * the panel label always was; the menu is where "+ New setup" lives. With two
 * or more, the name leads the header and the collapsed pill, so it's always
 * obvious which TPG you're looking at. Rows carry the same one-line summary
 * as the pill (mode · target · data), so each setup is recognisable before
 * you open it.
 *
 * Portaled + fixed like the Host context menu: the floating panels clip
 * overflow and the map paints over in-flow dropdowns.
 */
import { Portal } from '@solidjs/web';
import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { FlagText } from '@tpg-kit/ui';
import {
  setups,
  activeSetup,
  activeSetupId,
  switchSetup,
  createSetup,
  duplicateSetup,
  renameSetup,
  deleteSetup,
  displayName,
  headerName,
  type LabSetupMeta,
} from './setups';

const SEARCH_FROM = 8;
const MENU_W = 288;

export function SetupSwitcher(props: {
  variant: 'header' | 'pill';
  /** This setup on the matching classic page — for what only Classic does. */
  onOpenClassic?: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  const [pos, setPos] = createSignal({ top: 0, left: 0, width: MENU_W });
  const [query, setQuery] = createSignal('');
  const [renaming, setRenaming] = createSignal(false);
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  let triggerRef: HTMLButtonElement | undefined;
  let menuRef: HTMLDivElement | undefined;

  const count = () => setups().length;
  const label = () => headerName(activeSetup(), count());
  const isPlain = () => label() === 'Setup' && props.variant === 'header';

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) return setups();
    return setups().filter((s) =>
      [displayName(s), s.summary?.target, s.summary?.data, s.summary?.game].filter(Boolean).some((t) => t!.toLowerCase().includes(q)),
    );
  });

  function onDocDown(e: MouseEvent) {
    const t = e.target as Node;
    if (triggerRef?.contains(t) || menuRef?.contains(t)) return;
    close();
  }
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (renaming() || confirmDelete()) {
      setRenaming(false);
      setConfirmDelete(false);
    } else close();
    e.stopPropagation();
  }
  function openMenu() {
    if (!triggerRef) return;
    const r = triggerRef.getBoundingClientRect();
    const width = Math.min(MENU_W, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPos({ top: r.bottom + 6, left, width });
    setQuery('');
    setRenaming(false);
    setConfirmDelete(false);
    setOpen(true);
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey, true);
  }
  function unlisten() {
    document.removeEventListener('mousedown', onDocDown);
    document.removeEventListener('keydown', onKey, true);
  }
  function close() {
    setOpen(false);
    unlisten();
  }
  onSettled(() => unlisten);

  function pick(s: LabSetupMeta) {
    close();
    switchSetup(s.id);
  }

  // Saving the prefilled auto-name untouched must not freeze it — an
  // auto-named setup keeps following its game.
  function commitRename(s: LabSetupMeta, value: string) {
    setRenaming(false);
    const v = value.trim();
    if (!s.name && v === displayName(s)) return;
    renameSetup(s.id, v);
  }

  const modeTag = (mode: 'closest' | 'midpoint' | undefined) => (
    <Show when={mode}>
      <span class={`text-[9px] font-semibold uppercase tracking-wide shrink-0 ${mode === 'midpoint' ? 'text-accent-blue' : 'text-accent-orange'}`}>{mode}</span>
    </Show>
  );

  const chevron = (
    <svg class={`w-3 h-3 text-text-muted shrink-0 transition-transform ${open() ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
    </svg>
  );

  const ICON = 'w-3.5 h-3.5 shrink-0 text-text-muted';
  const ACTION =
    'flex items-center gap-2 w-full text-left px-3 py-2.5 md:py-1.5 text-xs text-text-secondary hover:bg-white/5 hover:text-text-primary transition-colors';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        class={
          props.variant === 'header'
            ? '-ml-1 flex items-center gap-1 min-w-0 px-1 py-0.5 rounded hover:bg-white/10 transition-colors'
            : 'flex items-center gap-1 min-w-0 max-w-[40%] shrink-0 pl-3 pr-2 py-2 hover:bg-white/5 transition-colors'
        }
        title="Switch setup"
        onClick={(e) => {
          e.stopPropagation();
          if (open()) close();
          else openMenu();
        }}
      >
        <span class={isPlain() ? 'text-[10px] font-semibold uppercase tracking-wider text-text-muted' : 'text-xs font-semibold text-text-primary truncate'}>
          {label()}
        </span>
        {chevron}
      </button>

      <Show when={open()}>
        <Portal>
          <div
            ref={menuRef}
            class="fixed z-[1000] bg-bg-secondary/95 backdrop-blur-md border border-white/10 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[70vh]"
            style={{ top: `${pos().top}px`, left: `${pos().left}px`, width: `${pos().width}px` }}
            onClick={(e) => e.stopPropagation()}
          >
            <div class="px-3 pt-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">Setups · {count()}</div>
            <Show when={count() >= SEARCH_FROM}>
              <div class="px-2 pb-1.5">
                <input
                  type="text"
                  class="w-full bg-bg-tertiary border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50"
                  placeholder="Find a setup…"
                  value={query()}
                  ref={(el) => queueMicrotask(() => el.focus())}
                  onInput={(e) => setQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && filtered()[0]) pick(filtered()[0]);
                  }}
                />
              </div>
            </Show>

            <div class="overflow-y-auto px-1 pb-1">
              {/* A row is a setup's, kept by its id: a setup's entry is replaced whenever its summary or its
                  name changes (the page updates the summary as places are named), and the row being
                  renamed must keep its box, and the text typed in it. */}
              <For each={filtered()} keyed={(s) => s.id}>
                {(s) => {
                  const active = () => s().id === activeSetupId();
                  return (
                    <Show
                      when={!(active() && renaming())}
                      fallback={
                        <div class="px-2 py-1.5">
                          <input
                            type="text"
                            class="w-full bg-bg-tertiary border border-accent-blue/40 rounded-lg px-2 py-1 text-xs text-text-primary focus:outline-none"
                            value={s().name || displayName(s())}
                            placeholder="Name this setup"
                            ref={(el) =>
                              queueMicrotask(() => {
                                el.focus();
                                el.select();
                              })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(s(), e.currentTarget.value);
                            }}
                            onBlur={(e) => {
                              if (renaming()) commitRename(s(), e.currentTarget.value);
                            }}
                          />
                          <div class="mt-1 text-[10px] text-text-muted">Enter to save · clear it to follow the game's name again</div>
                        </div>
                      }
                    >
                      <button
                        type="button"
                        class={`w-full flex items-start gap-2 px-2 py-2 rounded-lg text-left transition-colors ${
                          active() ? 'bg-white/[0.06]' : 'hover:bg-white/5'
                        }`}
                        onClick={() => pick(s())}
                      >
                        <span class="w-3 mt-0.5 shrink-0 text-accent-green">
                          <Show when={active()}>
                            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7" />
                            </svg>
                          </Show>
                        </span>
                        <span class="flex-1 min-w-0">
                          <span class={`block text-xs truncate ${active() ? 'text-text-primary font-semibold' : 'text-text-secondary'}`}>
                            {displayName(s())}
                          </span>
                          <span class="mt-0.5 flex items-center gap-1.5 min-w-0 text-[10px] text-text-muted">
                            <Show when={s().summary} fallback={<span class="italic">not opened yet</span>}>
                              {(sum) => (
                                <>
                                  {modeTag(sum().mode)}
                                  <span class="truncate shrink-0 max-w-[50%]">
                                    <FlagText text={sum().target} />
                                  </span>
                                  <span class="shrink-0">·</span>
                                  <span class="truncate">{sum().data}</span>
                                </>
                              )}
                            </Show>
                          </span>
                        </span>
                      </button>
                    </Show>
                  );
                }}
              </For>
              <Show when={filtered().length === 0}>
                <div class="px-3 py-2 text-[11px] text-text-muted">No setup matches “{query().trim()}”.</div>
              </Show>
            </div>

            <div class="border-t border-white/10 py-1">
              <Show
                when={!confirmDelete()}
                fallback={
                  <div class="px-3 py-2 space-y-2">
                    <div class="text-xs text-text-secondary">Delete “{displayName(activeSetup())}”? Its targets, roster and datasets go with it.</div>
                    <div class="flex justify-end gap-2">
                      <button
                        type="button"
                        class="text-xs px-2.5 py-1.5 md:py-1 rounded-lg bg-white/10 text-text-primary hover:bg-white/15 transition-colors"
                        onClick={() => setConfirmDelete(false)}
                      >
                        Keep it
                      </button>
                      <button
                        type="button"
                        class="text-xs px-2.5 py-1.5 md:py-1 rounded-lg bg-accent-red/20 text-accent-red hover:bg-accent-red/30 transition-colors"
                        onClick={() => {
                          const id = activeSetupId();
                          close();
                          deleteSetup(id);
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                }
              >
                <button
                  type="button"
                  class={ACTION}
                  onClick={() => {
                    close();
                    createSetup();
                  }}
                >
                  <svg class={ICON} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 5v14M5 12h14" />
                  </svg>
                  New setup
                </button>
                <button
                  type="button"
                  class={ACTION}
                  title="Same roster and rules — point it at another game"
                  onClick={() => {
                    const id = activeSetupId();
                    close();
                    void duplicateSetup(id);
                  }}
                >
                  <svg class={ICON} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <rect x="8" y="8" width="12" height="12" rx="2" stroke-width="2" />
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" />
                  </svg>
                  Duplicate this one
                </button>
                <div class="flex items-center">
                  <button type="button" class={`${ACTION} flex-1`} onClick={() => setRenaming(true)}>
                    <svg class={ICON} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M15.2 5.2l3.6 3.6M4 20l4.2-.9L19.4 7.9a1.8 1.8 0 000-2.5l-.8-.8a1.8 1.8 0 00-2.5 0L4.9 15.8 4 20z"
                      />
                    </svg>
                    Rename
                  </button>
                  <Show when={count() > 1}>
                    <button type="button" class={`${ACTION} flex-1 hover:!text-accent-red`} onClick={() => setConfirmDelete(true)}>
                      <svg class={ICON} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-width="2"
                          d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3"
                        />
                      </svg>
                      Delete
                    </button>
                  </Show>
                </div>
                <Show when={props.onOpenClassic}>
                  <div class="border-t border-white/5 mt-1 pt-1">
                    <button
                      type="button"
                      class={ACTION}
                      title="Midpoint simulations, KML overlays and the rest of the classic pages — with this setup's target and players"
                      onClick={() => {
                        close();
                        props.onOpenClassic!();
                      }}
                    >
                      <svg class={ICON} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-width="2"
                          d="M14 5h5v5M19 5l-8 8M17 14v4a2 2 0 01-2 2H6a2 2 0 01-2-2V9a2 2 0 012-2h4"
                        />
                      </svg>
                      Open in Classic
                    </button>
                  </div>
                </Show>
              </Show>
            </div>
          </div>
        </Portal>
      </Show>
    </>
  );
}
