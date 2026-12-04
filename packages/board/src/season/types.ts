// A finished (or nearly finished) community season, baked into one static file
// for the Season Explorer (/games/<season id>). The shape is not Mystery-specific:
// rounds, targets, results, posts, finds and eliminations. Mystery's extras (finder
// order, the host's own photos) are plain optional fields.
//
// Coordinates are [lat, lng] pairs to keep the file small; names are the
// leaderboard names. No message text, photos or Discord ids — only what players
// posted publicly in the submissions thread.

export type LatLng = [number, number];

export interface SeasonFile {
  v: 1;
  id: string;
  title: string;
  season: number;
  /** The host's name as it appears in the thread. */
  host: string;
  /** Discord community the game ran in ("CG"). */
  community: string;
  /** One sentence on how the game was played. */
  format: string;
  status: 'live' | 'final';
  /** The last player standing, once the season is over. */
  winner?: string;
  firstRoundAt: string;
  lastResultsAt: string;
  finalists: string[];
  players: SeasonPlayer[];
  rounds: SeasonRound[];
  stats: SeasonStats;
}

export interface SeasonPlayer {
  name: string;
  /** Their Discord display name, when it's a different name altogether ("player-z" for player-a). */
  aka?: string;
  status: 'alive' | 'out' | 'left';
  outRound: number | null;
  /** Final standing (1 = winner), from the official stats sheet. */
  place?: number;
  /** How they went out when it wasn't the regular cut. */
  outVia?: 'tiebreak';
  rounds: number;
  finds: number;
  firstFinds: number;
  meanRank: number | null;
  medianRank: number | null;
  bestRank: number | null;
  wins: number;
  poles: number;
  hotSeats: number;
  hotSeatSurvived?: number;
  photosUsed: number;
  finder?: {
    /** Share of their rounds they found. */
    rate: number;
    /** Plackett–Luce worth from the host's finder order; 1 = an average finder. */
    speed: number;
    /** Share of head-to-heads won against the other finders of the same round. */
    h2h: number;
    /** Finds that had a known order (rounds with ≥ 2 finders). */
    ranked: number;
  };
  timing?: {
    /** Median position of the counted post through the round (0 = open, 1 = close). */
    medianFrac: number;
    hoursBeforeClose: number;
    /** Share of rounds whose counted post landed in the final hour. */
    lastHour: number;
    /** Share of rounds with a labelled resubmission. */
    resub: number;
    postsPerRound: number;
  };
  closest?: {
    /** Share of rounds where they played their closest known photo. */
    rate: number;
    /** Null when they never found a round. */
    rateFound: number | null;
    /** Places lost per round by not playing it. */
    placesLost: number;
  };
}

export interface SeasonResult {
  p: string;
  /** Official rank; null for a player who left the game that round. */
  rank: number | null;
  /**
   * The counted submission; null when it isn't known (round 1) or was a 5K,
   * which is claimed without coordinates (see resultLatLng in derive.ts).
   */
  ll: LatLng | null;
  /** Great-circle distance to the target, km. */
  km: number | null;
  /** The distance the rank came from (finders and the photo's owner ×0.1). */
  scored: number | null;
  /** Position in the host's finder list, 1-based; 0 = didn't find it. */
  found: number;
  own?: boolean;
  fiveK?: boolean;
  left?: boolean;
  /** Hours after the round opened that the counted post went up. */
  h?: number;
  /** Coordinate posts they made in the round. */
  posts?: number;
  /** Their closest known photo when the round closed, and its distance. */
  best?: LatLng;
  bestKm?: number;
}

export interface SeasonPost {
  p: string;
  ll: LatLng;
  h: number;
  /** The post that counted. */
  final?: boolean;
  /** Labelled as a resubmission. */
  resub?: boolean;
}

export interface SeasonRound {
  n: number;
  label: string;
  country: string;
  continent: string;
  target: LatLng;
  /** Whose photo it was. */
  owner: string | null;
  hostPhoto: boolean;
  openedAt: string | null;
  closesAt: string | null;
  resultsAt: string | null;
  hours: number | null;
  /** Players still in when the round was played. */
  alive: number;
  /** Finders in the order the host listed them (first = first to DM the host). */
  finders: string[];
  pole: string[];
  hotSeat: string[];
  out: string[];
  /** Great-circle distance from the previous round's target, km. */
  gapKm: number | null;
  /** False for rounds played before the submissions thread existed. */
  inThread: boolean;
  /** Sorted by official rank. */
  results: SeasonResult[];
  posts: SeasonPost[];
  /** The spherical geometric median of the round's counted submissions. */
  crowd?: { ll: LatLng; km: number; beat: number };
  tiebreak?: {
    label: string;
    target: LatLng;
    owner: string | null;
    openedAt: string | null;
    closesAt: string | null;
    finders: string[];
    out: string[];
    results: SeasonResult[];
  };
}

export interface SeasonStats {
  finds: number;
  zeroFindRounds: number[];
  hostPhotos: number;
  coordinatePosts: number;
  /** [rounds a finder won, rounds with at least one finder] */
  finderWonRound: [number, number];
  rankPctFound: number;
  rankPctNotFound: number;
  finderOrderVsPostRho: number;
  /** Counted posts across the round in 24 equal slices, open → close. */
  finalHist: number[];
  lastHourShare: number;
  last10MinShare: number;
  waitingRho: number;
  resubShare: number;
  echo: {
    radiusKm: number;
    observed: number;
    expected: number;
    p: number;
    nearFinderAfter: number;
    nearFinderBefore: number;
    minQ: number;
  };
  closest: {
    rateFound: number;
    rateNotFound: number;
    medianRatioNotFound: number;
    placesLost: number;
    placesLostFound: number;
    powerRho: number;
  };
  hotSeat: { appearances: number; eliminatedNext: number };
  spots: { ll: LatLng; finals: number; players: number; rounds: number }[];
  closeCalls: { n: number; p: string; km: number }[];
  fiveKs: { n: number; p: string }[];
  continents: { name: string; rounds: number; findShare: number }[];
  /** Average share of the field that found [the host's photos, players' photos]. */
  hostVsPlayerFindShare: [number, number];
  medianGapKm: number;
}
