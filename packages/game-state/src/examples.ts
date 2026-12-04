// Bundled sample documents so the page is explorable without a file on hand.
// Condensed from standard-schema/files/*.yml — they exercise every render path
// (point/line/area targets, solo & team participants, the `aggregate` hint, and
// in-progress rounds with null timestamps and empty submissions).

const STANDARD = `tpgVersion: "0.2.0"
id: "game_001"
title: "Standard TPG"
mode: standard
season: 1
subSeason: "A"
createdAt: "2026-06-20T18:00:00Z"
startsAt: "2026-06-20T18:15:00Z"
endsAt: "2026-06-20T19:00:00Z"
participants:
  - id: "player-a"
    name: "Player A"
  - id: "player-b"
    name: "Player B"
rounds:
  - id: "r1"
    title: "Round 1"
    targets:
      - type: point
        at: { lat: 12.0, lon: 13.0 }
    submissions:
      - by: "player-a"
        photos:
          - url: "https://cdn.example.com/r1/player-a.jpg"
            at: { lat: 12.4, lon: 13.1 }
        score: 10
      - by: "player-b"
        photos:
          - url: "https://cdn.example.com/r1/player-b.jpg"
            at: { lat: 12.05, lon: 13.02 }
        score: 88
`;

const TEAM = `tpgVersion: "0.2.0"
id: "game_003"
title: "Team TPG"
mode: standard
season: 1
subSeason: "A"
createdAt: "2026-06-22T10:00:00Z"
startsAt: "2026-06-22T10:15:00Z"
endsAt: "2026-06-22T11:00:00Z"
participants:
  - id: "red"
    name: "Red"
    members: ["player-a", "player-b"]
  - id: "blue"
    name: "Blue"
    members: ["player-c", "player-d"]
rounds:
  - id: "r1"
    title: "Round 1"
    targets:
      - type: point
        at: { lat: 12.0, lon: 13.0 }
    submissions:
      - by: "red"
        aggregate: midpoint
        photos:
          - url: "https://cdn.example.com/r1/player-a.jpg"
            at: { lat: 12.4, lon: 13.1 }
            by: "player-a"
          - url: "https://cdn.example.com/r1/player-b.jpg"
            at: { lat: 12.0, lon: 12.9 }
            by: "player-b"
        score: 64
      - by: "blue"
        aggregate: midpoint
        photos:
          - url: "https://cdn.example.com/r1/player-c.jpg"
            at: { lat: 11.8, lon: 13.3 }
            by: "player-c"
          - url: "https://cdn.example.com/r1/player-d.jpg"
            at: { lat: 12.2, lon: 13.4 }
            by: "player-d"
        score: 58
`;

const DECREASING_LINES = `tpgVersion: "0.2.0"
id: "game_004"
title: "Decreasing Lines Gauntlet TPG"
mode: gauntlet
season: 1
subSeason: "A"
createdAt: "2026-06-23T08:00:00Z"
startsAt: "2026-06-23T08:30:00Z"
endsAt: null
participants:
  - id: "player-a"
    name: "Player A"
  - id: "player-b"
    name: "Player B"
  - id: "player-c"
    name: "Player C"
rounds:
  - id: "r1"
    title: "Round 1 — Three Lines"
    targets:
      - type: line
        path:
          - { lat: 12.0, lon: 13.0 }
          - { lat: 12.5, lon: 13.4 }
      - type: line
        path:
          - { lat: 13.0, lon: 14.0 }
          - { lat: 13.6, lon: 14.2 }
      - type: line
        path:
          - { lat: 11.0, lon: 12.0 }
          - { lat: 11.4, lon: 12.6 }
    submissions:
      - by: "player-a"
        photos:
          - url: "https://cdn.example.com/r1/player-a.jpg"
            at: { lat: 12.3, lon: 13.2 }
        score: 80
      - by: "player-b"
        photos:
          - url: "https://cdn.example.com/r1/player-b.jpg"
            at: { lat: 13.1, lon: 14.05 }
        score: 77
      - by: "player-c"
        photos:
          - url: "https://cdn.example.com/r1/player-c.jpg"
            at: { lat: 9.0, lon: 9.0 }
        score: 12
  - id: "r2"
    title: "Round 2 — Two Lines"
    targets:
      - type: line
        path:
          - { lat: 14.0, lon: 15.0 }
          - { lat: 14.5, lon: 15.5 }
      - type: line
        path:
          - { lat: 15.0, lon: 16.0 }
          - { lat: 15.4, lon: 16.3 }
    submissions:
      - by: "player-a"
        photos:
          - url: "https://cdn.example.com/r2/player-a.jpg"
            at: { lat: 14.2, lon: 15.2 }
        score: 85
      - by: "player-b"
        photos:
          - url: "https://cdn.example.com/r2/player-b.jpg"
            at: { lat: 15.1, lon: 16.1 }
        score: 88
  - id: "r3"
    title: "Round 3 — One Line"
    startsAt: null
    endsAt: null
    targets:
      - type: line
        path:
          - { lat: 16.0, lon: 17.0 }
          - { lat: 16.5, lon: 17.4 }
    submissions: []
`;

const RANDOM_GROUP = `tpgVersion: "0.2.0"
id: "game_005"
title: "Random Group TPG"
mode: standard
season: 2
subSeason: "A"
createdAt: "2026-06-24T12:00:00Z"
startsAt: "2026-06-24T12:30:00Z"
endsAt: "2026-06-24T13:30:00Z"
participants:
  - id: "alpha"
    name: "Alpha"
    members: ["player-a", "player-b", "player-c", "player-d"]
  - id: "bravo"
    name: "Bravo"
    members: ["player-e", "player-f", "player-g", "player-h"]
rounds:
  - id: "r1"
    title: "Round 1 — Point"
    targets:
      - type: point
        at: { lat: 12.0, lon: 13.0 }
    submissions:
      - by: "alpha"
        photos:
          - url: "https://cdn.example.com/r1/alpha.jpg"
            at: { lat: 12.2, lon: 13.1 }
        score: 84
      - by: "bravo"
        photos:
          - url: "https://cdn.example.com/r1/bravo.jpg"
            at: { lat: 12.6, lon: 13.4 }
        score: 61
  - id: "r2"
    title: "Round 2 — Line"
    targets:
      - type: line
        path:
          - { lat: 13.0, lon: 14.0 }
          - { lat: 13.5, lon: 14.4 }
          - { lat: 14.0, lon: 14.9 }
    submissions:
      - by: "alpha"
        photos:
          - url: "https://cdn.example.com/r2/alpha.jpg"
            at: { lat: 13.4, lon: 14.3 }
        score: 79
      - by: "bravo"
        photos:
          - url: "https://cdn.example.com/r2/bravo.jpg"
            at: { lat: 13.6, lon: 14.5 }
        score: 82
  - id: "r3"
    title: "Round 3 — Area"
    startsAt: null
    endsAt: null
    targets:
      - type: area
        area:
          - { lat: 15.0, lon: 16.0 }
          - { lat: 15.0, lon: 16.5 }
          - { lat: 15.5, lon: 16.5 }
          - { lat: 15.5, lon: 16.0 }
    submissions:
      - by: "alpha"
        photos:
          - url: "https://cdn.example.com/r3/alpha.jpg"
            at: { lat: 15.2, lon: 16.2 }
        score: 70
`;

export interface ExampleDoc {
  id: string;
  label: string;
  hint: string;
  yaml: string;
}

export const EXAMPLES: ExampleDoc[] = [
  { id: 'standard', label: 'Standard', hint: 'Solo players, one point target', yaml: STANDARD },
  { id: 'team', label: 'Teams', hint: 'Teams of 2, midpoint aggregate', yaml: TEAM },
  { id: 'lines', label: 'Decreasing lines', hint: 'Gauntlet, 3→2→1 line targets', yaml: DECREASING_LINES },
  { id: 'mixed', label: 'Point / line / area', hint: 'A different geometry each round', yaml: RANDOM_GROUP },
];
