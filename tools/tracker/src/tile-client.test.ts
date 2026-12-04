// The Explorer's tile client claims `tpgexplorer://` on first use, not when its module loads:
// @tpg-kit/maplibre throws on a second claim on the same MapLibre (packages/maplibre/src/protocol.ts),
// so a client made at load would make a dev server's hot reload of the module throw. maplibre-gl here is a
// stand-in protocol registry; whether `tpgexplorer://` is claimed is asked of
// createSubmissionTileClient itself, which throws while another client holds the claim.
import { createSubmissionTileClient } from '@tpg-kit/maplibre/explorer';
import { describe, expect, it, vi } from 'vitest';

const registry = vi.hoisted(() => ({ added: [] as string[], removed: [] as string[] }));
vi.mock('maplibre-gl', () => ({
  default: {
    addProtocol: (name: string) => void registry.added.push(name),
    removeProtocol: (name: string) => void registry.removed.push(name),
  },
}));
const maplibregl = (await import('maplibre-gl')).default;
const noWorker = () => {
  throw new Error('no Worker here');
};
/** Is `tpgexplorer://` free on maplibre-gl? A client is made and disposed if it is. */
const free = () => {
  try {
    createSubmissionTileClient(maplibregl, noWorker).dispose();
    return true;
  } catch (err) {
    expect(String(err)).toContain('tpgexplorer:// is already claimed');
    return false;
  }
};

describe("the Explorer's tile client", () => {
  it('claims tpgexplorer:// on its first call, not when it loads; a second load (a hot reload) loads', async () => {
    const tiles = await import('./explorer/tile-client');
    expect(free()).toBe(true);
    const added = registry.added.length;
    expect(tiles.submissionTileUrl(3)).toBe('tpgexplorer://3/{z}/{x}/{y}');
    expect(registry.added.slice(added)).toEqual(['tpgexplorer']);
    expect(free()).toBe(false);
    // the same client for every call: one claim, the protocol added once
    expect(tiles.submissionTileUrl(4)).toBe('tpgexplorer://4/{z}/{x}/{y}');
    expect(registry.added.slice(added)).toEqual(['tpgexplorer']);
    // the module evaluated again beside the first (as a dev server re-evaluates it), the claim held
    const again = './explorer/tile-client.ts?again';
    await expect(import(/* @vite-ignore */ again)).resolves.toBeDefined();
  });
});
