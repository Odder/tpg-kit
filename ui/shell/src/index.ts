// @tpg-kit/shell: the app frame. The site-wide state comes in per-area entries (D47):
// @tpg-kit/shell/flags, /auth, /api, /settings, /aliases, /tracker and /sources, plus
// @tpg-kit/shell/env and @tpg-kit/shell/markdown.

export { defineSite, defineTool } from './define';
export {
  createRegistry,
  createSiteRegistry,
  type NavEntry,
  type RegisteredRedirect,
  type RegisteredRoute,
  type Registry,
  RegistryError,
  type SiteFlag,
  type SiteNavSection,
  type SiteRegistry,
  type SiteSlots,
} from './registry';
export { ShellApp, type ShellAppProps } from './ShellApp';
export { installedRegistry, installedSite, installSite, shortLinkOrigin, siteOrigin, siteStorageRules } from './site';
// The boundaries dataset's URL in a site's data folder (the shell's loader reads it; so does the
// verify page's offline verifier).
export { boundariesUrlFor } from './platform';
export { assembleStorageRules, type ContributedStorageRule, SHELL_STORAGE_RULES } from './storage-rules';
export type {
  FlagDefinition,
  GeoWasmModule,
  LazyComponent,
  NavSection,
  RoundActionProps,
  RouteNav,
  SiteBackend,
  SiteConfig,
  SitePlatform,
  SiteServer,
  ToolExport,
  ToolManifest,
  ToolRoute,
  ToolSlots,
  ToolStatus,
  ToolStorageRule,
  UserMenuLink,
  UserMenuSlot,
} from './types';

// The frame: the sign-in gate and the mock login for pages that need a sign-in, the page-owned
// share the nav's Share button calls (@tpg-kit/solid's, one signal),
// and links between tools: link() and the analysisLinks choke point (toolPath).
export { MockLoginForm } from './frame/MockLoginForm';
export { AuthGate, RequireAuth } from './frame/RequireAuth';
export { type LinkParams, link, type ToolLinkOptions, type ToolShape, toolLinkOptions, toolPath } from './link';
export { pageShareHandler, usePageShare } from '@tpg-kit/solid';

// The Settings modal and its Storage tab; the Nav opens the modal.
export { SettingsModal } from './settings-modal/SettingsModal';
export { StorageTab } from './settings-modal/StorageTab';
