import { Show } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';

interface BackendSuggestionModalProps {
  isOpen: boolean;
  combinations: number;
  onSwitchDelusional: () => void;
  onSwitchGpu?: () => void;
  onDismiss: () => void;
}

export function BackendSuggestionModal(props: BackendSuggestionModalProps) {
  return (
    <Modal isOpen={props.isOpen} onClose={props.onDismiss} title="Large Dataset" size="sm">
      <div class="px-6 pt-4 pb-6 space-y-4">
        <div class="flex items-start gap-3">
          <svg class="w-6 h-6 text-accent-orange shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"
            />
          </svg>
          <div>
            <p class="text-sm font-medium text-text-primary">{props.combinations.toLocaleString('en-US')} combinations</p>
            <p class="text-sm text-text-muted mt-1">The WASM backend may be very slow at this scale. Consider switching to a faster backend.</p>
          </div>
        </div>

        <div class="flex flex-col gap-2">
          <Button fullWidth onClick={props.onSwitchDelusional}>
            Switch to Delusional
          </Button>
          <Show when={props.onSwitchGpu}>
            <Button fullWidth class="!bg-accent-purple hover:!bg-accent-purple/80 !focus:ring-accent-purple/50" onClick={props.onSwitchGpu}>
              Switch to WebGPU
            </Button>
          </Show>
          <button class="text-sm text-text-muted hover:text-text-secondary transition-colors mt-1" onClick={() => props.onDismiss()}>
            Continue with WASM anyway
          </button>
        </div>
      </div>
    </Modal>
  );
}
