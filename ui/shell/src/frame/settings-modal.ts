// The Settings modal the nav's Settings button opens: ../settings-modal/SettingsModal.tsx
// (settings-modal/nav-opens.test.ts checks it).
import type { Component } from 'solid-js';
import { SettingsModal as PortedSettingsModal } from '../settings-modal/SettingsModal';

/** The modal's props: open or not, and how it asks to close. */
export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SettingsModal: Component<SettingsModalProps> | null = PortedSettingsModal;
