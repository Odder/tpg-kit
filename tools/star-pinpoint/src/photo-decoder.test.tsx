// The page opens photos through the site's decoder (D41, D60): openPhoto's `decode` is the shell's
// photoDecoder(), as on Pinpoint. A HEIC the browser can't show goes to the site's decode Worker and
// its JPEG is analysed; on a site without one it fails as a failed decode does. The equivalence cases
// open JPEGs only, which never reach it.
import { makeHeif, makeJpeg } from '../../../packages/browser/src/photos/photo-files.test-utils';
import { describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import StarPinpoint from './StarPinpoint';
import { pickCase } from './star-pinpoint.cases.test-utils';

const site = vi.hoisted(() => ({ decode: undefined as undefined | ((kind: string, file: File) => Promise<Blob>), calls: [] as string[] }));
vi.mock('maplibre-gl', () => import('../../../ui/map/src/fake-maplibre.test-utils'));
vi.mock('@tpg-kit/map', async (importOriginal) => {
  const map = await importOriginal<typeof import('@tpg-kit/map')>();
  const { makeMapProbe } = await import('./map-probe.test-utils');
  return { ...map, Map: makeMapProbe(map.MapProvider) };
});
vi.mock('@tpg-kit/shell', () => ({ installedSite: () => ({ name: "Cellery's TPG Tools" }) }));
vi.mock('@tpg-kit/shell/photos', () => ({ photoDecoder: () => site.decode }));

const heic = () => new File([makeHeif(null)], 'synthetic-night.heic', { type: 'image/heic' });

describe("the site's photo decoder", () => {
  it('decodes a HEIC the browser cannot show, and the decoded photo goes to the star Worker', async () => {
    site.calls = [];
    site.decode = async (kind, file) => {
      site.calls.push(`${kind} ${file.name}`);
      return new Blob([makeJpeg(1600, 1200)], { type: 'image/jpeg' });
    };
    const run = await play(pickCase({ StarPinpoint }, 'a HEIC', heic(), /I found only 3 stars/));
    expect(site.calls).toEqual(['heif synthetic-night.heic']);
    expect(run.log).toContain('img load blob:case/2 1600x1200');
    expect(run.log.some((l) => l.startsWith('worker gets ') && l.includes('"type":"analyze"') && l.includes('image/jpeg'))).toBe(true);
  });

  it("on a site without a decode Worker, says it couldn't decode the HEIC", async () => {
    site.decode = undefined;
    const run = await play(pickCase({ StarPinpoint }, 'a HEIC, no decoder', heic(), /couldn't decode/));
    expect(run.frames[1].dom).toContain('"I couldn\'t decode that HEIC file — export it as JPEG and try again."');
  });
});
