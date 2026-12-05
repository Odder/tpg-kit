// The Settings modal the nav's Settings button opens: ../settings-modal/SettingsModal.tsx
// (settings-modal/nav-opens.test.ts checks it).
import type { Component } from 'solid-js';
import { SettingsModal as PortedSettingsModal, type SettingsModalProps } from '../settings-modal/SettingsModal';

/** The modal's props (open or not, how it asks to close, the last request for a tab), its tabs, and a request for one. */
export type { SettingsModalProps, SettingsRequest, SettingsTab } from '../settings-modal/SettingsModal';

export const SettingsModal: Component<SettingsModalProps> | null = PortedSettingsModal;
