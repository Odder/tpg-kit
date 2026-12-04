// Pinpoint's two stored keys, tpg_pinpoint_view_depth_km (Pinpoint.tsx) and tpg_pinpoint_tilt_tip_seen
// (pinpoint/PhotoPane.tsx), and the manifest's Storage tab rule (order 150) that covers them, as it covers
// the saved camera presets and lens calibrations @tpg-kit/browser/photos keeps for the page.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/pinpoint-goldens.json';
import tool from './tool';

const KEYS = { viewDepth: 'tpg_pinpoint_view_depth_km', tipSeen: 'tpg_pinpoint_tilt_tip_seen' };
const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

describe("Pinpoint's stored keys", () => {
  it('are the ones Pinpoint.tsx and PhotoPane.tsx define', () => {
    expect(source('./Pinpoint.tsx')).toContain(`const VIEW_DEPTH_KEY = '${KEYS.viewDepth}';`);
    expect(source('./pinpoint/PhotoPane.tsx')).toContain(`const TIP_KEY = '${KEYS.tipSeen}';`);
  });

  it.skipIf(recording())('hold what the page leaves in them, as recorded', () => {
    const cases = (goldenFile as { cases: Record<string, { storage: Record<string, string> }> }).cases;
    const opened = Object.entries(cases).find(([id]) => id.startsWith('a photo opened'))![1];
    expect(opened.storage[KEYS.viewDepth]).toBe('12');
    expect(opened.storage[KEYS.tipSeen]).toBe('1');
  });

  it("are the manifest's Storage tab rule's, at order 150", () => {
    expect(tool.storage).toHaveLength(1);
    const [rule] = tool.storage!;
    expect({ id: rule.id, order: rule.order, label: rule.label, reclaimable: rule.reclaimable }).toEqual({
      id: 'pinpoint',
      order: 150,
      label: 'Pinpoint',
      reclaimable: false,
    });
    for (const key of [KEYS.viewDepth, KEYS.tipSeen, 'tpg_pinpoint_camera_profiles', 'tpg_pinpoint_lens_profiles']) expect(rule.test(key)).toBe(true);
    for (const key of ['tpg_settings', 'tpg_proximity_setups', 'pinpoint_view_depth_km']) expect(rule.test(key)).toBe(false);
  });
});
