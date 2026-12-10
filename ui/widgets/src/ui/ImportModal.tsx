import { Portal } from '@solidjs/web';
import { createMemo, createSignal, For, Show } from 'solid-js';
import { type URLState, type URLStateSection, describeURLState, pickURLState } from '@tpg-kit/links';
import { clearURLParams } from '@tpg-kit/browser';
import { useServices } from '../services';

// ============================================================================
// Types
// ============================================================================

export interface ImportModalProps {
  isOpen: boolean;
  state: URLState | null;
  onClose: () => void;
  /** Called with selected state to apply. Page component handles target import. */
  onApply: (state: URLState) => void;
}

// ============================================================================
// Component
// ============================================================================

export function ImportModal(props: ImportModalProps) {
  const { formatDistance } = useServices().settings;
  // The link's sections: @tpg-kit/links' describeURLState.
  const sections = createMemo(() => (props.state ? describeURLState(props.state, formatDistance) : []));

  // Auto-check all on open: whenever the sections are worked out again, all of them are checked.
  const [checked, setChecked] = createSignal<Set<string>>(() => new Set(sections().map((sec) => sec.id)));

  const groups = createMemo(() => {
    const map = new Map<string, URLStateSection[]>();
    for (const s of sections()) {
      const group = map.get(s.group) || [];
      group.push(s);
      map.set(s.group, group);
    }
    return Array.from(map.entries());
  });

  function toggleSection(id: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleApply() {
    if (!props.state) return;
    props.onApply(pickURLState(props.state, checked()));
    clearURLParams();
    props.onClose();
  }

  function handleDismiss() {
    clearURLParams();
    props.onClose();
  }

  const handleBackdropClick = (e: MouseEvent) => {
    if (e.target === e.currentTarget) handleDismiss();
  };

  return (
    <Show when={props.isOpen && props.state}>
      <Portal>
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={handleBackdropClick}>
          <div class="bg-bg-secondary border border-white/10 rounded-xl shadow-2xl w-full max-w-lg mx-4 overflow-hidden">
            {/* Header */}
            <div class="flex items-center justify-between px-5 py-4 border-b border-white/10">
              <div class="flex items-center gap-2.5">
                <svg class="w-5 h-5 text-accent-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                <h2 class="text-lg font-semibold text-text-primary">Import Shared Settings</h2>
              </div>
              <button class="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-white/5 transition-colors" onClick={handleDismiss}>
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Content */}
            <div class="px-5 py-4 max-h-[60vh] overflow-y-auto">
              <p class="text-xs text-text-muted mb-4">This link includes the following settings. Uncheck any you don't want to apply:</p>

              <div class="space-y-4">
                <For each={groups()}>
                  {([groupName, groupSections]) => (
                    <div>
                      <div class="text-[10px] font-medium text-text-muted uppercase tracking-wider mb-1.5">{groupName}</div>
                      <div class="space-y-1">
                        <For each={groupSections}>
                          {(section) => (
                            <label class="flex items-start gap-3 px-3 py-2 rounded-lg hover:bg-white/[0.03] cursor-pointer transition-colors">
                              <input
                                type="checkbox"
                                checked={checked().has(section.id)}
                                onChange={() => toggleSection(section.id)}
                                class="mt-0.5 rounded border-white/20"
                              />
                              <div class="min-w-0">
                                <div class="text-sm text-text-primary">{section.label}</div>
                                <div class="text-xs text-text-muted">{section.description}</div>
                                <Show when={section.detail}>
                                  <div class="text-[10px] text-text-muted/60 font-mono mt-0.5 whitespace-pre-line">{section.detail}</div>
                                </Show>
                              </div>
                            </label>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </div>

            {/* Footer */}
            <div class="px-5 py-3 border-t border-white/5 flex items-center justify-between">
              <button
                class="px-4 py-2 rounded-lg text-sm font-medium bg-accent-blue text-white hover:bg-accent-blue/80 transition-all flex items-center gap-2"
                onClick={handleApply}
                disabled={checked().size === 0}
              >
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
                </svg>
                Apply Selected
              </button>
              <button
                class="px-4 py-2 rounded-lg text-sm text-text-secondary hover:text-text-primary hover:bg-white/5 transition-colors"
                onClick={handleDismiss}
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      </Portal>
    </Show>
  );
}
