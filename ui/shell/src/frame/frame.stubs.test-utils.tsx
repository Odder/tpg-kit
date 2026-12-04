// What the frame's equivalence cases put where the frame shows another tool's component: the
// Settings modal, ShareModal, HostContextMenu and RoadmapModal placeholders, and the test site's
// slots (frame.site.test-utils.tsx). Each placeholder shows that it's there and whether it's open,
// and closes on a click, so a case sees the nav open and close it. Also the servers the sign-in
// reads (the test site's), all synthetic (D24).
import type { TpgServer } from '@tpg-kit/base';
import { Show } from 'solid-js';

/** The servers registry's data: three synthetic servers. */
export const FRAME_SERVERS: TpgServer[] = [
  { id: 'guild-a', label: 'SERVER-A', name: 'Server A', aliases: ['server-a-cord'] },
  { id: 'guild-b', label: 'SERVER-B', aliases: [] },
  { id: 'guild-c', label: 'SERVER-C', name: 'Server C', aliases: [] },
];

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const placeholder = (name: string) => (props: ModalProps) => (
  <Show when={props.isOpen}>
    <div data-stub={name}>
      <button type="button" onClick={() => props.onClose()}>
        Close {name}
      </button>
    </div>
  </Show>
);

/** The Settings modal. */
export const SettingsModalStub = placeholder('settings');
/** The Share button's fallback (proximity's ShareModal). */
export const ShareModalStub = placeholder('share');
/** The host section's sub-nav control (the host's HostContextMenu). */
export const HostContextMenuStub = () => <div data-stub="host-context-menu">Host context</div>;
/** The Roadmap modal's placeholder: it renders nothing. */
export const RoadmapModalStub = (_props: ModalProps) => null;
