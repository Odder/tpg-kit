// The star Worker's message round trip, entry to entry: this tool's entry (sky.worker.ts:
// @tpg-kit/sky's handler over its data files, @tpg-kit/browser's decodeLuminance), loaded fresh as a
// Worker would load it, sent the stories' messages and fed their synthetic skies. The cases are
// @tpg-kit/browser's star-worker stories (its sky.golden.test-utils.ts: the synthetic skies drawn into
// a canvas a case drives, the catalogue's fetch recorded, the solver's clock stepped), a few of them: a
// sky that solves and its fixes, the skies that can't solve, the catalogue failing and then loading,
// and messages before an analysis. That package pins the handler itself on all twelve; these pin the
// entry.
//
// The test hands over `load`, which imports the Worker module afresh (vi.resetModules first). The
// module meets `self` as a Worker would: `self.postMessage` is the case's post and `self.fetch` the
// case's recording fetch; what it sets as `self.onmessage` gets the requests. It runs in node (as
// @tpg-kit/browser's stories do), where `self` is the global scope, as in a Worker.
import { digest } from '../../../packages/browser/src/golden.test-utils';
import { type MakeSkyHandler, SKY_STORIES, skyHandlerCase } from '../../../packages/browser/src/workers/sky.golden.test-utils';

/** The stories played, by name (@tpg-kit/browser's SKY_STORIES). */
export const STORY_NAMES = [
  'a phone sky that solves, then its fixes',
  'too few stars, just enough, plain noise, random dots, then a fix with no analysis left',
  'the catalogue fails over HTTP, then loads',
  'a fix before any analysis, and messages of no known type',
];

// biome-ignore lint/suspicious/noExplicitAny: a Worker's global scope and its messages, structurally.
type Any = any;

/** What came back, in order: each reply's type, id and outcome (the transcript's digest has the rest). */
const outcome = (msg: Any) =>
  msg.type === 'analyzed'
    ? `analyzed ${msg.id}: ${msg.detections.length} stars, ${msg.plate ? `solved, ${msg.plate.matched} matched` : 'no plate'}`
    : msg.type === 'fixed'
      ? `fixed ${msg.id}: ${msg.result ? msg.result.quality : 'null'}`
      : msg.type === 'error'
        ? `error ${msg.id}: ${msg.message}`
        : `${msg.type} ${msg.id}${msg.stage ? ` ${msg.stage}` : ''}`;

export interface RoundTrip {
  /** SHA-256 of the whole transcript (every message both ways, each fetch and canvas call), in letters. */
  digest: string;
  replies: string[];
}

/** Every story through a side's Worker module, loaded fresh for each. */
export async function roundTrips(load: () => Promise<unknown>): Promise<Record<string, RoundTrip>> {
  const g = globalThis as Any;
  const hadSelf = 'self' in g;
  if (!hadSelf) g.self = g;
  const scope = g.self;
  const saved = { post: Object.getOwnPropertyDescriptor(scope, 'postMessage'), fetch: g.fetch, onmessage: scope.onmessage };
  const out: Record<string, RoundTrip> = {};
  try {
    for (const name of STORY_NAMES) {
      const story = SKY_STORIES.find((s) => s.name === name);
      if (!story) throw new Error(`no story "${name}"`);
      const replies: string[] = [];
      const make: MakeSkyHandler = async (post, fetch) => {
        Object.defineProperty(scope, 'postMessage', {
          configurable: true,
          writable: true,
          value: (msg: Any) => {
            replies.push(outcome(msg));
            post(msg);
          },
        });
        g.fetch = fetch;
        scope.onmessage = null;
        await load();
        const onmessage = scope.onmessage;
        if (typeof onmessage !== 'function') throw new Error('the Worker module set no onmessage');
        return (req: Any) => onmessage({ data: req });
      };
      const transcript = await skyHandlerCase(make, story);
      out[name] = { digest: digest(transcript), replies };
    }
  } finally {
    if (saved.post) Object.defineProperty(scope, 'postMessage', saved.post);
    else delete scope.postMessage;
    g.fetch = saved.fetch;
    scope.onmessage = saved.onmessage;
    if (!hadSelf) delete g.self;
  }
  return out;
}
