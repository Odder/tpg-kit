import { Portal } from '@solidjs/web';
import { createSignal, For, onSettled, Show } from 'solid-js';
import { contexts, activeContext, activeContextId, activeContextName, switchContext, hostHydrated, hostLoadError, startHostStore } from './stores/host';
import { nextSeason } from './lib/next-season';
import { ConfirmDialog, type ConfirmRequest } from './host/ConfirmDialog';
import { NewContextWizard } from './host/NewContextWizard';
import { newSeasonRequest } from './host/new-season';

/**
 * Compact context switcher for the Host sub-nav. The button label is driven by
 * `activeContextName()` (a store memo), so it always reflects the real active
 * context. The menu is Portaled to <body> with a fixed position so it floats
 * above the map (which otherwise paints over an in-flow dropdown and eats the
 * clicks).
 *
 * It starts the host store itself: the Host page sits behind the sign-in gate,
 * and until the store has loaded there is no context to name — so it says
 * "Loading…", never a made-up "Untitled context" over an empty list (which
 * reads as "my contexts are gone").
 */
export function HostContextMenu() {
  void startHostStore();
  const label = () => (hostHydrated() ? activeContextName() : hostLoadError() ? 'Couldn’t load' : 'Loading…');
  const [open, setOpen] = createSignal(false);
  const [pos, setPos] = createSignal({ top: 0, right: 0 });
  let buttonRef: HTMLButtonElement | undefined;
  let menuRef: HTMLDivElement | undefined;
  let docHandler: ((e: MouseEvent) => void) | null = null;

  function close() {
    setOpen(false);
    if (docHandler) {
      document.removeEventListener('mousedown', docHandler);
      docHandler = null;
    }
  }

  function openMenu() {
    if (!buttonRef) return;
    const r = buttonRef.getBoundingClientRect();
    setPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
    setOpen(true);
    docHandler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (buttonRef?.contains(t) || menuRef?.contains(t)) return;
      close();
    };
    document.addEventListener('mousedown', docHandler);
  }

  onSettled(() => () => {
    if (docHandler) document.removeEventListener('mousedown', docHandler);
  });

  const [wizardOpen, setWizardOpen] = createSignal(false);
  const [ask, setAsk] = createSignal<ConfirmRequest | null>(null);
  /** The context on show's next season, once this one has a round played. */
  const next = () => {
    const ctx = activeContext();
    return ctx && nextSeason(ctx);
  };

  function pick(id: string) {
    switchContext(id);
    close();
  }
  function handleNew() {
    close();
    setWizardOpen(true);
  }
  function handleNewSeason() {
    const ctx = activeContext();
    close();
    if (ctx) setAsk(newSeasonRequest(ctx));
  }

  return (
    <>
      <button
        ref={buttonRef}
        class="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-white/10
               bg-bg-tertiary/60 text-text-primary hover:bg-white/5 transition-colors"
        onClick={() => (open() ? close() : openMenu())}
        title="Switch context"
      >
        <span class="text-text-muted">Context</span>
        <span class="max-w-[10rem] truncate">{label()}</span>
        <svg class={`w-3 h-3 text-text-muted transition-transform ${open() ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      <Show when={open()}>
        <Portal>
          <div
            ref={menuRef}
            class="fixed w-56 z-[1000] bg-bg-secondary border border-white/10 rounded-lg shadow-2xl py-1 max-h-80 overflow-y-auto"
            style={{ top: `${pos().top}px`, right: `${pos().right}px` }}
          >
            <Show
              when={hostHydrated()}
              fallback={
                <div class="px-3 py-1.5 text-xs text-text-muted">
                  {hostLoadError() ? 'Your contexts couldn’t be loaded — reload the page.' : 'Loading your contexts…'}
                </div>
              }
            >
              <For each={contexts()} keyed={(c) => c.id}>
                {(c) => (
                  <button
                    class={`flex items-center gap-2 w-full text-left px-3 py-1.5 text-xs transition-colors ${
                      c().id === activeContextId() ? 'text-accent-blue font-medium bg-accent-blue/5' : 'text-text-secondary hover:bg-white/5'
                    }`}
                    onClick={() => pick(c().id)}
                  >
                    <span class="w-3 flex-shrink-0">
                      <Show when={c().id === activeContextId()}>
                        <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7" />
                        </svg>
                      </Show>
                    </span>
                    <span class="truncate">{c().name}</span>
                  </button>
                )}
              </For>
              <div class="border-t border-white/10 my-1" />
              <button
                class="flex items-center gap-2 w-full text-left px-3 py-1.5 text-xs text-text-secondary hover:bg-white/5 transition-colors"
                onClick={handleNew}
              >
                <span class="w-3 flex-shrink-0 text-text-muted">+</span>
                New context…
              </button>
              <Show when={next()}>
                {(season) => (
                  <button
                    class="flex items-center gap-2 w-full text-left px-3 py-1.5 text-xs text-text-secondary hover:bg-white/5 transition-colors"
                    onClick={handleNewSeason}
                  >
                    <span class="w-3 flex-shrink-0 text-text-muted">»</span>
                    Start season {season().season}…
                  </button>
                )}
              </Show>
            </Show>
          </div>
        </Portal>
      </Show>

      <NewContextWizard isOpen={wizardOpen()} onClose={() => setWizardOpen(false)} />
      <ConfirmDialog request={ask()} onClose={() => setAsk(null)} />
    </>
  );
}

export default HostContextMenu;
