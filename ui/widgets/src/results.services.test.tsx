// The results widgets' seams to the services (D45), which the equivalence goldens can't isolate
// (there every case reads one mock): the leaderboard and its items, the import modal and the
// Simulator's distance results need a provider, and each reads the NEAREST one; PointDetailRow,
// useShowMore and the rest of the Simulator don't. And what no case reaches: the entry's exports.
import { render } from '@solidjs/web';
import { createSignal, flush } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ImportModal,
  Leaderboard,
  LeaderboardItemGroup,
  LeaderboardItemMidpoint,
  LeaderboardItemPoint,
  PointDetailRow,
  ServicesProvider,
  SIMULATION_CONFIGS,
  SimulatorCard,
  SimulatorContent,
  useShowMore,
} from './index';
import { mounting } from './throws.test-utils';
import { createMockServices } from './mock';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const mount = (view: () => unknown) => {
  const root = document.createElement('div');
  document.body.append(root);
  // biome-ignore lint/suspicious/noExplicitAny: a test view returns whatever JSX it builds.
  return render(view as any, root);
};
const NO_PROVIDER = /<ServicesProvider> provides them; .* has no provider above this read/;
const EIFFEL = { lat: 48.8584, lng: 2.2945 };
const none = () => undefined;
const km = createMockServices().services;
const miles = createMockServices({ settings: { distanceUnit: 'miles' } }).services;
const participant = { id: 'id-a', name: 'player-a', color: '#e11d48' };

function simulator(distanceResults: { participant: typeof participant; avgDistance: number; avgLandDistance: number }[], card = false) {
  const Comp = card ? SimulatorCard : SimulatorContent;
  return () => (
    <Comp
      simulationTypes={[SIMULATION_CONFIGS.tpg, SIMULATION_CONFIGS.distance]}
      simulationType={() => 'distance'}
      setSimulationType={() => {}}
      isSimulating={() => false}
      simulationProgress={() => 0}
      runSimulation={() => {}}
      inputValue={() => 100}
      setInputValue={() => {}}
      tpgResults={() => [{ participant, configurationsPlayed: 10, avgPosition: 1, avgPoints: 10, winRate: 50, podiumRate: 90, positionDistribution: [5, 5] }]}
      coverageResults={() => [{ participant, totalWins: 5, landWins: 4, totalPercent: 50, landPercent: 40 }]}
      distanceResults={() => distanceResults}
      gauntletResults={() => [{ participant, gauntletsPlayed: 4, avgRank: 1, winRate: 50, avgRoundsLasted: 3, rankDistribution: [2, 1, 1] }]}
      totalLandSamples={() => 8}
    />
  );
}

describe('what needs the services', () => {
  it('the leaderboard throws without a provider (its stored height)', () => {
    expect(
      mounting(() => (
        <Leaderboard selectedIndex={() => null} setSelectedIndex={() => {}}>
          {null}
        </Leaderboard>
      )),
    ).toThrow(NO_PROVIDER);
  });

  it('each item reads the nearest provider’s distance format', () => {
    mount(() => (
      <ServicesProvider services={km}>
        <Leaderboard selectedIndex={() => 1} setSelectedIndex={() => {}}>
          <ServicesProvider services={miles}>
            <LeaderboardItemPoint index={0} point={EIFFEL} distance={345.6} getCachedLocation={none} />
            <LeaderboardItemMidpoint index={1} pointA={EIFFEL} pointB={EIFFEL} midpoint={EIFFEL} distance={345.6} distanceAB={99.96} getCachedLocation={none} />
            <LeaderboardItemGroup
              index={2}
              group={{ id: 'g', name: 'Group One', color: '#e11d48', members: [] }}
              member={{ id: 'm', name: 'player-a', enabled: true, data: { source: null, name: 'player-a', points: [] } }}
              point={EIFFEL}
              distance={345.6}
              getCachedLocation={none}
            />
          </ServicesProvider>
          <LeaderboardItemPoint index={3} point={EIFFEL} distance={345.6} getCachedLocation={none} />
        </Leaderboard>
      </ServicesProvider>
    ));
    const text = document.body.textContent ?? '';
    expect(text.match(/215 mi/g)).toHaveLength(3);
    expect(text).toContain('62.1 mi apart');
    expect(text.match(/346 km/g)).toHaveLength(1);
  });

  it('the import modal throws without a provider, open or closed', () => {
    expect(mounting(() => <ImportModal isOpen={false} state={null} onClose={() => {}} onApply={() => {}} />)).toThrow(NO_PROVIDER);
    expect(mounting(() => <ImportModal isOpen state={{ targets: { type: 'c', entries: [[1, 2, 3]] } }} onClose={() => {}} onApply={() => {}} />)).toThrow(
      NO_PROVIDER,
    );
  });

  it('the import modal describes a circle in the nearest provider’s unit', () => {
    mount(() => (
      <ServicesProvider services={km}>
        <ServicesProvider services={miles}>
          <ImportModal isOpen state={{ targets: { type: 'c', entries: [[1, 2, 345.6]] } }} onClose={() => {}} onApply={() => {}} />
        </ServicesProvider>
      </ServicesProvider>
    ));
    expect(document.body.textContent).toContain('1.0000, 2.0000 (215 mi radius)');
  });

  it('the Simulator renders without a provider until it shows distance results', () => {
    const dispose = mount(simulator([]));
    expect(document.body.textContent).toContain('10 games simulated');
    expect(document.body.textContent).toContain('Gauntlet Results');
    dispose();
    const disposeCard = mount(simulator([], true));
    expect(document.body.textContent).toContain('Simulator');
    disposeCard();
    const results = [{ participant, avgDistance: 345.6, avgLandDistance: 12.345 }];
    expect(mounting(simulator(results))).toThrow(NO_PROVIDER);
    expect(mounting(simulator(results, true))).toThrow(NO_PROVIDER);
  });

  // A page hands the Simulator its state in a spread, with the card's own options in another, and the
  // card hands all of it on in a third (<SimulatorContent {...props} />): SimulatorContent's props are
  // then a merged view, which Solid tracks. A handler bound to a bare read of one
  // (onClick={props.runSimulation}) is bound once and would never follow it, and Solid's development
  // build says so: [STRICT_READ_UNTRACKED].
  it('the Simulator in its card, its props spread in as a page spreads them, runs from its button and draws no Solid diagnostic', () => {
    const warn = vi.spyOn(console, 'warn');
    const runs = vi.fn();
    const state = {
      simulationTypes: [SIMULATION_CONFIGS.tpg, SIMULATION_CONFIGS.distance],
      simulationType: () => 'tpg',
      setSimulationType: () => {},
      isSimulating: () => false,
      simulationProgress: () => 0,
      runSimulation: runs,
      inputValue: () => 100,
      setInputValue: () => {},
      tpgResults: () => [],
      coverageResults: () => [],
      distanceResults: () => [],
      gauntletResults: () => [],
      totalLandSamples: () => 0,
    };
    const page = { card: { title: 'What if', storageKey: 'results-services-test' } };
    mount(() => <SimulatorCard {...state} {...page.card} />);
    flush();
    const run = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Run Simulation'));
    expect(run).toBeDefined();
    run?.click();
    expect(runs).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.map((call) => String(call[0])).filter((message) => /^\[[A-Z_]{8,}\]/.test(message))).toEqual([]);
  });

  it('the Simulator’s distance results read the nearest provider', () => {
    const results = [{ participant, avgDistance: 345.6, avgLandDistance: 12.345 }];
    mount(() => (
      <ServicesProvider services={km}>
        <ServicesProvider services={miles}>{simulator(results)()}</ServicesProvider>
      </ServicesProvider>
    ));
    expect(document.body.textContent).toContain('7.67 mi');
    expect(document.body.textContent).toContain('215 mi global');
  });

  it('PointDetailRow and useShowMore need none', () => {
    const [total, setTotal] = createSignal(45);
    let more: ReturnType<typeof useShowMore> | undefined;
    mount(() => {
      more = useShowMore(total);
      return <PointDetailRow label="Midpoint" location="France" lat={EIFFEL.lat} lng={EIFFEL.lng} dotColor="#e11d48" />;
    });
    expect(document.body.textContent).toContain('48.858400, 2.294500');
    expect(more!.visibleCount()).toBe(20);
    more!.showMore();
    more!.showMore();
    more!.showMore();
    flush();
    expect(more!.visibleCount()).toBe(45);
    expect(more!.slice(Array.from({ length: 50 }, (_, i) => i))).toHaveLength(45);
    setTotal(44);
    flush();
    expect(more!.visibleCount()).toBe(20);
  });
});

describe('the entry', () => {
  it('@tpg-kit/widgets exports the results widgets', async () => {
    const widgets = (await import('./index')) as Record<string, unknown>;
    for (const name of [
      'Leaderboard',
      'useLeaderboard',
      'LeaderboardItemPoint',
      'LeaderboardItemMidpoint',
      'LeaderboardItemGroup',
      'useShowMore',
      'PointDetailRow',
      'SimulatorContent',
      'SimulatorCard',
      'ImportModal',
    ])
      expect(typeof widgets[name], name).toBe('function');
    expect(Object.keys(widgets.SIMULATION_CONFIGS as object)).toEqual(['teamTPG', 'tpg', 'coverage', 'distance', 'gauntlet']);
  });
});
