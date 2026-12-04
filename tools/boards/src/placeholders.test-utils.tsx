// Placeholders for the board's Scoring, Map, 5K and Head to head tabs in the board cases:
// board.equivalence.test.tsx puts them in (vi.mock), so those cases stay about the frame and the data
// tabs, and match their goldens. The tabs' own cases (board.tabs.cases.test-utils.tsx) play the real
// tabs.
const placeholder = (tab: string) => (
  <div class="lb-panel p-4 py-10 text-center text-sm text-text-muted">
    <p>{`A stand-in for the ${tab} tab.`}</p>
  </div>
);

export const ScoringTab = (_props: object) => placeholder('Scoring');
export const MapTab = (_props: object) => placeholder('Map');
export const FiveKTab = (_props: object) => placeholder('5K');
export const HeadToHeadTab = (_props: object) => placeholder('Head to head');
