import { type Accessor, createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { Tabs } from '@tpg-kit/ui';
import { Switch } from '@tpg-kit/ui';
import { GeneratorPicker } from './GeneratorPicker';
import {
  working,
  setGeneration,
  bindGeneration,
  setGenProgress,
  addCircleExclusion,
  addGeoJsonExclusion,
  updateExclusion,
  removeExclusion,
  setRegionWeight,
  regionWeightOf,
  toggleRegionActive,
  resetRegionWeights,
  toggleCountryMembership,
  selectAllCountries,
  clearAllCountries,
  focusedRegion,
  setFocusedRegion,
  addLineAnchorPoints,
  removeLineAnchorPoint,
  clearLineAnchorPoints,
  generationForDraw,
  generationRegionsNow,
  carriedSeedRounds,
  carriedIntoRound,
  setCarryOver,
  DEFAULT_TARGET_LINE,
  DEFAULT_LINE_TARGET_LINE,
  announcements,
  setAnnouncements,
  generatorList,
  selectedGenerator,
  addGenerator,
  duplicateGenerator,
  renameGenerator,
  deleteGenerator,
} from '../stores/host';
import { parseCustomGeoJson, regionsForGeneration, type CountryArea } from '@tpg-kit/targets';
import { carriedRegionKeys, carryOverActive } from '@tpg-kit/scoring';
import { metricLabel } from '@tpg-kit/targets';
import { areaLabel } from '@tpg-kit/format';
import { generateTargets, samplePointPool } from '@tpg-kit/targets';
import { convertDistance, displayFromKm, distanceUnit, getDistanceUnitLabel, kmFromDisplay } from '@tpg-kit/shell/settings';
import { simulateRounds, MAX_SIMULATED_ROUNDS, type SimulationResult } from '@tpg-kit/scoring';
import { formatCoordinate, extractCoordinates } from '@tpg-kit/geo';
import type {
  SamplingMode, GenTargetMode, GenLineAnchor, BiasMode, BiasScale, GeneratedTarget,
  CarryOverStrength, CurveShape,
} from '@tpg-kit/targets';
import type { Coordinate } from '@tpg-kit/geo';

/** An ephemeral generator preview shown on the map — never a committed round. */
export type GenPreview =
  | { kind: 'round'; targets: GeneratedTarget[] }
  | { kind: 'cloud'; points: Coordinate[] }
  | { kind: 'simulation'; result: SimulationResult };

/** Default number of points a "distribution" preview scatters. */
const DEFAULT_CLOUD_SIZE = 400;
const MIN_CLOUD_SIZE = 50;
const MAX_CLOUD_SIZE = 5000;

/** Default length of a "simulate" run — a season's worth of rounds. */
const DEFAULT_SIM_ROUNDS = 25;
const MIN_SIM_ROUNDS = 2;

/** A distance setting in a summary, in the host's unit: as it's set, to two decimals at most. */
const distanceText = (km: number) => `${Math.round(convertDistance(km) * 100) / 100} ${getDistanceUnitLabel()}`;

interface GeneratorsModeProps {
  /** The country outlines, null until they've loaded (or when they couldn't). */
  countries: Accessor<CountryArea[] | null>;
  /** True while they're on their way. */
  countriesLoading: Accessor<boolean>;
  /** Start drawing an include/exclude area on the map. */
  onDraw: (tag: 'include' | 'exclude') => void;
  /** Publish an ephemeral map preview (or clear it with null). */
  onPreview: (preview: GenPreview | null) => void;
  /** Fit the map to a set of coordinates. */
  onFlyTo: (bounds: [Coordinate, Coordinate]) => void;
}

const inputClass =
  'w-full px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-blue/50';

/**
 * The generator library: named, reusable generation configs. Everything below
 * the library card edits the SELECTED generator (via the working.generation
 * buffer, mirrored into the library). Running a generator happens on the
 * Round page — this page has no round side effects.
 */
export function GeneratorsMode(props: GeneratorsModeProps) {
  const [countrySearch, setCountrySearch] = createSignal('');
  const [anchorInput, setAnchorInput] = createSignal('');
  const [renaming, setRenaming] = createSignal(false);
  const [renameValue, setRenameValue] = createSignal('');

  // ─── Line anchor points (fixed / pairs / intersect modes) ───
  const lineAnchor = (): GenLineAnchor => working.generation.lineAnchor ?? 'endpoints';
  const usesAnchors = () =>
    isLine() && (lineAnchor() === 'fixed' || lineAnchor() === 'pairs' || lineAnchor() === 'intersect');
  const anchorPoints = () => working.generation.lineAnchorPoints ?? [];
  /** 'intersect' anchoring: anchor points each line passes through (1 or 2). */
  const intersectPer = (): 1 | 2 => working.generation.lineIntersectCount === 2 ? 2 : 1;
  /** Modes whose lines are unique anchor pairs (C(n,2) possibilities). */
  const usesPairs = () => lineAnchor() === 'pairs' || (lineAnchor() === 'intersect' && intersectPer() === 2);
  function handleAddAnchor() {
    const coords = extractCoordinates(anchorInput());
    if (coords.length === 0) return;
    addLineAnchorPoints(coords);
    setAnchorInput('');
  }
  // A plain <input> flattens newlines before onInput sees them, so bulk
  // pastes (a spreadsheet column, one coordinate per line) are caught here.
  function handleAnchorPaste(e: ClipboardEvent) {
    const coords = extractCoordinates(e.clipboardData?.getData('text') ?? '');
    if (coords.length < 2) return; // single coordinate: normal paste + Add
    e.preventDefault();
    addLineAnchorPoints(coords);
    setAnchorInput('');
  }

  // ─── Area ───

  const filteredCountries = createMemo(() => {
    const list = props.countries() ?? [];
    const query = countrySearch().trim().toLowerCase();
    if (!query) return list;
    return list.filter(c => c.name.toLowerCase().includes(query) || c.code?.toLowerCase() === query);
  });

  const selectedCount = () => working.generation.countryCodes.length;

  // ─── Regions / sampling / constraints ───

  /** Pickable, weightable regions for the current area (countries / custom shapes). */
  const genRegions = createMemo(() =>
    regionsForGeneration(
      working.generation.area,
      working.generation.countryCodes,
      working.generation.customGeoJson,
      props.countries()
    )
  );
  const hasRegions = () => genRegions().length > 0;
  const isLine = () => working.generation.targetMode === 'line';
  const isCircle = () => working.generation.targetMode === 'circle';
  const biasMode = (): BiasMode => working.generation.biasMode ?? 'none';

  const regionWeight = (key: string) => regionWeightOf(key);

  const exclusions = () => working.generation.exclusions ?? [];
  const activeZoneCount = () => exclusions().filter(z =>
    z.enabled && (z.kind === 'circle' ? (z.radiusKm ?? 0) > 0 : !!z.geoJson?.trim())
  ).length;

  /** One-line summary for the collapsed Rules card. */
  const constraintsSummary = createMemo(() => {
    const bits: string[] = [];
    const g = working.generation;
    if ((g.minSeparationKm ?? 0) > 0) bits.push(`≥ ${distanceText(g.minSeparationKm!)}`);
    if ((g.maxSeparationKm ?? 0) > 0) bits.push(`≤ ${distanceText(g.maxSeparationKm!)}`);
    if (isLine() && ((g.minLineLengthKm ?? 0) > 0 || (g.maxLineLengthKm ?? 0) > 0)) bits.push('length');
    if (isLine() && ((g.minRegionsTouched ?? 0) > 0 || (g.maxRegionsTouched ?? 0) > 0)) bits.push('span');
    if (isLine() && g.lineKeepWithinRegions) bits.push('in bounds');
    if (isLine() && g.lineNoIntersect) bits.push('no cross');
    if (activeZoneCount() > 0) bits.push(`${activeZoneCount()} no-pick`);
    if (carryOverActive(g.carryOver)) bits.push(`avoid last ${g.carryOver!.lookback}`);
    return bits.length ? bits.join(' · ') : 'none — anything goes';
  });

  /** One-line summary for the collapsed "What" card (type · count · shape details). */
  const whatSummary = createMemo(() => {
    const g = working.generation;
    const noun = g.targetMode === 'line' ? 'line' : g.targetMode === 'circle' ? 'circle' : 'point';
    const bits: string[] = [`${g.targetCount} ${noun}${g.targetCount === 1 ? '' : 's'}`];
    if (isLine()) {
      const a = g.lineAnchor ?? 'endpoints';
      if (a !== 'endpoints') bits.push(
        a === 'midpoint' ? 'from midpoints'
        : a === 'fixed' ? 'fixed end'
        : a === 'intersect' ? `through ${intersectPer() === 2 ? '2 points' : 'a point'}`
        : 'between points'
      );
    }
    if (isCircle()) bits.push(`r ${distanceText(g.circleRadiusKm ?? 500)}`);
    return bits.join(' · ');
  });

  /** One-line summary for the collapsed "Where" card. */
  const whereSummary = createMemo(() => {
    const g = working.generation;
    const bits: string[] = [areaLabel(g)];
    const scope = g.datasetScope ?? (g.area === 'water' || g.sampleOutside ? 'outside' : 'inside');
    if (g.area !== 'world' && scope === 'outside') bits.push('outside');
    if (g.area !== 'world' && scope === 'all') bits.push('bias only');
    return bits.join(' · ');
  });

  /** One-line summary for the collapsed "Line path rules" sub-section. */
  const linePathSummary = createMemo(() => {
    const g = working.generation;
    const bits: string[] = [];
    if ((g.minLineLandKm ?? 0) > 0) bits.push('min inside');
    if (g.lineKeepWithinRegions) bits.push('in bounds');
    if ((g.minRegionsTouched ?? 0) > 0 || (g.maxRegionsTouched ?? 0) > 0) bits.push('span');
    if (g.lineNoIntersect) bits.push('no cross');
    return bits.length ? bits.join(' · ') : 'off';
  });

  /** One-line summary for the collapsed "Areas & no-pick zones" sub-section. */
  const areasSummary = createMemo(() => {
    const n = exclusions().length;
    return n > 0 ? `${n} zone${n === 1 ? '' : 's'}` : 'none';
  });


  /** One-line summary for the collapsed Regions & weighting card. */
  const weightingSummary = createMemo(() => {
    const g = working.generation;
    const bits: string[] = [];
    bits.push((g.samplingMode ?? 'area') === 'region' ? 'per region' : 'by area');
    if (biasMode() === 'property' && g.biasProperty) bits.push(`auto: ${g.biasProperty}`);
    const tweaks = (g.regionWeights ?? []).filter(w => w.weight !== 1).length;
    if (tweaks > 0) bits.push(`${tweaks} weighted`);
    return bits.join(' · ');
  });

  type NumKey =
    | 'maxSeparationKm' | 'minRegionsTouched' | 'maxRegionsTouched'
    | 'minLineLengthKm' | 'maxLineLengthKm' | 'minLineLandKm' | 'circleRadiusKm';
  const setGenNum = (key: NumKey, value: number) =>
    setGeneration(key, Math.max(0, value || 0));
  /** A distance field's number, typed in the host's unit, in km. */
  const typedKm = (field: HTMLInputElement) => Math.max(0, kmFromDisplay(Number(field.value) || 0));

  // ─── Dataset (a friendly projection over `area` + sampleOutside) ───

  const datasetSource = (): 'world' | 'countries' | 'custom' => {
    const a = working.generation.area;
    if (a === 'world') return 'world';
    if (a === 'custom') return 'custom';
    return 'countries'; // land / water / countries
  };

  /** inside / outside / all — how the dataset regions relate to sampling. */
  const datasetScope = (): 'inside' | 'outside' | 'all' =>
    working.generation.datasetScope ??
    (working.generation.area === 'water' || working.generation.sampleOutside ? 'outside' : 'inside');
  /** Regions drive the list/weighting/heatmap unless we're sampling pure open water. */
  const usesRegions = () => datasetScope() !== 'outside';

  function setDatasetSource(src: 'world' | 'countries' | 'custom') {
    if (src === 'world') return setGeneration('area', 'world');
    if (src === 'custom') return setGeneration('area', 'custom');
    setGeneration('area', selectedCount() > 0 ? 'countries' : 'land');
  }

  function setDatasetScope(scope: 'inside' | 'outside' | 'all') {
    setGeneration('datasetScope', scope);
    // Keep `area` as the source (never the legacy 'water') so resolveAreas honors scope.
    if (working.generation.area === 'water') {
      setGeneration('area', selectedCount() > 0 ? 'countries' : 'land');
    }
    setGeneration('sampleOutside', scope === 'outside');
  }

  const isCountries = () => datasetSource() === 'countries';
  const allCountryKeys = () => (props.countries() ?? []).map(c => c.key);
  /** "All" is stored as area 'land'; an explicit subset lives in countryCodes. */
  const allCountriesSelected = () => working.generation.area === 'land';
  /** How many countries are in play (all, or the explicit subset). */
  const countryCount = () => allCountriesSelected() ? allCountryKeys().length : selectedCount();

  /** A region's on/off state — the SINGLE on/off concept per dataset. */
  const regionOn = (key: string) =>
    isCountries()
      ? (allCountriesSelected() || working.generation.countryCodes.includes(key))
      : regionWeightOf(key) !== 0;

  /** Toggle a region on/off — identical to clicking it on the map. */
  const toggleRegion = (key: string) =>
    isCountries() ? toggleCountryMembership(key, allCountryKeys()) : toggleRegionActive(key);

  /** Eye / eye-off icon reflecting a region's on/off state. */
  const regionEye = (key: string) => (
    <Show
      when={regionOn(key)}
      fallback={
        <svg class="w-4 h-4 flex-shrink-0 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
        </svg>
      }
    >
      <svg class="w-4 h-4 flex-shrink-0 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
      </svg>
    </Show>
  );

  // ─── Bias ───

  const biasExplain = () => {
    const g = working.generation;
    if (!g.biasProperty) return 'Pick a metric to bias by.';
    if (Math.abs(g.biasStrength ?? 1) === 0) return 'Strength 0 — bias is off.';
    const low = (g.biasInvert ?? false) !== ((g.biasStrength ?? 1) < 0);
    return `Favors regions with ${low ? 'low' : 'high'} ${metricLabel(g.biasProperty)}. The map heatmap updates live.`;
  };

  /** Numeric property keys shared across the dataset's features (for property bias). */
  const numericProps = createMemo(() => {
    const regions = genRegions();
    if (regions.length === 0) return [] as string[];
    const counts = new Map<string, number>();
    for (const r of regions) {
      const props = (r.feature.properties ?? {}) as Record<string, unknown>;
      for (const [k, v] of Object.entries(props)) {
        if (Number.isFinite(Number(v))) counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    // Keep keys numeric in at least half the features, sorted alphabetically.
    const half = regions.length / 2;
    return [...counts.entries()].filter(([, n]) => n >= half).map(([k]) => k).sort();
  });

  /** Rows for the region list — all countries (searchable) or the custom shapes. */
  const regionRows = createMemo<{ key: string; name: string; flag?: string }[]>(() =>
    isCountries()
      ? filteredCountries().map(c => ({ key: c.key, name: c.name, flag: c.flag }))
      : genRegions().map(r => ({ key: r.key, name: r.name, flag: r.flag }))
  );

  const customStatus = createMemo(() => {
    const text = working.generation.customGeoJson;
    if (!text.trim()) return null;
    try {
      const features = parseCustomGeoJson(text);
      return { ok: true as const, message: `${features.length} polygon(s) loaded` };
    } catch (e) {
      return { ok: false as const, message: (e as Error).message };
    }
  });

  async function handleGeoJsonFile(file: File) {
    const write = bindGeneration(); // the generator on screen when the file was picked
    const text = await file.text();
    write('customGeoJson', text);
    write('customGeoJsonName', file.name);
  }

  function handleTargetModeChange(mode: string) {
    const prev = working.generation.targetMode;
    setGeneration('targetMode', mode as GenTargetMode);
    // Swap the default target-line template along with the mode — but only on
    // announcements whose target line is the untouched stock one.
    if (mode === 'line' && prev !== 'line') {
      setAnnouncements(announcements().map(a =>
        a.targetLine === DEFAULT_TARGET_LINE ? { ...a, targetLine: DEFAULT_LINE_TARGET_LINE } : a,
      ));
    } else if (mode !== 'line' && prev === 'line') {
      setAnnouncements(announcements().map(a =>
        a.targetLine === DEFAULT_LINE_TARGET_LINE ? { ...a, targetLine: DEFAULT_TARGET_LINE } : a,
      ));
    }
  }

  // ─── Library actions ───

  function startRename() {
    setRenameValue(selectedGenerator()?.name ?? '');
    setRenaming(true);
  }
  function confirmRename() {
    const g = selectedGenerator();
    if (g) renameGenerator(g.id, renameValue());
    setRenaming(false);
  }
  function confirmDelete() {
    const g = selectedGenerator();
    if (!g) return;
    if (window.confirm(`Delete "${g.name}"? Rounds it generated keep their own copy of its settings.`)) {
      deleteGenerator(g.id);
    }
  }

  // ─── Preview (ephemeral; no round side effects) ───

  /** Which preview is currently running, if any. */
  const [previewBusy, setPreviewBusy] = createSignal<'round' | 'cloud' | 'sim' | null>(null);
  const [previewError, setPreviewError] = createSignal<string | null>(null);
  /** Whether a preview is currently on the map (drives the Clear button). */
  const [previewActive, setPreviewActive] = createSignal(false);
  /** How many points the distribution preview scatters (host-configurable). */
  const [cloudSize, setCloudSize] = createSignal(DEFAULT_CLOUD_SIZE);
  const clampCloud = (n: number) =>
    Math.max(MIN_CLOUD_SIZE, Math.min(MAX_CLOUD_SIZE, Number.isFinite(n) ? Math.round(n) : DEFAULT_CLOUD_SIZE));
  /** How many rounds a simulation runs. */
  const [simRounds, setSimRounds] = createSignal(DEFAULT_SIM_ROUNDS);
  const clampSim = (n: number) =>
    Math.max(MIN_SIM_ROUNDS, Math.min(MAX_SIMULATED_ROUNDS, Number.isFinite(n) ? Math.round(n) : DEFAULT_SIM_ROUNDS));
  /** The finished simulation, kept for the read-back under the buttons. */
  const [simulation, setSimulation] = createSignal<SimulationResult | null>(null);

  function publishPreview(p: GenPreview) {
    props.onPreview(p);
    setPreviewActive(true);
  }
  function clearPreview() {
    props.onPreview(null);
    setPreviewActive(false);
    setPreviewError(null);
    setSimulation(null);
  }

  /** Padded [SW, NE] bounds around a set of coordinates (mirrors the Round map). */
  function boundsOf(coords: Coordinate[]): [Coordinate, Coordinate] | null {
    if (coords.length === 0) return null;
    const lats = coords.map(c => c.lat);
    const lngs = coords.map(c => c.lng);
    const pad = 3;
    return [
      { lat: Math.max(-85, Math.min(...lats) - pad), lng: Math.max(-179.9, Math.min(...lngs) - pad) },
      { lat: Math.min(85, Math.max(...lats) + pad), lng: Math.min(179.9, Math.max(...lngs) + pad) },
    ];
  }

  async function runSample() {
    if (previewBusy()) return;
    setPreviewError(null);
    setPreviewBusy('round');
    setGenProgress({ done: 0, total: working.generation.targetCount });
    try {
      const targets = await generateTargets(
        await generationForDraw(),
        (done, total) => setGenProgress({ done, total }),
        { unit: distanceUnit() },
      );
      publishPreview({ kind: 'round', targets });
      const b = boundsOf(targets.flatMap(t => (t.lineEnd ? [t.coord, t.lineEnd] : [t.coord])));
      if (b) props.onFlyTo(b);
    } catch (e) {
      setPreviewError((e as Error).message);
    } finally {
      setPreviewBusy(null);
      setGenProgress(null);
    }
  }

  async function runDistribution() {
    if (previewBusy()) return;
    setPreviewError(null);
    setPreviewBusy('cloud');
    try {
      const points = await samplePointPool(await generationForDraw(), cloudSize());
      publishPreview({ kind: 'cloud', points });
      const b = boundsOf(points);
      if (b) props.onFlyTo(b);
    } catch (e) {
      setPreviewError((e as Error).message);
    } finally {
      setPreviewBusy(null);
    }
  }

  /**
   * Run a season on fast-forward: N rounds back to back, each carrying the ones
   * before it. Unlike the other two previews this takes the UNRESOLVED settings
   * — the simulation resolves carry-over itself, once per round, which is the
   * whole point of it.
   */
  async function runSimulation() {
    if (previewBusy()) return;
    setPreviewError(null);
    setPreviewBusy('sim');
    setSimulation(null);
    setGenProgress({ done: 0, total: simRounds() });
    try {
      const result = await simulateRounds({ ...working.generation }, simRounds(), {
        seed: carriedSeedRounds(),
        regions: await generationRegionsNow(),
        unit: distanceUnit(),
        onProgress: (done, total) => setGenProgress({ done, total }),
      });
      setSimulation(result);
      publishPreview({ kind: 'simulation', result });
      const b = boundsOf(result.rounds.flatMap(r => r.targets.flatMap(t => (t.lineEnd ? [t.coord, t.lineEnd] : [t.coord]))));
      if (b) props.onFlyTo(b);
    } catch (e) {
      setPreviewError((e as Error).message);
    } finally {
      setPreviewBusy(null);
      setGenProgress(null);
    }
  }


  // A stale preview would misrepresent the edited generator, so any settings
  // change wipes it (defer: skip the initial run so we don't clear on mount).
  createEffect(
    () => JSON.stringify(working.generation),
    () => clearPreview(),
    { defer: true },
  );

  // ─── Avoid recent rounds (carry-over) ───
  // The generator holds the rule; the round timeline supplies the history it
  // pushes away from (see lib/host/carry-over.ts).

  const carry = () => working.generation.carryOver ?? { lookback: 0 };
  const carryRadius = (): CarryOverStrength => carry().radius ?? 'off';
  const carryRegion = (): CarryOverStrength => carry().region ?? 'off';
  const carryOn = () => carryOverActive(working.generation.carryOver);
  const carrySoft = () => carryRadius() === 'discourage' || carryRegion() === 'discourage';
  /** The centre weight as the "× less likely" hosts actually think in. */
  const carryTimes = () => {
    const w = Math.max(0, Math.min(1, carry().minWeight ?? 0.2));
    return w > 0 ? Math.round(10 / w) / 10 : 0;
  };

  /** One-line summary for the collapsed sub-section. */
  const carrySummary = createMemo(() => {
    if (!carryOn()) return 'off';
    const bits = [`${carry().lookback} back`];
    if (carryRadius() !== 'off' && (carry().radiusKm ?? 0) > 0) bits.push(distanceText(carry().radiusKm!));
    if (carryRegion() !== 'off') bits.push('region');
    return bits.join(' · ');
  });

  /** Plain-language read-back of what the rule is doing right now. */
  const carryExplain = createMemo(() => {
    if (!carryOn()) return 'Nothing carries over — every round draws from a clean slate.';
    const n = carry().lookback;
    const last = n === 1 ? 'The last round is' : `The last ${n} rounds are`;
    const bits: string[] = [];
    if (carryRadius() === 'block') bits.push(`off-limits within ${distanceText(carry().radiusKm ?? 0)}`);
    else if (carryRadius() === 'discourage') bits.push(`${carryTimes()}× less likely within ${distanceText(carry().radiusKm ?? 0)}`);
    if (carryRegion() !== 'off' && hasRegions()) {
      const noun = isCountries() ? 'countries' : 'shapes';
      bits.push(`${bits.length ? 'and the' : 'the'} ${noun} they landed in ${
        carryRegion() === 'block' ? 'are out entirely' : `are ${carryTimes()}× less likely`}`);
    }
    if (bits.length === 0) return `${last} tracked, but nothing is set to push away from them yet.`;
    const carried = carriedIntoRound().length;
    return `${last} ${bits.join(' ')}. ${carried} target${carried === 1 ? '' : 's'} carried in right now.`;
  });

  /** Would the region rule leave nowhere to sample? A live guard — otherwise it
   *  only ever surfaces as a failed draw, thousands of attempts later. */
  const carryRegionWipeout = createMemo(() => {
    if (!carryOn() || carryRegion() !== 'block' || !hasRegions()) return false;
    const hit = new Set(carriedRegionKeys(working.generation, carriedIntoRound(), genRegions()));
    const active = genRegions().filter(r => regionOn(r.key));
    return active.length > 0 && active.every(r => hit.has(r.key));
  });

  const STRENGTHS: { value: CarryOverStrength; label: string }[] = [
    { value: 'off', label: 'Off' },
    { value: 'block', label: 'Block' },
    { value: 'discourage', label: 'Discourage' },
  ];
  const strengthClass =
    'px-2 py-1 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary focus:outline-none focus:border-accent-blue/50';

  return (
    <>
      {/* ─── Library — pick which generator the cards below edit ─── */}
      <Card title="Generators" storageKey="host_generators_library">
        <div class="space-y-2">
          {/* The dropdown is the single answer to "which generator am I editing" —
              everything below this card edits the one selected here. */}
          <Show
            when={renaming()}
            fallback={
              <div class="flex items-center gap-1.5">
                <GeneratorPicker class={inputClass} />
                <button
                  class="flex-shrink-0 flex items-center gap-1 px-2.5 py-2 rounded-lg border border-dashed border-white/15
                         text-[11px] text-text-muted hover:text-text-primary hover:bg-white/5 transition-colors"
                  title="Add another generator — e.g. a themed area or different rules"
                  onClick={() => addGenerator()}
                >
                  <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
                  </svg>
                  New
                </button>
              </div>
            }
          >
            <div class="flex items-center gap-1.5">
              <input
                ref={el => queueMicrotask(() => el.focus())}
                class={inputClass}
                value={renameValue()}
                onInput={e => setRenameValue(e.currentTarget.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') confirmRename();
                  else if (e.key === 'Escape') setRenaming(false);
                }}
              />
              <Button size="sm" disabled={!renameValue().trim()} onClick={confirmRename}>Save</Button>
              <Button size="sm" variant="ghost" onClick={() => setRenaming(false)}>Cancel</Button>
            </div>
          </Show>

          {/* Actions act on the SELECTED generator — distinct from picking one. */}
          <Show when={!renaming()}>
            <div class="flex items-center gap-2 text-[11px]">
              <button class="text-accent-blue hover:text-accent-blue/80" onClick={startRename}>Rename</button>
              <button
                class="text-accent-blue hover:text-accent-blue/80"
                onClick={() => { const g = selectedGenerator(); if (g) duplicateGenerator(g.id); }}
              >Duplicate</button>
              <Show when={generatorList().length > 1}>
                <button class="text-text-muted hover:text-accent-red" onClick={confirmDelete}>Delete</button>
              </Show>
              <span class="flex-1" />
              <span class="text-text-muted">Rounds pick a generator on the Round page.</span>
            </div>
          </Show>

          {/* Preview — see what this generator would draw, without touching a round. */}
          <div class="pt-2 border-t border-white/10 space-y-1.5">
            <div class="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                class="flex-1 whitespace-nowrap"
                disabled={!!previewBusy()}
                title="Draw one representative round from this generator (honors count + rules)"
                onClick={() => void runSample()}
              >
                <span class="inline-flex items-center gap-1.5">
                  <svg class={['w-3.5 h-3.5', { 'animate-spin': previewBusy() === 'round' }]} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  {previewBusy() === 'round' ? 'Drawing…' : 'Sample round'}
                </span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                class="flex-1 whitespace-nowrap"
                disabled={!!previewBusy()}
                title={`Scatter ${cloudSize()} points to show where targets tend to land`}
                onClick={() => void runDistribution()}
              >
                {previewBusy() === 'cloud' ? 'Sampling…' : 'Distribution'}
              </Button>
            </div>

            {/* Simulate — the only preview that shows what happens BETWEEN
                rounds, which is where a carry-over rule lives. */}
            <div class="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                class="flex-1 whitespace-nowrap"
                disabled={!!previewBusy()}
                title="Draw this many rounds back to back, each one carrying the ones before it"
                onClick={() => void runSimulation()}
              >
                <span class="inline-flex items-center gap-1.5">
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 5l7 7-7 7M5 5l7 7-7 7" />
                  </svg>
                  {previewBusy() === 'sim' ? 'Simulating…' : 'Simulate'}
                </span>
              </Button>
              <label class="flex items-center gap-1 text-[11px] text-text-muted flex-shrink-0" title="How many consecutive rounds to draw">
                <input
                  type="number"
                  min={MIN_SIM_ROUNDS}
                  max={MAX_SIMULATED_ROUNDS}
                  step="5"
                  class="w-14 px-1.5 py-1 bg-bg-tertiary border border-white/10 rounded text-text-primary text-right focus:outline-none focus:border-accent-blue/50"
                  value={simRounds()}
                  onChange={e => setSimRounds(clampSim(Number(e.currentTarget.value)))}
                />
                rounds
              </label>
            </div>

            {/* The run tells its own story on the map. The one thing it can't
                show is WHY it stopped early, so that alone stays in words. */}
            <Show when={simulation()?.stats.ranDry}>
              {dry => (
                <div class="px-2 py-1.5 rounded-lg bg-accent-orange/10 border border-accent-orange/25 text-[11px] text-accent-orange">
                  Ran out of room after {dry().afterRounds} round{dry().afterRounds === 1 ? '' : 's'} — {dry().message}
                </div>
              )}
            </Show>
            <div class="flex items-center justify-between gap-2 text-[11px]">
              <Show
                when={previewError()}
                fallback={<span class="text-text-muted truncate">Example only — nothing is saved.</span>}
              >
                <span class="text-accent-red truncate">{previewError()}</span>
              </Show>
              <div class="flex items-center gap-2 flex-shrink-0">
                <label class="flex items-center gap-1 text-text-muted" title="How many points the Distribution preview scatters">
                  <input
                    type="number"
                    min={MIN_CLOUD_SIZE}
                    max={MAX_CLOUD_SIZE}
                    step="50"
                    class="w-16 px-1.5 py-1 bg-bg-tertiary border border-white/10 rounded text-text-primary text-right focus:outline-none focus:border-accent-blue/50"
                    value={cloudSize()}
                    onChange={e => setCloudSize(clampCloud(Number(e.currentTarget.value)))}
                  />
                  pts
                </label>
                <Show when={previewActive()}>
                  <button class="text-text-muted hover:text-text-primary transition-colors" onClick={clearPreview} title="Clear the preview from the map">
                    Clear
                  </button>
                </Show>
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* ─── 1. WHAT — the shape of the round ─── */}
      <Card
        title="What to draw"
        collapsible
        storageKey="host_gen_generate"
        headerRight={<span class="text-[11px] text-text-muted truncate max-w-[10rem]">{whatSummary()}</span>}
      >
        <div class="space-y-3">
          <Tabs
            size="sm"
            tabs={[
              { id: 'point', label: 'Points' },
              { id: 'line', label: 'Lines' },
              { id: 'circle', label: 'Circles' },
            ]}
            activeTab={working.generation.targetMode}
            onTabChange={handleTargetModeChange}
          />

          <label class="block space-y-1">
            <span class="text-xs font-medium text-text-secondary">How many per round</span>
            <input
              type="number" min="1" max="100"
              class={inputClass}
              value={working.generation.targetCount}
              onInput={e => setGeneration('targetCount', Math.max(1, Math.min(100, Number(e.currentTarget.value) || 1)))}
            />
          </label>

          {/* Circles: the shared radius lives with the shape, not buried in rules */}
          <Show when={isCircle()}>
            <label class="block space-y-1">
              <span class="text-xs font-medium text-text-secondary">Circle radius ({getDistanceUnitLabel()})</span>
              <input
                type="number" min="1"
                class={inputClass}
                value={displayFromKm(working.generation.circleRadiusKm ?? 500)}
                onInput={e => setGenNum('circleRadiusKm', typedKm(e.currentTarget))}
              />
              <span class="block text-[11px] text-text-muted">Shared radius for every generated circle.</span>
            </label>
          </Show>

          {/* Lines: how the line is anchored */}
          <Show when={isLine()}>
            <div class="space-y-1">
              <span class="text-xs font-medium text-text-secondary">Anchor</span>
              <Tabs
                size="sm"
                tabs={[
                  { id: 'endpoints', label: 'Endpoints' },
                  { id: 'midpoint', label: 'Midpoint' },
                  { id: 'fixed', label: 'Fixed end' },
                  { id: 'pairs', label: 'Between points' },
                  { id: 'intersect', label: 'Intersects' },
                ]}
                activeTab={lineAnchor()}
                onTabChange={id => setGeneration('lineAnchor', id as GenLineAnchor)}
              />
              <p class="text-[11px] text-text-muted">
                {lineAnchor() === 'midpoint'
                  ? 'The midpoint is sampled (weighted, separated); ends come from the length range + a random direction.'
                  : lineAnchor() === 'fixed'
                  ? 'One end of every line is a fixed point below (cycling through them); the other end is sampled in the area.'
                  : lineAnchor() === 'pairs'
                  ? 'Every line is a unique pair drawn from the fixed points below — no sampling.'
                  : lineAnchor() === 'intersect'
                  ? (intersectPer() === 2
                    ? 'Every line passes through a unique pair of the fixed points below, extending a random distance beyond both.'
                    : 'Every line passes through a fixed point below (cycling through them); one end is sampled in the area, the other continues past the point.')
                  : 'Both ends are sampled in the area; the line must satisfy the constraints.'}
              </p>
              <Show when={lineAnchor() === 'intersect'}>
                <div class="flex items-center gap-2 pt-1">
                  <span class="text-[11px] text-text-muted whitespace-nowrap">Points per line</span>
                  <Tabs
                    size="sm"
                    tabs={[
                      { id: '1', label: '1 point' },
                      { id: '2', label: '2 points' },
                    ]}
                    activeTab={String(intersectPer())}
                    onTabChange={id => setGeneration('lineIntersectCount', id === '2' ? 2 : 1)}
                  />
                </div>
              </Show>
            </div>

            {/* Fixed / pairs: the anchor-point set */}
            <Show when={usesAnchors()}>
              <div class="space-y-1.5 pt-1">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-medium text-text-secondary">
                    Anchor points{anchorPoints().length > 0 ? ` (${anchorPoints().length})` : ''}
                  </span>
                  <Show when={anchorPoints().length > 0}>
                    <button class="text-[11px] text-text-muted hover:text-accent-red" onClick={clearLineAnchorPoints}>
                      Clear
                    </button>
                  </Show>
                </div>

                <Show
                  when={anchorPoints().length > 0}
                  fallback={<p class="text-[11px] text-text-muted">No points yet — paste coordinates below (a whole list at once works, one per line) or right-click the map → “Add line anchor here”.</p>}
                >
                  <ul class="space-y-1">
                    <For each={anchorPoints()}>
                      {(pt, i) => (
                        <li class="flex items-center gap-2 text-[11px] bg-bg-secondary/40 rounded px-2 py-1">
                          <span class="text-text-muted tabular-nums">{i() + 1}.</span>
                          <span class="flex-1 min-w-0 truncate text-text-secondary">
                            {pt.label ?? formatCoordinate(pt.lat, pt.lng, 6)}
                          </span>
                          <button
                            class="text-text-muted hover:text-accent-red flex-shrink-0"
                            title="Remove"
                            onClick={() => removeLineAnchorPoint(i())}
                          >✕</button>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>

                <div class="flex gap-1.5">
                  <input
                    type="text"
                    class={inputClass}
                    placeholder="Paste one or many coordinates…"
                    value={anchorInput()}
                    onInput={e => setAnchorInput(e.currentTarget.value)}
                    onPaste={handleAnchorPaste}
                    onKeyDown={e => { if (e.key === 'Enter') handleAddAnchor(); }}
                  />
                  <Button size="sm" variant="secondary" disabled={extractCoordinates(anchorInput()).length === 0} onClick={handleAddAnchor}>
                    Add
                  </Button>
                </div>
                <Show when={usesPairs()}>
                  <p class="text-[11px] text-text-muted">
                    {anchorPoints().length >= 2
                      ? `${(anchorPoints().length * (anchorPoints().length - 1)) / 2} unique line${(anchorPoints().length * (anchorPoints().length - 1)) / 2 === 1 ? '' : 's'} possible from ${anchorPoints().length} points.`
                      : 'Add at least 2 points to form a line.'}
                  </p>
                </Show>
              </div>
            </Show>
          </Show>
        </div>
      </Card>

      {/* ─── 2. WHERE — the area, and the odds within it ─── */}
      <Card
        title="Where it can land"
        collapsible
        storageKey="host_gen_dataset"
        headerRight={<span class="text-[11px] text-text-muted truncate max-w-[10rem]">{whereSummary()}</span>}
      >
        <div class="space-y-3">
          <Tabs
            size="sm"
            tabs={[
              { id: 'world', label: 'World' },
              { id: 'countries', label: 'Countries' },
              { id: 'custom', label: 'Custom' },
            ]}
            activeTab={datasetSource()}
            onTabChange={id => setDatasetSource(id as 'world' | 'countries' | 'custom')}
          />

          {/* Sample inside / outside / all */}
          <Show when={datasetSource() !== 'world'}>
            <div class="space-y-1">
              <Tabs
                size="sm"
                tabs={[{ id: 'inside', label: 'Inside' }, { id: 'outside', label: 'Outside' }, { id: 'all', label: 'All' }]}
                activeTab={datasetScope()}
                onTabChange={id => setDatasetScope(id as 'inside' | 'outside' | 'all')}
              />
              <p class="text-[11px] text-text-muted">
                {datasetScope() === 'inside'
                  ? 'Targets land inside the dataset.'
                  : datasetScope() === 'outside'
                    ? 'Targets land outside it — open water / off the shapes.'
                    : 'Targets land anywhere (or inside your draw areas); the dataset only biases them.'}
              </p>
            </div>
          </Show>

          {/* Countries: a live count — picking happens in the Regions list right here, or on the map */}
          <Show when={datasetSource() === 'countries' && usesRegions()}>
            <p class="text-[11px] text-text-muted">
              Pick countries in the list below or by clicking them on the map — {allCountriesSelected() ? `all ${countryCount()} selected` : `${countryCount()} selected`}.
            </p>
          </Show>

          {/* Custom GeoJSON source */}
          <Show when={datasetSource() === 'custom'}>
            <div class="space-y-2">
              <textarea
                class={`${inputClass} font-mono text-xs h-24 resize-y`}
                placeholder='Paste GeoJSON here (FeatureCollection, Feature, or Polygon)…'
                value={working.generation.customGeoJson}
                onInput={e => {
                  setGeneration('customGeoJson', e.currentTarget.value);
                  setGeneration('customGeoJsonName', 'pasted GeoJSON');
                }}
              />
              <div class="flex items-center gap-2">
                <label class="text-xs text-text-secondary cursor-pointer px-3 py-1.5 bg-bg-tertiary border border-white/10 rounded-lg hover:bg-white/5">
                  Upload file…
                  <input
                    type="file"
                    accept=".json,.geojson,application/geo+json,application/json"
                    class="hidden"
                    onChange={e => {
                      const file = e.currentTarget.files?.[0];
                      if (file) void handleGeoJsonFile(file);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
                <Show when={customStatus()}>
                  {status => (
                    <span class={`text-xs ${status().ok ? 'text-accent-green' : 'text-accent-red'}`}>
                      {status().message}
                    </span>
                  )}
                </Show>
              </div>
            </div>
          </Show>

          {/* Regions & odds — nested here so "where" is ONE place, mirroring the map */}
          <Show when={(isCountries() && usesRegions()) || (datasetSource() === 'custom' && genRegions().length > 0)}>
            <Card
              title="Regions & odds"
              level={2}
              collapsible
              storageKey="host_gen_weighting"
              headerRight={<span class="text-[11px] text-text-muted truncate max-w-[10rem]">{weightingSummary()}</span>}
            >
              <div class="space-y-3">
                {/* Balance */}
                <div class="space-y-1">
                  <span class="text-xs font-medium text-text-secondary">Balance</span>
                  <Tabs
                    size="sm"
                    tabs={[{ id: 'area', label: 'By area' }, { id: 'region', label: 'Region-equal' }]}
                    activeTab={working.generation.samplingMode ?? 'area'}
                    onTabChange={id => setGeneration('samplingMode', id as SamplingMode)}
                  />
                  <p class="text-[11px] text-text-muted">
                    {(working.generation.samplingMode ?? 'area') === 'area'
                      ? 'Bigger regions get more points.'
                      : 'Every region gets an equal share, regardless of size.'}
                  </p>
                </div>

                {/* Auto-weight: fill the weights from a property (shown live on the map) */}
                <Show when={numericProps().length > 0}>
                  <div class="space-y-1">
                    <span class="text-xs font-medium text-text-secondary">Auto-weight by</span>
                    <select
                      class={inputClass}
                      value={biasMode() === 'property' ? (working.generation.biasProperty ?? '') : ''}
                      onChange={e => {
                        const v = e.currentTarget.value;
                        if (!v) return setGeneration('biasMode', 'none');
                        setGeneration('biasMode', 'property');
                        setGeneration('biasProperty', v);
                      }}
                    >
                      <option value="">Nothing (set by hand)</option>
                      <For each={numericProps()}>{k => <option value={k}>{metricLabel(k)}</option>}</For>
                    </select>

                    <Show when={biasMode() === 'property' && working.generation.biasProperty}>
                      <div class="space-y-2 pl-2 border-l-2 border-white/10">
                        {/* Scale (how raw values spread to 0–1) */}
                        <div class="space-y-1">
                          <span class="text-[11px] text-text-muted">Scale</span>
                          <Tabs
                            size="sm"
                            tabs={[{ id: 'linear', label: 'Linear' }, { id: 'log', label: 'Log' }, { id: 'rank', label: 'Rank' }]}
                            activeTab={working.generation.biasScale ?? 'linear'}
                            onTabChange={id => setGeneration('biasScale', id as BiasScale)}
                          />
                        </div>

                        {/* Strength (contrast) + Floor (min weight) */}
                        <div class="grid grid-cols-2 gap-2">
                          <label class="block">
                            <span class="text-[11px] text-text-muted">Strength</span>
                            <input
                              type="number" min="0" step="0.5"
                              class={inputClass}
                              value={Math.abs(working.generation.biasStrength ?? 1)}
                              onInput={e => setGeneration('biasStrength', Math.max(0, Number(e.currentTarget.value) || 0))}
                            />
                          </label>
                          <label class="block" title="Minimum weight the least-favored region keeps (1 = uniform)">
                            <span class="text-[11px] text-text-muted">Floor (0–1)</span>
                            <input
                              type="number" min="0" max="1" step="0.05"
                              class={inputClass}
                              value={working.generation.biasFloor ?? 0.05}
                              onInput={e => setGeneration('biasFloor', Math.max(0, Math.min(1, Number(e.currentTarget.value) || 0)))}
                            />
                          </label>
                        </div>

                        {/* Invert + Clamp */}
                        <div class="flex items-center gap-5">
                          <Switch
                            checked={working.generation.biasInvert ?? false}
                            onChange={v => setGeneration('biasInvert', v)}
                            label="Invert (favor low)"
                          />
                          <Switch
                            checked={working.generation.biasClamp ?? false}
                            onChange={v => setGeneration('biasClamp', v)}
                            label="Clamp outliers"
                          />
                        </div>

                        <p class="text-[11px] text-text-muted">{biasExplain()}</p>
                      </div>
                    </Show>
                  </div>
                </Show>

                {/* Region list — same actions as the map; click toggles, × sets weight */}
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-medium text-text-secondary">{isCountries() ? 'Countries' : 'Shapes'}</span>
                    <div class="flex items-center gap-2 text-[11px]">
                      <Show when={isCountries()}>
                        <button
                          class="text-accent-blue hover:text-accent-blue/80 disabled:opacity-40 disabled:cursor-default"
                          disabled={allCountriesSelected()}
                          onClick={selectAllCountries}
                        >Select all</button>
                        <button
                          class="text-accent-blue hover:text-accent-blue/80 disabled:opacity-40 disabled:cursor-default"
                          disabled={!allCountriesSelected() && selectedCount() === 0}
                          onClick={clearAllCountries}
                        >Clear all</button>
                      </Show>
                      <Show when={(working.generation.regionWeights ?? []).length > 0}>
                        <button class="text-accent-blue hover:text-accent-blue/80" onClick={resetRegionWeights}>Reset weights</button>
                      </Show>
                      <span class="text-text-muted">click the map too</span>
                    </div>
                  </div>

                  <Show when={isCountries()}>
                    <input
                      class={inputClass}
                      placeholder="Search countries…"
                      value={countrySearch()}
                      onInput={e => setCountrySearch(e.currentTarget.value)}
                    />
                    <Show when={props.countriesLoading()}>
                      <div class="text-xs text-text-muted py-2">Loading country boundaries…</div>
                    </Show>
                  </Show>

                  <div class="max-h-64 overflow-y-auto rounded-lg border border-white/10 divide-y divide-white/5">
                    <For each={regionRows()} fallback={<div class="text-xs text-text-muted px-2.5 py-2">No regions.</div>}>
                      {row => (
                        <div
                          class={`flex items-center gap-2 px-2.5 py-1.5 text-sm transition-colors ${focusedRegion() === row.key ? 'bg-accent-blue/10' : ''} ${regionOn(row.key) ? '' : 'opacity-45'}`}
                          onMouseEnter={() => setFocusedRegion(row.key)}
                          onMouseLeave={() => setFocusedRegion(null)}
                        >
                          <button class="flex items-center gap-2 flex-1 min-w-0 text-left" onClick={() => toggleRegion(row.key)}>
                            {regionEye(row.key)}
                            <Show when={row.flag}><span>{row.flag}</span></Show>
                            <span class="text-text-primary truncate">{row.name}</span>
                          </button>
                          <Show when={regionOn(row.key)}>
                            <label class="flex items-center gap-1 flex-shrink-0" title="Weight — 1 = normal, higher = more likely">
                              <span class="text-[10px] text-text-muted">×</span>
                              <input
                                type="number" min="0" step="0.5"
                                class="w-14 px-1.5 py-0.5 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary focus:outline-none focus:border-accent-blue/50"
                                value={regionWeight(row.key)}
                                onInput={e => setRegionWeight(row.key, Math.max(0, Number(e.currentTarget.value) || 0))}
                              />
                            </label>
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                  <p class="text-[11px] text-text-muted">The map shows these as a heatmap — brighter = more likely.</p>
                </div>
              </div>
            </Card>
          </Show>
        </div>
      </Card>

      {/* ─── 3. Rules (the constraints) ─── */}
      <Card
        title="Rules"
        collapsible
        defaultCollapsed
        storageKey="host_gen_constraints"
        headerRight={<span class="text-[11px] text-text-muted truncate max-w-[10rem]">{constraintsSummary()}</span>}
      >
        <div class="space-y-4">
          {/* Separation — all target types */}
          <div class="space-y-1.5">
            <span class="text-xs font-medium text-text-secondary">Separation between targets</span>
            <div class="grid grid-cols-2 gap-2">
              <label class="block">
                <span class="text-[11px] text-text-muted">Min ({getDistanceUnitLabel()})</span>
                <input
                  type="number" min="0"
                  class={inputClass}
                  value={displayFromKm(working.generation.minSeparationKm ?? 0)}
                  onInput={e => setGeneration('minSeparationKm', typedKm(e.currentTarget))}
                />
              </label>
              <label class="block">
                <span class="text-[11px] text-text-muted">Max (0 = off)</span>
                <input
                  type="number" min="0"
                  class={inputClass}
                  value={displayFromKm(working.generation.maxSeparationKm ?? 0)}
                  onInput={e => setGenNum('maxSeparationKm', typedKm(e.currentTarget))}
                />
              </label>
            </div>
            <p class="text-[11px] text-text-muted">Min keeps targets apart; max keeps each within reach of a neighbor.</p>
          </div>

          {/* Line-only: length (primary) + collapsible path rules (secondary) */}
          <Show when={isLine()}>
            <div class="space-y-1.5">
              <span class="text-xs font-medium text-text-secondary">
                Line length ({getDistanceUnitLabel()}){['midpoint', 'intersect'].includes(working.generation.lineAnchor ?? 'endpoints') ? ' — random in range' : ''}
              </span>
              <div class="grid grid-cols-2 gap-2">
                <label class="block">
                  <span class="text-[11px] text-text-muted">Min (0 = off)</span>
                  <input type="number" min="0" class={inputClass}
                    value={displayFromKm(working.generation.minLineLengthKm ?? 0)}
                    onInput={e => setGenNum('minLineLengthKm', typedKm(e.currentTarget))} />
                </label>
                <label class="block">
                  <span class="text-[11px] text-text-muted">Max (0 = off)</span>
                  <input type="number" min="0" class={inputClass}
                    value={displayFromKm(working.generation.maxLineLengthKm ?? 0)}
                    onInput={e => setGenNum('maxLineLengthKm', typedKm(e.currentTarget))} />
                </label>
              </div>
            </div>
            <Card
              title="Line path rules"
              level={2}
              collapsible
              defaultCollapsed
              storageKey="host_gen_line_rules"
              headerRight={<span class="text-[11px] text-text-muted truncate max-w-[8rem]">{linePathSummary()}</span>}
            >
              <div class="space-y-4">
                {/* Boundaries — how the line's PATH relates to the area's shapes.
                    Neutral wording: the boundaries are whatever the dataset says —
                    countries, custom shapes, or land when nothing is selected. */}
                <div class="space-y-2">
                  <span class="text-xs font-medium text-text-secondary">Boundaries</span>
                  <label class="block">
                    <span class="text-[11px] text-text-muted">
                      Min length inside {hasRegions() ? 'the boundaries' : 'land'} ({getDistanceUnitLabel()}, 0 = off)
                    </span>
                    <input type="number" min="0" class={inputClass}
                      value={displayFromKm(working.generation.minLineLandKm ?? 0)}
                      onInput={e => setGenNum('minLineLandKm', typedKm(e.currentTarget))} />
                    <span class="block text-[11px] text-text-muted">
                      At least this much of the line must run inside {hasRegions() ? 'your selected regions' : 'land'}.
                    </span>
                  </label>
                  <Switch
                    checked={working.generation.lineKeepWithinRegions ?? false}
                    onChange={v => setGeneration('lineKeepWithinRegions', v)}
                    label="Keep within boundaries"
                    description={<>Discards any line that leaves {hasRegions() ? 'your selected regions' : 'land'} (e.g. crosses water).</>}
                  />
                </div>

                {/* Regions spanned */}
                <div class="space-y-1.5">
                  <span class="text-xs font-medium text-text-secondary">Regions spanned</span>
                  <div class="grid grid-cols-2 gap-2">
                    <label class="block">
                      <span class="text-[11px] text-text-muted">Min (0 = off)</span>
                      <input type="number" min="0" class={inputClass}
                        value={working.generation.minRegionsTouched ?? 0}
                        onInput={e => setGenNum('minRegionsTouched', Number(e.currentTarget.value))} />
                    </label>
                    <label class="block">
                      <span class="text-[11px] text-text-muted">Max (0 = off)</span>
                      <input type="number" min="0" class={inputClass}
                        value={working.generation.maxRegionsTouched ?? 0}
                        onInput={e => setGenNum('maxRegionsTouched', Number(e.currentTarget.value))} />
                    </label>
                  </div>
                  <p class="text-[11px] text-text-muted">
                    Counts {hasRegions() ? 'your selected regions' : 'countries'} the great-circle line passes through.
                  </p>
                </div>

                {/* Crossings */}
                <Switch
                  checked={working.generation.lineNoIntersect ?? false}
                  onChange={v => setGeneration('lineNoIntersect', v)}
                  label="No lines may intersect"
                  description={lineAnchor() === 'intersect'
                    ? 'Discards any line that crosses one already placed. Anchors sit inside intersect lines, so lines through the same point genuinely cross there.'
                    : 'Discards any line that crosses one already placed. Lines sharing a fixed anchor still count as touching, not crossing.'}
                />
              </div>
            </Card>
          </Show>

          {/* Areas & no-pick zones — spatial include / exclude (all modes) */}
          <Card
            title="Areas & no-pick zones"
            level={2}
            collapsible
            defaultCollapsed
            storageKey="host_gen_areas"
            headerRight={<span class="text-[11px] text-text-muted">{areasSummary()}</span>}
          >
            <div class="space-y-3">
              {/* Draw include / exclude on the map */}
              <div class="space-y-1.5">
                <div class="grid grid-cols-2 gap-2">
                  <Button size="sm" variant="secondary" onClick={() => props.onDraw('include')}>Draw include</Button>
                  <Button size="sm" variant="secondary" onClick={() => props.onDraw('exclude')}>Draw exclude</Button>
                </div>
                <p class="text-[11px] text-text-muted">
                  Click points on the map, right-click to finish. Include keeps only points inside it and selects the countries it covers.
                </p>
              </div>

              {/* No-pick zones list */}
              <div class="space-y-1.5">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-medium text-text-secondary">No-pick zones</span>
                  <div class="flex items-center gap-2">
                    <button class="text-[11px] text-accent-blue hover:text-accent-blue/80" onClick={() => addCircleExclusion({ lat: 0, lng: 0 }, 0)}>+ Circle</button>
                    <button class="text-[11px] text-accent-blue hover:text-accent-blue/80" onClick={() => addGeoJsonExclusion()}>+ GeoJSON</button>
                  </div>
                </div>
                <Show
                  when={exclusions().length > 0}
                  fallback={<p class="text-[11px] text-text-muted">No zones yet — add a circle or GeoJSON to keep targets out of an area.</p>}
                >
                  <div class="space-y-1.5">
                    <For each={exclusions()}>
                      {zone => (
                        <div class="px-2.5 py-2 rounded-lg bg-bg-tertiary/40 border border-white/10 space-y-1.5">
                          <div class="flex items-center gap-2">
                            <span title={zone.enabled ? 'Active' : 'Disabled'}>
                              <Switch
                                checked={zone.enabled}
                                onChange={v => updateExclusion(zone.id, { enabled: v })}
                              />
                            </span>
                            <span class="text-[11px] font-medium text-text-secondary flex-1">
                              {zone.kind === 'circle' ? 'Circle' : (zone.name || 'GeoJSON')}
                            </span>
                            <button
                              class="text-text-muted hover:text-accent-red flex-shrink-0"
                              title="Remove zone"
                              onClick={() => removeExclusion(zone.id)}
                            >
                              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                              </svg>
                            </button>
                          </div>
                          <Show when={zone.kind === 'circle'}>
                            <div class="grid grid-cols-3 gap-1.5">
                              <input
                                type="number" step="any" placeholder="lat"
                                class="px-1.5 py-1 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary focus:outline-none focus:border-accent-blue/50"
                                value={zone.center?.lat ?? 0}
                                onInput={e => updateExclusion(zone.id, { center: { lat: Number(e.currentTarget.value) || 0, lng: zone.center?.lng ?? 0 } })}
                              />
                              <input
                                type="number" step="any" placeholder="lng"
                                class="px-1.5 py-1 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary focus:outline-none focus:border-accent-blue/50"
                                value={zone.center?.lng ?? 0}
                                onInput={e => updateExclusion(zone.id, { center: { lat: zone.center?.lat ?? 0, lng: Number(e.currentTarget.value) || 0 } })}
                              />
                              <label class="flex items-center gap-1">
                                <input
                                  type="number" min="0" step="any" placeholder={getDistanceUnitLabel()}
                                  class={`w-full px-1.5 py-1 bg-bg-tertiary border rounded text-xs text-text-primary focus:outline-none focus:border-accent-blue/50 ${(zone.radiusKm ?? 0) > 0 ? 'border-white/10' : 'border-accent-orange/40'}`}
                                  value={displayFromKm(zone.radiusKm ?? 0)}
                                  onInput={e => updateExclusion(zone.id, { radiusKm: typedKm(e.currentTarget) })}
                                />
                                <span class="text-[10px] text-text-muted">{getDistanceUnitLabel()}</span>
                              </label>
                            </div>
                          </Show>
                          <Show when={zone.kind === 'geojson'}>
                            <textarea
                              class={`${inputClass} font-mono text-[11px] h-16 resize-y`}
                              placeholder="Paste GeoJSON to keep targets out of…"
                              value={zone.geoJson ?? ''}
                              onInput={e => updateExclusion(zone.id, { geoJson: e.currentTarget.value })}
                            />
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </div>
          </Card>

          {/* Avoid recent rounds — the round timeline as a constraint on this
              draw. The rule lives on the generator; the history comes from the
              rounds, and is materialized into masks/weights at draw time. */}
          <Card
            title="Avoid recent rounds"
            level={2}
            collapsible
            defaultCollapsed
            storageKey="host_gen_carryover"
            headerRight={<span class="text-[11px] text-text-muted">{carrySummary()}</span>}
          >
            <div class="space-y-3">
              <label class="flex items-center gap-2">
                <span class="text-xs font-medium text-text-secondary flex-1">Look back</span>
                <input
                  type="number" min="0" max="50"
                  class="w-16 px-2 py-1 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary text-right focus:outline-none focus:border-accent-blue/50"
                  value={carry().lookback}
                  onInput={e => setCarryOver({ lookback: Math.max(0, Math.min(50, Number(e.currentTarget.value) || 0)) })}
                />
                <span class="text-[11px] text-text-muted w-24">rounds (0 = off)</span>
              </label>

              <div class="space-y-1.5">
                {/* Distance carve-out */}
                <div class="flex items-center gap-2">
                  <span class="text-xs text-text-secondary flex-1">Keep away</span>
                  <Show when={carryRadius() !== 'off'}>
                    <label class="flex items-center gap-1">
                      <input
                        type="number" min="0" step="10"
                        class="w-20 px-2 py-1 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary text-right focus:outline-none focus:border-accent-blue/50"
                        value={displayFromKm(carry().radiusKm ?? 0)}
                        onInput={e => setCarryOver({ radiusKm: typedKm(e.currentTarget) })}
                      />
                      <span class="text-[10px] text-text-muted">{getDistanceUnitLabel()}</span>
                    </label>
                  </Show>
                  <select
                    class={strengthClass}
                    value={carryRadius()}
                    onChange={e => {
                      const v = e.currentTarget.value as CarryOverStrength;
                      // Turning it on with no radius yet is a no-op rule — start
                      // somewhere sensible rather than silently doing nothing.
                      setCarryOver({ radius: v, ...(v !== 'off' && !(carry().radiusKm ?? 0) ? { radiusKm: 500 } : {}) });
                    }}
                  >
                    <For each={STRENGTHS}>{s => <option value={s.value}>{s.label}</option>}</For>
                  </select>
                </div>

                {/* Region carve-out — only meaningful where the dataset has regions */}
                <div class="flex items-center gap-2">
                  <span class="text-xs text-text-secondary flex-1">
                    Same {isCountries() ? 'country' : 'region'}
                  </span>
                  <select
                    class={[strengthClass, { 'opacity-40': !hasRegions() }]}
                    disabled={!hasRegions()}
                    title={hasRegions() ? undefined : 'This dataset has no regions to avoid — pick Countries or a custom area.'}
                    value={carryRegion()}
                    onChange={e => setCarryOver({ region: e.currentTarget.value as CarryOverStrength })}
                  >
                    <For each={STRENGTHS}>{s => <option value={s.value}>{s.label}</option>}</For>
                  </select>
                </div>
              </div>

              {/* Discourage details — shared, and only once either side asks for them */}
              <Show when={carrySoft()}>
                <div class="space-y-2 pl-2 border-l-2 border-white/10">
                  <label class="flex items-center gap-2">
                    <span class="text-[11px] text-text-muted flex-1">Odds at the centre</span>
                    <input
                      type="number" min="0" max="100" step="5"
                      class="w-16 px-2 py-1 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary text-right focus:outline-none focus:border-accent-blue/50"
                      value={Math.round((carry().minWeight ?? 0.2) * 100)}
                      onInput={e => setCarryOver({ minWeight: Math.max(0, Math.min(1, (Number(e.currentTarget.value) || 0) / 100)) })}
                    />
                    <span class="text-[10px] text-text-muted w-24">% of normal</span>
                  </label>
                  <Show when={carryRadius() === 'discourage'}>
                    <div class="space-y-1">
                      <span class="text-[11px] text-text-muted">Falloff to the edge</span>
                      <Tabs
                        size="sm"
                        tabs={[
                          { id: 'linear', label: 'Linear' },
                          { id: 'squared', label: 'Squared' },
                          { id: 'rooted', label: 'Rooted' },
                          { id: 'log', label: 'Log' },
                        ]}
                        activeTab={carry().falloff ?? 'linear'}
                        onTabChange={id => setCarryOver({ falloff: id as CurveShape })}
                      />
                      <p class="text-[11px] text-text-muted">
                        Squared keeps the penalty strong most of the way out; rooted lifts it back to
                        normal quickly. Regions have no distance, so this only shapes the radius.
                      </p>
                    </div>
                  </Show>
                </div>
              </Show>

              <p class="text-[11px] text-text-muted">{carryExplain()}</p>
              <Show when={carryRegionWipeout()}>
                <p class="text-[11px] text-accent-orange">
                  That rules out every region you're sampling — nothing could be drawn. Shorten the
                  look-back, switch the region rule to Discourage, or widen the selection.
                </p>
              </Show>
            </div>
          </Card>

        </div>
      </Card>
    </>
  );
}
