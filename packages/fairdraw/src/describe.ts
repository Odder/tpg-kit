/**
 * describe.ts — turn a contract into a plain-language list of what it generates.
 * Shared by the online verifier route and the offline single-file verifier so
 * both explain a draw identically. "Exactly what's being generated", in words.
 */

import { countriesLoaded } from '@tpg-kit/targets';
import type { GenerationSettings } from '@tpg-kit/targets';
import type { FairDrawContract } from './contract';

/**
 * Human label for a draw's area. Inlined from formatters.areaLabel (rather than
 * imported) so this module — and the offline verifier that uses it — stays free
 * of the url-state / WASM import chain that formatters pulls in.
 */
function areaLabel(g: GenerationSettings): string {
  switch (g.area) {
    case 'world':
      return 'Whole world';
    case 'land':
      return 'Land only';
    case 'water':
      return 'Water only';
    case 'countries': {
      const countries = countriesLoaded();
      const names = g.countryCodes.map((key) => countries?.find((c) => c.key === key)?.name ?? key);
      if (names.length === 0) return 'Countries (none selected)';
      if (names.length <= 4) return names.join(', ');
      return `${names.slice(0, 3).join(', ')} +${names.length - 3} more`;
    }
    case 'custom':
      return g.customGeoJsonName || 'Custom area';
  }
}

/** "500 km", "1,200 km", "0.5 km" — a distance in the app's usual style. */
function km(v: number): string {
  return `${v.toLocaleString(undefined, { maximumFractionDigits: 1 })} km`;
}

export function describeContract(c: FairDrawContract): string[] {
  const g = c.generation;
  const noun = g.targetMode === 'line' ? 'line' : g.targetMode === 'circle' ? 'circle' : 'point';
  const nouns = `${noun}s`;
  const bits: string[] = [];

  // What + where, in one line: "3 lines somewhere in Land only".
  const where = g.datasetScope === 'outside' ? `outside ${areaLabel(g)}` : `in ${areaLabel(g)}`;
  bits.push(`${g.targetCount} ${g.targetCount === 1 ? noun : nouns} placed ${where}`);

  // Circle radius — exact, not "constrained".
  if (g.targetMode === 'circle') {
    bits.push(`Each circle has a ${km(g.circleRadiusKm ?? 500)} radius`);
  }

  // Line length — the headline case the summary was too vague about.
  if (g.targetMode === 'line') {
    const min = g.minLineLengthKm ?? 0;
    const max = g.maxLineLengthKm ?? 0;
    if (min > 0 && max > 0) bits.push(`Every line is between ${km(min)} and ${km(max)} long`);
    else if (min > 0) bits.push(`Every line is at least ${km(min)} long`);
    else if (max > 0) bits.push(`Every line is at most ${km(max)} long`);
    if ((g.minRegionsTouched ?? 0) > 0 && (g.maxRegionsTouched ?? 0) > 0)
      bits.push(`Each line crosses between ${g.minRegionsTouched} and ${g.maxRegionsTouched} regions`);
    else if ((g.minRegionsTouched ?? 0) > 0) bits.push(`Each line crosses at least ${g.minRegionsTouched} region${g.minRegionsTouched === 1 ? '' : 's'}`);
    else if ((g.maxRegionsTouched ?? 0) > 0) bits.push(`Each line crosses at most ${g.maxRegionsTouched} region${g.maxRegionsTouched === 1 ? '' : 's'}`);
    if ((g.minLineLandKm ?? 0) > 0) bits.push(`At least ${km(g.minLineLandKm!)} of each line runs over land`);
    if (g.lineKeepWithinRegions) bits.push('Every line stays inside the area — never crossing open water');
    if (g.lineNoIntersect) bits.push('No two lines cross each other');
  }

  // Spacing between targets.
  if ((g.minSeparationKm ?? 0) > 0) bits.push(`No two ${nouns} land within ${km(g.minSeparationKm)} of each other`);
  if ((g.maxSeparationKm ?? 0) > 0) bits.push(`Every ${noun} lands within ${km(g.maxSeparationKm!)} of a neighbour`);

  // How the area is sampled.
  if ((g.samplingMode ?? 'area') === 'region') bits.push('Every region is equally likely — not weighted by size');
  if ((g.biasMode ?? 'none') === 'property' && g.biasProperty) bits.push(`Weighted towards higher “${g.biasProperty}”`);

  // Carve-outs. Zones carried in from earlier rounds are counted separately —
  // "avoiding 12 no-pick zones" is alarming until you know they're just the
  // last few rounds' targets, which is the whole point of saying so.
  const enabled = (g.exclusions ?? []).filter((z) => z.enabled);
  const carried = enabled.filter((z) => z.source === 'carryOver');
  const own = enabled.length - carried.length;
  if (own > 0) bits.push(`Avoiding ${own} no-pick zone${own === 1 ? '' : 's'}`);
  if (carried.length > 0) {
    const soft = carried.every((z) => z.mode === 'discourage');
    const radius = carried[0].radiusKm ?? 0;
    bits.push(
      `${soft ? 'Steering away from' : 'Staying at least'} ${km(radius)} ${soft ? '' : 'from '}` +
        `${carried.length} recent round target${carried.length === 1 ? '' : 's'}`,
    );
  }
  const damped = (g.regionWeights ?? []).filter((w) => w.weight === 0).length;
  if (damped > 0) bits.push(`${damped} region${damped === 1 ? '' : 's'} switched off`);

  return bits;
}
