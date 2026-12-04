// The page opens photos through the site's decoder (D41, D60): openPhoto's `decode` is the shell's
// photoDecoder(), so a HEIC the browser can't show goes to the site's decode Worker, and on a site
// without one it fails as a failed decode does. The equivalence cases open JPEGs only, which never
// reach it.
import { makeHeif, makeJpeg } from '../../../packages/browser/src/photos/photo-files.test-utils';
import { describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import Pinpoint from './Pinpoint';
import { pickCase } from './pinpoint.cases.test-utils';

const site = vi.hoisted(() => ({ decode: undefined as undefined | ((kind: string, file: File) => Promise<Blob>), calls: [] as string[] }));
vi.mock('maplibre-gl', () => import('./maplibre.test-utils'));
vi.mock('@tpg-kit/map', async (importOriginal) => {
  const map = await importOriginal<typeof import('@tpg-kit/map')>();
  const { makeMapProbe } = await import('./map-probe.test-utils');
  return { ...map, Map: makeMapProbe(map.MapProvider) };
});
vi.mock('@tpg-kit/shell/markdown', () => import('./markdown-probe.test-utils'));
vi.mock('@tpg-kit/shell/photos', () => ({ photoDecoder: () => site.decode }));

const heic = () => new File([makeHeif(null)], 'synthetic.heic', { type: 'image/heic' });

describe("the site's photo decoder", () => {
  it('decodes a HEIC the browser cannot show, and the page shows the result', async () => {
    site.calls = [];
    site.decode = async (kind, file) => {
      site.calls.push(`${kind} ${file.name}`);
      return new Blob([makeJpeg(640, 480)], { type: 'image/jpeg' });
    };
    const run = await play(pickCase({ Pinpoint }, 'a HEIC', heic(), /Replace photo/));
    expect(site.calls).toEqual(['heif synthetic.heic']);
    expect(run.log).toContain('img load blob:case/2 640x480');
    expect(run.frames[1].dom).toContain('alt="synthetic.heic"');
  });

  it("on a site without a decode Worker, says it couldn't decode the HEIC", async () => {
    site.decode = undefined;
    const run = await play(pickCase({ Pinpoint }, 'a HEIC, no decoder', heic(), /couldn't decode/));
    expect(run.frames[1].dom).toContain('"I couldn\'t decode that HEIC file — export it as JPEG and try again."');
  });
});
