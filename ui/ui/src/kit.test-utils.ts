// The components as a Kit (cases.test-utils.tsx), and Cellery's platform: what its shell installs
// (localStorage, and the jsDelivr Twemoji folder).
import type { Kit } from './cases.test-utils';
import { PINNED_SITE_TWEMOJI } from './cases.test-utils';
import {
  Badge,
  Button,
  Card,
  CollapsibleSidebar,
  CountryFlag,
  ExportButtons,
  FlagName,
  FlagText,
  ImagePreview,
  Input,
  MobileSearchOverlay,
  Modal,
  ScoreAsIcon,
  SmartInput,
  Switch,
  setCardCollapsed,
  Tabs,
  ViewModeToggle,
  VirtualList,
} from './index';
import { setUiPlatform } from './platform';

export const kit: Kit = {
  Badge,
  Button,
  Card,
  setCardCollapsed,
  CollapsibleSidebar,
  CountryFlag,
  ExportButtons,
  FlagName,
  FlagText,
  ImagePreview,
  Input,
  MobileSearchOverlay,
  Modal,
  ScoreAsIcon,
  SmartInput,
  Switch,
  Tabs,
  ViewModeToggle,
  VirtualList,
};

/** Cellery's platform, as its shell installs it. */
export const installOldSite = () => setUiPlatform({ storage: localStorage, twemojiBaseUrl: PINNED_SITE_TWEMOJI });

/** The packages the goldens name in `recordedWith`: Solid, its DOM runtime and compiler, jsdom and vitest. */
export const RECORDED_WITH = ['solid-js', 'jsdom', '@solidjs/vite-plugin', 'vitest', '@solidjs/web'] as const;
