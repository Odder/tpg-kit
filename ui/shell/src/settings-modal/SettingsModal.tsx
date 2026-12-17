// The Settings modal, the shell's: the Nav opens it. What it reads:
// - the settings store, the players facade's clearAllUserCache and the tracker's meta are the shell's
//   stores' (../settings/settings, ../sources/players, ../tracker/tracker), isGpuAvailable is
//   @tpg-kit/geo-gpu's, Tabs @tpg-kit/ui's and useIsMobile @tpg-kit/solid's;
// - the local folder is @tpg-kit/browser/players': its name and status are Readables there, read here
//   through fromReadable, made once at the module's top (outside any owner, so they live as long as
//   the page);
// - the seven swatches that are theme values are the tokens' constants, the same strings (D38, D47).
import { Portal } from '@solidjs/web';
import { createDeferred, createEffect, createSignal, For, Show } from 'solid-js';
import { settings, setSettings, mapTheme, setMapTheme, resetMapTheme, defaultMapTheme, type MapTheme } from '../settings/settings';
import { isGpuAvailable } from '@tpg-kit/geo-gpu';
import { clearAllUserCache } from '../sources/players';
import {
  pickFolder,
  requestFolderPermission,
  disconnectFolder,
  listLocalPlayers,
  localFolderName as localFolderNameReadable,
  localFolderStatus as localFolderStatusReadable,
} from '@tpg-kit/browser/players';
import { trackerMeta } from '../tracker/tracker';
import { Tabs } from '@tpg-kit/ui';
import { StorageTab } from './StorageTab';
import { fromReadable, useIsMobile } from '@tpg-kit/solid';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

const localFolderName = fromReadable(localFolderNameReadable);
const localFolderStatus = fromReadable(localFolderStatusReadable);
const theme = THEMES[DEFAULT_THEME];

/** The modal's tabs. */
export type SettingsTab = 'general' | 'appearance' | 'storage';

/**
 * A request for the modal on one tab (the storage notice's "Check storage"). Each request is a new
 * object, so asking twice for the same tab shows it twice.
 */
export interface SettingsRequest {
  tab: SettingsTab;
}

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The last request for a tab, if any: its tab shows from when it's made until the person picks another. */
  request?: SettingsRequest | null;
}

// Curated dark-map-friendly swatch colors
const SWATCH_COLORS = [
  theme['accent-red'],
  theme['accent-orange'],
  theme['accent-yellow'],
  theme['accent-green'],
  '#14b8a6',
  '#22d3ee',
  theme['accent-blue'],
  '#6366f1',
  theme['accent-purple'],
  '#ec4899',
  '#f43f5e',
  theme['text-secondary'],
];

export function SettingsModal(props: SettingsModalProps) {
  // The tab follows the last request until the person picks one: General with no request.
  const [activeTab, setActiveTab] = createSignal<SettingsTab>(() => props.request?.tab ?? 'general');
  const isMobile = useIsMobile();

  const handleBackdropClick = (e: MouseEvent) => {
    if (e.target === e.currentTarget) {
      props.onClose();
    }
  };

  // Lock body scroll when open
  createEffect(
    () => props.isOpen,
    (open) => {
      if (!open) return;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = '';
      };
    },
  );

  return (
    <Show when={props.isOpen}>
      <Portal>
        <div
          class={`fixed inset-0 z-50 flex bg-black/60 backdrop-blur-sm ${isMobile() ? 'items-end' : 'items-center justify-center'}`}
          onClick={handleBackdropClick}
        >
          <div
            class={`bg-bg-secondary border border-white/10 shadow-2xl w-full overflow-hidden ${
              isMobile() ? 'rounded-t-2xl max-h-[90vh] animate-slide-up' : 'rounded-xl max-w-lg mx-4'
            }`}
          >
            {/* Handle for mobile */}
            <Show when={isMobile()}>
              <div class="flex justify-center pt-2">
                <div class="w-10 h-1 rounded-full bg-white/20" />
              </div>
            </Show>

            {/* Header */}
            <div class="flex items-center justify-between px-4 md:px-5 py-3 md:py-4 border-b border-white/10">
              <h2 class="text-base md:text-lg font-semibold text-text-primary">Settings</h2>
              <button class="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-white/5 transition-colors" onClick={() => props.onClose()}>
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Tabs */}
            <div class="px-4 md:px-5 pt-3 md:pt-4">
              <Tabs
                tabs={[
                  { id: 'general', label: 'General' },
                  { id: 'appearance', label: 'Styling' },
                  { id: 'storage', label: 'Storage' },
                ]}
                activeTab={activeTab()}
                onTabChange={(id) => setActiveTab(id as SettingsTab)}
                size="sm"
              />
            </div>

            {/* Content */}
            <div class="px-4 md:px-5 py-4 max-h-[60vh] overflow-y-auto overscroll-contain">
              <Show when={activeTab() === 'general'}>
                <GeneralTab />
              </Show>
              <Show when={activeTab() === 'appearance'}>
                <AppearanceTab />
              </Show>
              <Show when={activeTab() === 'storage'}>
                <StorageTab />
              </Show>
            </div>

            {/* Footer */}
            <div class="px-4 md:px-5 py-3 bg-bg-tertiary/30 border-t border-white/5 pb-safe">
              <p class="text-xs text-text-muted text-center">Settings are saved automatically</p>
            </div>
          </div>
        </div>
      </Portal>
    </Show>
  );
}

function GeneralTab() {
  return (
    <div class="space-y-5">
      {/* Distance Units */}
      <div>
        <label class="block text-sm font-medium text-text-primary mb-2">Distance Units</label>
        <div class="flex gap-2 flex-wrap">
          <OptionButton selected={!settings().pickedUnit} onClick={() => setSettings({ pickedUnit: undefined })}>
            Automatic
          </OptionButton>
          <OptionButton selected={settings().pickedUnit === 'km'} onClick={() => setSettings({ pickedUnit: 'km' })}>
            Kilometers (km)
          </OptionButton>
          <OptionButton selected={settings().pickedUnit === 'miles'} onClick={() => setSettings({ pickedUnit: 'miles' })}>
            Miles (mi)
          </OptionButton>
          <OptionButton selected={settings().pickedUnit === 'smoots'} onClick={() => setSettings({ pickedUnit: 'smoots' })}>
            Smoots
          </OptionButton>
        </div>
        <p class="text-xs text-text-muted mt-1.5">
          {settings().pickedUnit ? 'Used everywhere, leaderboards too' : 'Kilometers, or the TPG’s own unit on its leaderboard'}
        </p>
      </div>

      {/* Date Format */}
      <div>
        <label class="block text-sm font-medium text-text-primary mb-2">Date Format</label>
        <div class="flex gap-2 flex-wrap">
          <OptionButton selected={settings().dateFormat === 'relative'} onClick={() => setSettings({ dateFormat: 'relative' })}>
            Relative
          </OptionButton>
          <OptionButton selected={settings().dateFormat === 'local'} onClick={() => setSettings({ dateFormat: 'local' })}>
            Local
          </OptionButton>
          <OptionButton selected={settings().dateFormat === 'us'} onClick={() => setSettings({ dateFormat: 'us' })}>
            MM/DD/YYYY
          </OptionButton>
          <OptionButton selected={settings().dateFormat === 'eu'} onClick={() => setSettings({ dateFormat: 'eu' })}>
            DD/MM/YYYY
          </OptionButton>
        </div>
        <p class="text-xs text-text-muted mt-1.5">
          {settings().dateFormat === 'relative'
            ? 'How far off each date is, like “tomorrow” or “in 5 hours”'
            : settings().dateFormat === 'local'
              ? 'Whatever date format your computer is set to'
              : 'How dates are written wherever they appear'}
        </p>
      </div>

      {/* Precision Mode */}
      <div>
        <label class="block text-sm font-medium text-text-primary mb-2">Number Precision</label>
        <div class="flex gap-2">
          <OptionButton selected={settings().precisionMode === 'smart'} onClick={() => setSettings({ precisionMode: 'smart' })}>
            Smart
          </OptionButton>
          <OptionButton selected={settings().precisionMode === 'fixed'} onClick={() => setSettings({ precisionMode: 'fixed' })}>
            Fixed (3 decimals)
          </OptionButton>
        </div>
        <p class="text-xs text-text-muted mt-1.5">
          {settings().precisionMode === 'smart'
            ? 'Adjusts decimal places based on distance magnitude'
            : 'Always shows 3 decimal places for the main unit, whole numbers for the sub-unit'}
        </p>
      </div>

      {/* Compute Backend */}
      <div>
        <label class="block text-sm font-medium text-text-primary mb-2">Compute Backend</label>
        <div class="flex gap-2">
          <OptionButton selected={settings().computeBackend === 'wasm'} onClick={() => setSettings({ computeBackend: 'wasm' })}>
            WASM
          </OptionButton>
          <OptionButton selected={settings().computeBackend === 'delusional'} onClick={() => setSettings({ computeBackend: 'delusional' })}>
            Delusional
          </OptionButton>
          <OptionButton
            selected={settings().computeBackend === 'gpu'}
            onClick={() => {
              if (isGpuAvailable()) setSettings({ computeBackend: 'gpu' });
            }}
            disabled={!isGpuAvailable()}
          >
            WebGPU (experimental)
          </OptionButton>
        </div>
        <p class="text-xs text-text-muted mt-1.5">
          {!isGpuAvailable() && settings().computeBackend === 'gpu'
            ? 'WebGPU is not available in this browser'
            : settings().computeBackend === 'gpu'
              ? 'Using GPU for midpoint computation (experimental). This is NOT exhaustive and MAY be missing results'
              : settings().computeBackend === 'delusional'
                ? 'SIMD-accelerated WASM with sub-quadratic indexing. Really really ridiculously fast'
                : 'Using multi-threaded WASM for midpoint and closest computation'}
        </p>
      </div>

      {/* Geocoding Source */}
      <div>
        <label class="block text-sm font-medium text-text-primary mb-2">Geocoding Data</label>
        <div class="flex gap-2">
          <OptionButton selected={settings().geocodingSource === 'openstreetmap'} onClick={() => setSettings({ geocodingSource: 'openstreetmap' })}>
            OpenStreetMap
          </OptionButton>
          <OptionButton selected={settings().geocodingSource === 'delusional'} onClick={() => setSettings({ geocodingSource: 'delusional' })}>
            Delusional
          </OptionButton>
        </div>
        <p class="text-xs text-text-muted mt-1.5">
          {settings().geocodingSource === 'delusional'
            ? 'Lightweight (~190 countries) with accurate borders near populated areas. Reload page after switching.'
            : 'OpenStreetMap borders and coastline, within 10 m. Each country includes its waters out to 12 nautical miles; disputed areas name every country that claims them. The detailed coastline loads only where it is needed; offline, a coarser one (within 500 m) fills in. Reload page after switching. Map data © OpenStreetMap contributors (via Overture Maps).'}
        </p>
      </div>

      {/* Player Data Source */}
      <div class="pt-2 border-t border-white/5">
        <label class="block text-sm font-medium text-text-primary mb-2">Player Data Source</label>
        <div class="flex gap-2">
          <OptionButton selected={settings().playerSource === 'tracker'} onClick={() => setSettings({ playerSource: 'tracker' })}>
            Tracker
          </OptionButton>
          <OptionButton
            selected={settings().playerSource === 'local'}
            onClick={() => setSettings({ playerSource: 'local' })}
            disabled={localFolderStatus() === 'unsupported'}
          >
            Local folder
          </OptionButton>
        </div>
        <Show when={settings().playerSource === 'local'}>
          <LocalFolderControls />
        </Show>
        <p class="text-xs text-text-muted mt-1.5">
          {settings().playerSource === 'local'
            ? 'Player search reads CSV files from a folder on your computer. Each file is one player.'
            : trackerMeta()
              ? `Player search uses your imported tracker dataset — ${trackerMeta()!.userCount.toLocaleString('en-US')} players. Manage it on the Tracker page.`
              : 'Player search uses the imported tracker dataset. Run an import on the Tracker page first.'}
        </p>
      </div>

      {/* Cache Management */}
      <div class="pt-2 border-t border-white/5">
        <label class="block text-sm font-medium text-text-primary mb-2">Cache</label>
        <ClearCacheButton />
      </div>
    </div>
  );
}

function LocalFolderControls() {
  // How many players the connected folder holds: null until that's known, where no folder is
  // connected and where it can't be read. A count on the way never holds the status back.
  const count = createDeferred<number | null>(
    () => {
      if (localFolderStatus() !== 'connected') return null;
      return listLocalPlayers(true).then(
        (players) => players.length,
        () => null,
      );
    },
    { loadingValue: null },
  );
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  async function choose() {
    setBusy(true);
    setError(null);
    try {
      await pickFolder();
    } catch {
      setError('Could not open the folder picker.');
    } finally {
      setBusy(false);
    }
  }

  async function reconnect() {
    setBusy(true);
    setError(null);
    try {
      if (!(await requestFolderPermission())) setError('Permission denied.');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await disconnectFolder();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="mt-2 space-y-2">
      <Show when={localFolderStatus() === 'unsupported'}>
        <p class="text-xs text-accent-orange">This browser can't open local folders. Use Chrome, Edge, or another Chromium browser.</p>
      </Show>

      <Show when={localFolderStatus() === 'disconnected'}>
        <button
          class="px-3 py-2 rounded-lg text-sm font-medium bg-bg-tertiary text-text-secondary hover:text-text-primary hover:bg-bg-tertiary/80 transition-all disabled:opacity-50"
          onClick={choose}
          disabled={busy()}
        >
          Choose folder…
        </button>
      </Show>

      <Show when={localFolderStatus() === 'needs-permission'}>
        <div class="flex items-center gap-2 flex-wrap">
          <span class="text-xs text-text-secondary truncate">📁 {localFolderName()}</span>
          <button
            class="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-blue text-white hover:bg-accent-blue/90 transition-all disabled:opacity-50"
            onClick={reconnect}
            disabled={busy()}
          >
            Reconnect
          </button>
          <button
            class="px-3 py-1.5 rounded-lg text-xs font-medium bg-bg-tertiary text-text-muted hover:text-text-primary transition-all disabled:opacity-50"
            onClick={disconnect}
            disabled={busy()}
          >
            Forget
          </button>
        </div>
        <p class="text-xs text-text-muted">Browsers re-ask for permission after a reload. Reconnect to read the folder again.</p>
      </Show>

      <Show when={localFolderStatus() === 'connected'}>
        <div class="flex items-center gap-2 flex-wrap">
          <span class="text-xs text-accent-green truncate">
            📁 {localFolderName()}
            <Show when={count() !== null}> · {count()} players</Show>
          </span>
          <button
            class="px-3 py-1.5 rounded-lg text-xs font-medium bg-bg-tertiary text-text-secondary hover:text-text-primary transition-all disabled:opacity-50"
            onClick={choose}
            disabled={busy()}
          >
            Change…
          </button>
          <button
            class="px-3 py-1.5 rounded-lg text-xs font-medium bg-bg-tertiary text-text-muted hover:text-text-primary transition-all disabled:opacity-50"
            onClick={disconnect}
            disabled={busy()}
          >
            Disconnect
          </button>
        </div>
      </Show>

      <Show when={error()}>
        <p class="text-xs text-accent-red">{error()}</p>
      </Show>
    </div>
  );
}

function AppearanceTab() {
  const theme = mapTheme;
  const isDefault = () => {
    const t = theme();
    return (Object.keys(defaultMapTheme) as (keyof MapTheme)[]).every((k) => t[k] === defaultMapTheme[k]);
  };

  return (
    <div class="space-y-5">
      {/* Points section */}
      <div>
        <h3 class="text-sm font-medium text-text-primary mb-1">Points</h3>
        <p class="text-xs text-text-muted mb-3">Source, dataset, reflection, midpoint, and city points</p>
        <div class="space-y-3">
          <RangeRow label="Size" value={theme().pointSize} min={2} max={10} onChange={(v) => setMapTheme({ pointSize: v })} />
        </div>
      </div>

      {/* Target section */}
      <div class="pt-2 border-t border-white/5">
        <h3 class="text-sm font-medium text-text-primary mb-3">Target</h3>
        <div class="space-y-3">
          <ColorRow label="Colour" value={theme().targetColor} onChange={(v) => setMapTheme({ targetColor: v })} />
          <RangeRow label="Size" value={theme().targetSize} min={4} max={16} onChange={(v) => setMapTheme({ targetSize: v })} />
        </div>
      </div>

      {/* Highlight section */}
      <div class="pt-2 border-t border-white/5">
        <h3 class="text-sm font-medium text-text-primary mb-3">Highlighted Point</h3>
        <p class="text-xs text-text-muted mb-3">Selected results and important markers</p>
        <div class="space-y-3">
          <RangeRow label="Size" value={theme().highlightSize} min={4} max={16} onChange={(v) => setMapTheme({ highlightSize: v })} />
        </div>
      </div>

      {/* Colors section */}
      <div class="pt-2 border-t border-white/5">
        <h3 class="text-sm font-medium text-text-primary mb-3">Colours</h3>
        <div class="space-y-3">
          <ColorRow label="A" description="e.g. source" value={theme().colorA} onChange={(v) => setMapTheme({ colorA: v })} />
          <ColorRow label="A Derived" description="e.g. reflection" value={theme().colorADerived} onChange={(v) => setMapTheme({ colorADerived: v })} />
          <ColorRow label="B" description="e.g. source" value={theme().colorB} onChange={(v) => setMapTheme({ colorB: v })} />
          <ColorRow label="B Derived" description="e.g. reflection" value={theme().colorBDerived} onChange={(v) => setMapTheme({ colorBDerived: v })} />
          <ColorRow label="AB Derived" description="e.g. midpoint" value={theme().colorABDerived} onChange={(v) => setMapTheme({ colorABDerived: v })} />
        </div>
      </div>

      {/* Reset button */}
      <div class="pt-2 border-t border-white/5">
        <button
          class={`px-3 py-2 rounded-lg text-sm font-medium transition-all ${
            isDefault()
              ? 'bg-bg-tertiary text-text-muted opacity-50 cursor-not-allowed'
              : 'bg-bg-tertiary text-text-secondary hover:text-text-primary hover:bg-bg-tertiary/80'
          }`}
          onClick={resetMapTheme}
          disabled={isDefault()}
        >
          Reset to Defaults
        </button>
      </div>
    </div>
  );
}

// ---------- Sub-components ----------

interface ColorRowProps {
  label: string;
  description?: string;
  value: string;
  onChange: (value: string) => void;
}

function ColorRow(props: ColorRowProps) {
  return (
    <div class="flex items-center gap-3">
      {/* Current color dot */}
      <div class="w-4 h-4 rounded-full shrink-0 border border-white/20" style={{ 'background-color': props.value }} />
      {/* Label */}
      <div class="flex-1 min-w-0">
        <span class="text-sm text-text-primary">{props.label}</span>
      </div>
      {/* Swatches */}
      <div class="flex items-center gap-1 flex-wrap justify-end">
        <For each={SWATCH_COLORS}>
          {(color) => (
            <button
              class={`w-5 h-5 rounded-full border-2 transition-all hover:scale-110 ${props.value === color ? 'border-white scale-110' : 'border-transparent'}`}
              style={{ 'background-color': color }}
              onClick={() => props.onChange(color)}
              title={color}
            />
          )}
        </For>
        {/* Native color picker */}
        <label
          class="relative w-5 h-5 rounded-full overflow-hidden cursor-pointer border border-white/30 hover:border-white/60 transition-colors"
          title="Custom colour"
        >
          <input
            type="color"
            value={props.value}
            onInput={(e) => props.onChange(e.currentTarget.value)}
            class="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
          <div class="w-full h-full bg-gradient-to-br from-red-500 via-green-500 to-blue-500 rounded-full" />
        </label>
      </div>
    </div>
  );
}

interface RangeRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

function RangeRow(props: RangeRowProps) {
  return (
    <div class="flex items-center gap-3">
      <span class="text-sm text-text-primary w-16 shrink-0">{props.label}</span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={1}
        value={props.value}
        onInput={(e) => props.onChange(parseInt(e.currentTarget.value))}
        class="flex-1 accent-accent-blue h-1.5"
      />
      <span class="text-xs text-text-muted w-6 text-right">{props.value}</span>
    </div>
  );
}

interface OptionButtonProps {
  selected: boolean;
  onClick: () => void;
  children: string;
  disabled?: boolean;
}

function OptionButton(props: OptionButtonProps) {
  return (
    <button
      class={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
        props.disabled
          ? 'bg-bg-tertiary text-text-muted opacity-50 cursor-not-allowed'
          : props.selected
            ? 'bg-accent-blue text-white'
            : 'bg-bg-tertiary text-text-secondary hover:text-text-primary hover:bg-bg-tertiary/80'
      }`}
      onClick={() => props.onClick()}
      disabled={props.disabled}
    >
      {props.children}
    </button>
  );
}

function ClearCacheButton() {
  const [status, setStatus] = createSignal<'idle' | 'cleared'>('idle');

  const handleClear = () => {
    clearAllUserCache();
    setStatus('cleared');
    setTimeout(() => setStatus('idle'), 2000);
  };

  return (
    <div>
      <button
        class="px-3 py-2 rounded-lg text-sm font-medium bg-bg-tertiary text-text-secondary hover:text-text-primary hover:bg-bg-tertiary/80 transition-all"
        onClick={handleClear}
      >
        <Show when={status() === 'idle'}>Clear local folder cache</Show>
        <Show when={status() === 'cleared'}>
          <span class="text-accent-green">Cache cleared</span>
        </Show>
      </button>
      <p class="text-xs text-text-muted mt-1.5">Forces a re-read of CSV files from your local folder on next use.</p>
    </div>
  );
}
