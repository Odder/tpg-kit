// @tpg-kit/ui: the primitive components. Props in, events out: no stores, no services, no site
// config. The platform they need (where collapse states are remembered, where flag images come
// from) is one slot the app installs: setUiPlatform. What a site supplies is in the README.
export { Badge } from './Badge';
export { Button } from './Button';
export { Card, setCardCollapsed } from './Card';
export { CollapsibleSidebar } from './CollapsibleSidebar';
export { ExportButtons } from './ExportButtons';
export {
  CountryFlag,
  countryCodeToTwemojiUrl,
  FlagName,
  type FlagSegment,
  FlagText,
  isWindows,
  splitFlags,
  stripFlagEmojis,
} from './FlagText';
export type { GalleryEntry, GalleryFrame, GalleryState, GalleryWidth } from './gallery-entry';
export { ImagePreview, type ImagePreviewProps } from './ImagePreview';
export { Input } from './Input';
export { MobileSearchOverlay, type MobileSearchOverlayProps } from './MobileSearchOverlay';
export { Modal } from './Modal';
export { setUiPlatform, type UiPlatform, type UiStorage, type UiStorageFailure } from './platform';
export { ScoreAsIcon } from './ScoreAsIcon';
export { SmartInput, type SmartInputProps, type SmartInputRow } from './SmartInput';
export { Switch } from './Switch';
export { Tabs } from './Tabs';
export { ViewModeToggle, type ViewMode, type ViewModeToggleProps } from './ViewModeToggle';
export { VirtualList } from './VirtualList';
