import type { JSX } from '@solidjs/web';
import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { useIsMobile } from '@tpg-kit/solid';
import { useMapSettings } from './settings';

export interface LayerSubSetting {
  type: 'select' | 'number' | 'toggle' | 'button';
  label: string;
  value: string | number | boolean;
  onChange: (value: string | number | boolean) => void;
  options?: { label: string; value: string | number }[]; // for select type
  min?: number; // for number type
  max?: number;
  /** When true, value/min/max are kilometres: shown & edited in the active unit. */
  isDistance?: boolean; // for number type
  buttonLabel?: string; // for button type
  buttonVariant?: 'default' | 'danger'; // for button type
}

/** One member of a layer that can be shown or hidden on its own (a player's points). */
export interface LayerChild {
  id: string;
  label: string;
  checked: boolean;
  color?: string;
}

export interface LayerOption {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  icon?: JSX.Element;
  color?: string;
  description?: string;
  subSettings?: LayerSubSetting[];
  /** Per-member visibility under the layer's own switch — folded behind a
   *  "shown/total" chip until opened. */
  children?: LayerChild[];
  /** Receives the ids that should be visible after a toggle, All, None or Only. */
  onChildrenChange?: (visibleIds: string[]) => void;
}

export interface SettingOption {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
  subSettings?: LayerSubSetting[];
}

interface MapDisplayOptionsProps {
  layers?: LayerOption[];
  settings?: SettingOption[];
  customSettings?: JSX.Element;
  title?: string;
}

// Pre-defined icons for common layer types
export const LayerIcons = {
  points: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="12" r="4" />
    </svg>
  ),
  midpoints: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="12" r="3" />
      <circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2 2" />
    </svg>
  ),
  paths: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M4 12 C8 6, 16 6, 20 12" stroke-linecap="round" />
      <circle cx="4" cy="12" r="2" fill="currentColor" />
      <circle cx="20" cy="12" r="2" fill="currentColor" />
    </svg>
  ),
  voronoi: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <polygon points="12,2 22,8 22,16 12,22 2,16 2,8" />
      <line x1="12" y1="2" x2="12" y2="22" />
      <line x1="2" y1="8" x2="22" y2="16" />
      <line x1="22" y1="8" x2="2" y2="16" />
    </svg>
  ),
  reflections: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <circle cx="6" cy="12" r="3" fill="currentColor" />
      <circle cx="18" cy="12" r="3" stroke-dasharray="2 2" />
      <path d="M12 4v16" stroke-dasharray="3 3" stroke-width="1" />
    </svg>
  ),
  target: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
      <line x1="12" y1="2" x2="12" y2="6" />
      <line x1="12" y1="18" x2="12" y2="22" />
      <line x1="2" y1="12" x2="6" y2="12" />
      <line x1="18" y1="12" x2="22" y2="12" />
    </svg>
  ),
  // The logo's pin — the shape targets wear on the map (PinLayer).
  pin: (
    <svg class="w-4 h-4" viewBox="-6 -2 72 87" fill="currentColor">
      <path fill-rule="evenodd" d="M30 0c-17 0-30 13-30 30 0 23 30 53 30 53s30-30 30-53c0-17-13-30-30-30zm0 42a12 12 0 1 1 0-24 12 12 0 0 1 0 24z" />
    </svg>
  ),
  contour: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <ellipse cx="12" cy="12" rx="10" ry="6" />
      <ellipse cx="12" cy="12" rx="7" ry="4" />
      <ellipse cx="12" cy="12" rx="4" ry="2" />
    </svg>
  ),
  // Two circles merged into one outline, their centres marked.
  radius: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <path d="M12 6.8A6 6 0 1 0 12 17.2A6 6 0 1 0 12 6.8Z" />
      <circle cx="9" cy="12" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="1.25" fill="currentColor" stroke="none" />
    </svg>
  ),
  // An empty circle touching three points, its centre marked — a deadzone.
  deadzone: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <circle cx="12" cy="12" r="8" stroke-dasharray="2.5 2" />
      <circle cx="12" cy="4" r="1.75" fill="currentColor" stroke="none" />
      <circle cx="18.93" cy="16" r="1.75" fill="currentColor" stroke="none" />
      <circle cx="5.07" cy="16" r="1.75" fill="currentColor" stroke="none" />
      <path d="M10.5 12h3M12 10.5v3" stroke-linecap="round" />
    </svg>
  ),
  kml: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <path d="M9 15l2-2 2 2 2-2" />
    </svg>
  ),
  filter: (
    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
      />
    </svg>
  ),
};

/** Number input for a sub-setting, unit-aware when `isDistance` is set. */
function NumberSubSetting(props: { setting: LayerSubSetting }) {
  const { convertDistance, kmFromDisplay, getDistanceUnitLabel } = useMapSettings();
  const s = () => props.setting;
  const round = (v: number) => Math.round(v * 100) / 100;
  // Memos, all three: the box is written only when a number it holds changes. A page that writes its
  // layers anew hands a new setting object at every change, the box's three attributes are written
  // together, and writing the same number again would wipe what's being typed.
  const display = createMemo(() => (s().isDistance ? round(convertDistance(s().value as number)) : (s().value as number)));
  const min = createMemo(() => (s().min == null ? undefined : s().isDistance ? round(convertDistance(s().min!)) : s().min));
  const max = createMemo(() => (s().max == null ? undefined : s().isDistance ? round(convertDistance(s().max!)) : s().max));
  const commit = (raw: string) => {
    const n = Number(raw);
    if (Number.isNaN(n)) return;
    s().onChange(s().isDistance ? kmFromDisplay(n) : n);
  };
  return (
    <div class="flex items-center gap-1">
      <input
        type="number"
        min={min()}
        max={max()}
        value={display()}
        onChange={(e) => commit(e.target.value)}
        class="w-20 px-2 py-1 text-xs rounded bg-bg-secondary border border-white/10 text-text-primary focus:outline-none focus:border-accent-blue"
      />
      <Show when={s().isDistance}>
        <span class="text-[10px] text-text-muted w-10">{getDistanceUnitLabel()}</span>
      </Show>
    </div>
  );
}

/**
 * A polished display options panel that overlays the map.
 * Supports grouped layers (with icons/colors) and settings.
 */
export function MapDisplayOptions(props: MapDisplayOptionsProps) {
  // Nothing to show is no panel at all, for as long as that holds.
  const hasContent = () => (props.layers?.length ?? 0) > 0 || (props.settings?.length ?? 0) > 0;
  return (
    <Show when={hasContent()}>
      <DisplayOptionsPanel {...props} />
    </Show>
  );
}

function DisplayOptionsPanel(props: MapDisplayOptionsProps) {
  const isMobile = useIsMobile();
  const [expanded, setExpanded] = createSignal(false);
  const [expandedSubSettings, setExpandedSubSettings] = createSignal<string | null>(null);

  const toggleSubSettings = (layerId: string, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setExpandedSubSettings((prev) => (prev === layerId ? null : layerId));
  };
  const childrenKey = (layerId: string) => `children:${layerId}`;

  const shownChildren = (layer: LayerOption) => layer.children?.filter((c) => c.checked).length ?? 0;
  const setChildVisible = (layer: LayerOption, id: string, visible: boolean) => {
    const ids = (layer.children ?? []).filter((c) => (c.id === id ? visible : c.checked)).map((c) => c.id);
    layer.onChildrenChange?.(ids);
  };

  // Count enabled items
  const enabledLayerCount = () => props.layers?.filter((l) => l.checked).length ?? 0;
  const totalLayerCount = () => props.layers?.length ?? 0;

  // Close when clicking outside. The dismiss click must ALSO be swallowed —
  // closing the panel and acting on whatever sits under the cursor (usually
  // the map, where a stray click changes the selection) are different intents.
  // Capture-phase listeners intercept the event before MapLibre's canvas sees
  // it; a flag carries the swallow from mousedown to the paired click event.
  let containerRef: HTMLDivElement | undefined;
  let swallowNextClick = false;

  onSettled(() => {
    const handleDown = (e: MouseEvent) => {
      if (expanded() && containerRef && !containerRef.contains(e.target as Node)) {
        swallowNextClick = true;
        e.stopPropagation();
        setExpanded(false);
      }
    };
    const handleClick = (e: MouseEvent) => {
      if (swallowNextClick) {
        swallowNextClick = false;
        e.stopPropagation();
        e.preventDefault();
      }
    };
    document.addEventListener('mousedown', handleDown, true);
    document.addEventListener('click', handleClick, true);
    return () => {
      document.removeEventListener('mousedown', handleDown, true);
      document.removeEventListener('click', handleClick, true);
    };
  });

  return (
    <div ref={containerRef} class={`absolute ${expanded() ? 'z-30' : 'z-10'} ${isMobile() ? 'top-2 right-2' : 'bottom-4 left-2'}`}>
      {/* Toggle button */}
      <button
        class={`bg-bg-secondary backdrop-blur-xl border rounded-lg px-2 md:px-3 py-2 text-xs transition-all flex items-center gap-1.5 md:gap-2 shadow-xl ${
          expanded() ? 'border-accent-blue/50 ring-1 ring-accent-blue/20' : 'border-white/20 hover:border-white/30'
        }`}
        onClick={() => setExpanded((prev) => !prev)}
        title={props.title ?? 'Display options'}
      >
        {/* Layer stack icon */}
        <svg class="w-4 h-4 text-text-secondary" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M12 2L2 7l10 5 10-5-10-5z" />
          <path d="M2 17l10 5 10-5" />
          <path d="M2 12l10 5 10-5" />
        </svg>
        <span class="hidden md:inline text-text-primary font-medium">Layers</span>
        <Show when={totalLayerCount() > 0}>
          <span
            class={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
              enabledLayerCount() === totalLayerCount()
                ? 'bg-accent-green/20 text-accent-green'
                : enabledLayerCount() > 0
                  ? 'bg-accent-blue/20 text-accent-blue'
                  : 'bg-white/10 text-text-muted'
            }`}
          >
            {enabledLayerCount()}/{totalLayerCount()}
          </span>
        </Show>
        <svg class={`w-3 h-3 text-text-muted transition-transform ${expanded() ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
        </svg>
      </button>

      {/* Options panel */}
      <Show when={expanded()}>
        <div
          class={`absolute bg-bg-secondary backdrop-blur-xl border border-white/20 rounded-xl overflow-hidden shadow-2xl min-w-[220px] max-h-[70vh] overflow-y-auto animate-in fade-in duration-150 ${
            isMobile() ? 'top-full right-0 mt-2' : 'bottom-full left-0 mb-2'
          }`}
        >
          {/* Layers section */}
          <Show when={props.layers && props.layers.length > 0}>
            <div class="p-2">
              <div class="px-2 py-1 text-[10px] font-semibold text-text-muted uppercase tracking-wider">Layers</div>
              <div class="space-y-0.5">
                {/* A page may write its layers as a new list at every change (a switch, a count in a label): a
                    layer is kept by its id, a member by its id, a sub-setting and a select's option by its place,
                    so a row stays, with the focus and what's typed in it, and follows what it's handed. */}
                <For each={props.layers} keyed={(l) => l.id}>
                  {(layer) => (
                    <div>
                      <label
                        class={`flex items-center gap-3 px-2 py-2 rounded-lg cursor-pointer transition-all ${
                          layer().checked ? 'bg-white/5' : 'hover:bg-white/5'
                        }`}
                      >
                        {/* Custom checkbox */}
                        <div class="relative flex-shrink-0">
                          <input type="checkbox" checked={layer().checked} onChange={(e) => layer().onChange(e.target.checked)} class="sr-only peer" />
                          <div
                            class={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${
                              layer().checked ? 'border-accent-blue bg-accent-blue' : 'border-white/20 bg-bg-tertiary'
                            }`}
                          >
                            <Show when={layer().checked}>
                              <svg class="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" />
                              </svg>
                            </Show>
                          </div>
                        </div>

                        {/* Icon with color */}
                        <Show when={layer().icon || layer().color}>
                          <div
                            class={`flex-shrink-0 transition-opacity ${layer().checked ? 'opacity-100' : 'opacity-40'}`}
                            style={layer().color ? { color: layer().color } : undefined}
                          >
                            {layer().icon || <div class="w-3 h-3 rounded-full" style={{ background: layer().color }} />}
                          </div>
                        </Show>

                        {/* Label and description */}
                        <div class="flex-1 min-w-0">
                          <div class={`text-sm font-medium transition-colors ${layer().checked ? 'text-text-primary' : 'text-text-secondary'}`}>
                            {layer().label}
                          </div>
                          <Show when={layer().description}>
                            <div class="text-[10px] text-text-muted truncate">{layer().description}</div>
                          </Show>
                        </div>

                        {/* Per-member chip: "shown/total", opens the list */}
                        <Show when={(layer().children?.length ?? 0) > 0}>
                          <button
                            type="button"
                            class={`flex-shrink-0 flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium tabular-nums transition-all ${
                              expandedSubSettings() === childrenKey(layer().id)
                                ? 'text-accent-blue bg-accent-blue/10'
                                : shownChildren(layer()) < layer().children!.length
                                  ? 'text-accent-orange bg-accent-orange/10 hover:bg-accent-orange/20'
                                  : 'text-text-muted hover:text-text-primary hover:bg-white/5'
                            }`}
                            onClick={(e) => toggleSubSettings(childrenKey(layer().id), e)}
                            title="Show or hide each one"
                          >
                            {shownChildren(layer())}/{layer().children!.length}
                            <svg
                              class={`w-3 h-3 transition-transform ${expandedSubSettings() === childrenKey(layer().id) ? 'rotate-180' : ''}`}
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                            </svg>
                          </button>
                        </Show>

                        {/* Gear icon for sub-settings */}
                        <Show when={(layer().subSettings?.length ?? 0) > 0}>
                          <button
                            type="button"
                            class={`flex-shrink-0 p-1 rounded transition-all ${
                              expandedSubSettings() === layer().id
                                ? 'text-accent-blue bg-accent-blue/10'
                                : 'text-text-muted hover:text-text-primary hover:bg-white/5'
                            }`}
                            onClick={(e) => toggleSubSettings(layer().id, e)}
                            title="Layer settings"
                          >
                            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                              />
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                          </button>
                        </Show>
                      </label>

                      {/* Sub-settings panel */}
                      <Show when={layer().subSettings && expandedSubSettings() === layer().id}>
                        <div class="ml-8 mr-2 mb-1 p-2 rounded-lg bg-bg-tertiary/50 border border-white/5 space-y-2">
                          <For each={layer().subSettings} keyed={false}>
                            {(setting) => (
                              <div class="flex items-center justify-between gap-2">
                                <span class="text-xs text-text-secondary">{setting().label}</span>
                                <Show when={setting().type === 'select' && setting().options}>
                                  <select
                                    class="px-2 py-1 text-xs rounded bg-bg-secondary border border-white/10 text-text-primary focus:outline-none focus:border-accent-blue"
                                    value={String(setting().value)}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const numVal = Number(val);
                                      setting().onChange(isNaN(numVal) ? val : numVal);
                                    }}
                                  >
                                    <For each={setting().options} keyed={false}>
                                      {(opt) => <option value={opt().value}>{opt().label}</option>}
                                    </For>
                                  </select>
                                </Show>
                                <Show when={setting().type === 'number'}>
                                  <NumberSubSetting setting={setting()} />
                                </Show>
                                <Show when={setting().type === 'toggle'}>
                                  <button
                                    type="button"
                                    class={`relative w-8 h-5 rounded-full transition-all ${
                                      setting().value ? 'bg-accent-blue' : 'bg-bg-tertiary border border-white/10'
                                    }`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setting().onChange(!setting().value);
                                    }}
                                  >
                                    <div
                                      class={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-all ${
                                        setting().value ? 'left-3.5' : 'left-0.5'
                                      }`}
                                    />
                                  </button>
                                </Show>
                                <Show when={setting().type === 'button'}>
                                  <button
                                    type="button"
                                    class={`px-2 py-1 text-xs rounded transition-all ${
                                      setting().buttonVariant === 'danger'
                                        ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30'
                                        : 'bg-accent-blue/20 text-accent-blue hover:bg-accent-blue/30'
                                    }`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setting().onChange(true);
                                    }}
                                  >
                                    {setting().buttonLabel || setting().label}
                                  </button>
                                </Show>
                              </div>
                            )}
                          </For>
                        </div>
                      </Show>

                      {/* Per-member list — dims while the layer itself is off */}
                      <Show when={layer().children && expandedSubSettings() === childrenKey(layer().id)}>
                        <div
                          class={`ml-8 mr-2 mb-1 p-1 rounded-lg bg-bg-tertiary/50 border border-white/5 transition-opacity ${
                            layer().checked ? '' : 'opacity-50'
                          }`}
                        >
                          <div class="flex items-center gap-2 px-1.5 py-1 text-[10px]">
                            <button
                              type="button"
                              class="text-text-muted hover:text-text-primary transition-colors"
                              onClick={() => layer().onChildrenChange?.(layer().children!.map((c) => c.id))}
                            >
                              All
                            </button>
                            <span class="text-text-muted/40">·</span>
                            <button
                              type="button"
                              class="text-text-muted hover:text-text-primary transition-colors"
                              onClick={() => layer().onChildrenChange?.([])}
                            >
                              None
                            </button>
                          </div>
                          <div class="max-h-60 overflow-y-auto">
                            <For each={layer().children} keyed={(c) => c.id}>
                              {(child) => (
                                <label class="group/child flex items-center gap-2 px-1.5 py-1 rounded cursor-pointer hover:bg-white/5">
                                  <input
                                    type="checkbox"
                                    checked={child().checked}
                                    onChange={(e) => setChildVisible(layer(), child().id, e.target.checked)}
                                    class="sr-only"
                                  />
                                  <div
                                    class={`w-3.5 h-3.5 rounded border flex items-center justify-center flex-shrink-0 transition-all ${
                                      child().checked ? 'border-accent-blue bg-accent-blue' : 'border-white/20 bg-bg-tertiary'
                                    }`}
                                  >
                                    <Show when={child().checked}>
                                      <svg class="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" />
                                      </svg>
                                    </Show>
                                  </div>
                                  <Show when={child().color}>
                                    <span
                                      class={`w-2 h-2 rounded-full flex-shrink-0 transition-opacity ${child().checked ? '' : 'opacity-40'}`}
                                      style={{ background: child().color }}
                                    />
                                  </Show>
                                  <span class={`flex-1 min-w-0 truncate text-xs ${child().checked ? 'text-text-primary' : 'text-text-muted'}`}>
                                    {child().label}
                                  </span>
                                  {/* "only" — the fast way to single one out of a big field */}
                                  <button
                                    type="button"
                                    class="flex-shrink-0 text-[10px] px-1 rounded text-text-muted hover:text-accent-blue md:opacity-0 md:group-hover/child:opacity-100 transition-opacity"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      layer().onChildrenChange?.([child().id]);
                                    }}
                                  >
                                    only
                                  </button>
                                </label>
                              )}
                            </For>
                          </div>
                        </div>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          {/* Settings section */}
          <Show when={props.settings && props.settings.length > 0}>
            <div class={`p-2 ${props.layers && props.layers.length > 0 ? 'border-t border-white/5' : ''}`}>
              <div class="px-2 py-1 text-[10px] font-semibold text-text-muted uppercase tracking-wider">Settings</div>
              <div class="space-y-0.5">
                {/* Kept as the layers are: a setting by its id, its sub-settings by their place. */}
                <For each={props.settings} keyed={(o) => o.id}>
                  {(setting) => (
                    <div>
                      <label
                        class={`flex items-center gap-3 px-2 py-2 rounded-lg cursor-pointer transition-all ${
                          setting().checked ? 'bg-white/5' : 'hover:bg-white/5'
                        }`}
                      >
                        {/* Toggle switch */}
                        <div class="relative flex-shrink-0">
                          <input type="checkbox" checked={setting().checked} onChange={(e) => setting().onChange(e.target.checked)} class="sr-only peer" />
                          <div class={`w-8 h-5 rounded-full transition-all ${setting().checked ? 'bg-accent-blue' : 'bg-bg-tertiary border border-white/10'}`}>
                            <div
                              class={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-all ${setting().checked ? 'left-3.5' : 'left-0.5'}`}
                            />
                          </div>
                        </div>

                        {/* Label and description */}
                        <div class="flex-1 min-w-0">
                          <div class={`text-sm font-medium transition-colors ${setting().checked ? 'text-text-primary' : 'text-text-secondary'}`}>
                            {setting().label}
                          </div>
                          <Show when={setting().description}>
                            <div class="text-[10px] text-text-muted truncate">{setting().description}</div>
                          </Show>
                        </div>

                        {/* Gear icon for sub-settings */}
                        <Show when={(setting().subSettings?.length ?? 0) > 0}>
                          <button
                            type="button"
                            class={`flex-shrink-0 p-1 rounded transition-all ${
                              expandedSubSettings() === setting().id
                                ? 'text-accent-blue bg-accent-blue/10'
                                : 'text-text-muted hover:text-text-primary hover:bg-white/5'
                            }`}
                            onClick={(e) => toggleSubSettings(setting().id, e)}
                            title="Setting options"
                          >
                            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                              />
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                          </button>
                        </Show>
                      </label>

                      {/* Sub-settings panel */}
                      <Show when={setting().subSettings && expandedSubSettings() === setting().id}>
                        <div class="ml-11 mr-2 mb-1 p-2 rounded-lg bg-bg-tertiary/50 border border-white/5 space-y-2">
                          <For each={setting().subSettings} keyed={false}>
                            {(subSetting) => (
                              <div class="flex items-center justify-between gap-2">
                                <span class="text-xs text-text-secondary">{subSetting().label}</span>
                                <Show when={subSetting().type === 'select' && subSetting().options}>
                                  <select
                                    class="px-2 py-1 text-xs rounded bg-bg-secondary border border-white/10 text-text-primary focus:outline-none focus:border-accent-blue"
                                    value={String(subSetting().value)}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const numVal = Number(val);
                                      subSetting().onChange(isNaN(numVal) ? val : numVal);
                                    }}
                                  >
                                    <For each={subSetting().options} keyed={false}>
                                      {(opt) => <option value={opt().value}>{opt().label}</option>}
                                    </For>
                                  </select>
                                </Show>
                                <Show when={subSetting().type === 'number'}>
                                  <NumberSubSetting setting={subSetting()} />
                                </Show>
                                <Show when={subSetting().type === 'toggle'}>
                                  <button
                                    type="button"
                                    class={`relative w-8 h-5 rounded-full transition-all ${
                                      subSetting().value ? 'bg-accent-blue' : 'bg-bg-tertiary border border-white/10'
                                    }`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      subSetting().onChange(!subSetting().value);
                                    }}
                                  >
                                    <div
                                      class={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-all ${
                                        subSetting().value ? 'left-3.5' : 'left-0.5'
                                      }`}
                                    />
                                  </button>
                                </Show>
                                <Show when={subSetting().type === 'button'}>
                                  <button
                                    type="button"
                                    class={`px-2 py-1 text-xs rounded transition-all ${
                                      subSetting().buttonVariant === 'danger'
                                        ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30'
                                        : 'bg-accent-blue/20 text-accent-blue hover:bg-accent-blue/30'
                                    }`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      subSetting().onChange(true);
                                    }}
                                  >
                                    {subSetting().buttonLabel || subSetting().label}
                                  </button>
                                </Show>
                              </div>
                            )}
                          </For>
                        </div>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          {/* Custom settings slot */}
          <Show when={props.customSettings}>
            <div class={`p-2 ${(props.layers?.length ?? 0) > 0 || (props.settings?.length ?? 0) > 0 ? 'border-t border-white/5' : ''}`}>
              {props.customSettings}
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
