import { describe, it, expect } from 'vitest';
import { renderAnnouncement, hostLeaderboardKML, splitDiscordMessages, buildTargetsMapUrl, discordMention, missingMentions } from './formatters';
import { decodeURLState } from '@tpg-kit/links';
import type { HostLeaderboardRow, MessageSettings } from '@tpg-kit/scoring';
import type { GeneratedTarget, GenerationSettings } from '@tpg-kit/targets';

// The public site the links point at, which the site passes (D60; it was format's default).
const SITE = { siteUrl: 'https://tpg.odder.dev' };

describe('missingMentions', () => {
  it('mentions who is missing, by their handle when it is known', () => {
    expect(missingMentions([{ name: 'Ann' }, { name: 'Bo' }], { bo: 'bo_handle' })).toBe('@Ann @bo_handle');
  });

  it('leaves out anyone who opted out of pings', () => {
    expect(missingMentions([{ name: 'Ann' }, { name: 'Bo', optedOut: true }])).toBe('@Ann');
    expect(missingMentions([{ name: 'Bo', optedOut: true }])).toBe('');
  });
});

describe('buildTargetsMapUrl', () => {
  it('encodes lines into a shareable link that round-trips', () => {
    const targets: GeneratedTarget[] = [
      { coord: { lat: 10, lng: 20 }, lineEnd: { lat: 30, lng: 40 } },
      { coord: { lat: -5, lng: -15 }, lineEnd: { lat: 5, lng: 25 } },
    ];
    const url = buildTargetsMapUrl(targets, { targetMode: 'line' } as GenerationSettings, 'https://tpg.odder.dev');
    // Classic Closest while the analysisLinks flag is off (its shipped default).
    expect(url.startsWith('https://tpg.odder.dev/closest/single?t=l:')).toBe(true);
    // No scoring rides along — generation settings don't know the scorer.
    expect(url).not.toContain('sc=');

    const decoded = decodeURLState(url.substring(url.indexOf('?')));
    expect(decoded?.targets?.type).toBe('l');
    expect(decoded?.targets?.entries.length).toBe(2);
    expect(decoded!.targets!.entries[0][0]).toBeCloseTo(10, 4);
    expect(decoded!.targets!.entries[0][3]).toBeCloseTo(40, 4);
  });

  it('is empty when there are no targets', () => {
    expect(buildTargetsMapUrl([], { targetMode: 'line' } as GenerationSettings, SITE.siteUrl)).toBe('');
  });
});

describe('splitDiscordMessages', () => {
  it('keeps a short message as a single part', () => {
    expect(splitDiscordMessages('hello\nworld')).toEqual(['hello\nworld']);
  });

  it('splits long text at line boundaries into ≤ limit chunks', () => {
    const text = Array.from({ length: 100 }, (_, i) => `Line ${i}: ${'x'.repeat(50)}`).join('\n');
    const parts = splitDiscordMessages(text, 500);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(500);
    expect(parts.join('\n')).toBe(text); // lossless
  });

  it('renders {pluscode} in the announcement', () => {
    const targets: GeneratedTarget[] = [{ coord: { lat: 47.0000625, lng: 8.0000625 } }];
    const msg: MessageSettings = { template: '{targets}', targetLine: '{pluscode}', coordPrecision: 5 };
    const gen = { area: 'world' } as GenerationSettings;
    expect(renderAnnouncement(targets, msg, gen, {}, SITE)).toMatch(/^8FVC2222\+22.$/);
  });
});

const generation: GenerationSettings = {
  area: 'world',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 2,
  minSeparationKm: 0,
};

const message: MessageSettings = {
  template: 'Round! ({count} targets)\n{targets}',
  targetLine: '{i}: {coords} <{gmaps}>',
  coordPrecision: 4,
};

const targets: GeneratedTarget[] = [{ coord: { lat: 48.8584, lng: 2.2945 } }, { coord: { lat: -33.8568, lng: 151.2153 } }];

describe('renderAnnouncement', () => {
  it('fills the template and one line per target, always at 6 decimals', () => {
    const out = renderAnnouncement(targets, message, generation, {}, SITE);
    expect(out).toContain('Round! (2 targets)');
    expect(out).toContain('1: 48.858400, 2.294500');
    expect(out).toContain('2: -33.856800, 151.215300');
    expect(out).toContain('https://www.google.com/maps?q=48.8584');
  });

  it('fills {round}, {leaderboard} and the {end:…} Discord timestamps from extras', () => {
    const msg: MessageSettings = {
      template: 'Round {round} ends {end:relative} — standings: {leaderboard}',
      targetLine: '',
      coordPrecision: 6,
    };
    const out = renderAnnouncement(
      targets,
      msg,
      generation,
      {
        roundNumber: 7,
        leaderboardSlug: 'my-cup',
        roundEnd: '2030-06-01T18:00',
      },
      SITE,
    );
    expect(out).toContain('Round 7');
    expect(out).toContain('https://tpg.odder.dev/leaderboard/my-cup');
    expect(out).toMatch(/ends <t:\d+:R>/);
  });

  it('maps every {end} style to its Discord suffix, and blanks them when unset', () => {
    const msg: MessageSettings = {
      template: '{end}|{end:date}|{end:time}|{end:full}|{end:relative}',
      targetLine: '',
      coordPrecision: 6,
    };
    const withEnd = renderAnnouncement(targets, msg, generation, { roundEnd: '2030-06-01T18:00' }, SITE);
    expect(withEnd).toMatch(/^<t:(\d+):f>\|<t:\1:D>\|<t:\1:t>\|<t:\1:F>\|<t:\1:R>$/);
    const noEnd = renderAnnouncement(targets, msg, generation, {}, SITE);
    expect(noEnd).toBe('||||');
  });

  it('fills {missing} in every format and {missingCount}', () => {
    const msg: MessageSettings = {
      template: '{missing}|{missing:names}|{missing:list}|{missingCount}',
      targetLine: '',
      coordPrecision: 6,
    };
    const out = renderAnnouncement(
      targets,
      msg,
      generation,
      {
        missingPlayers: [{ name: 'Alice' }, { name: 'Bob' }],
      },
      SITE,
    );
    expect(out).toBe('@Alice @Bob|Alice, Bob|- Alice\n- Bob|2');
  });

  it('filters {missing}/{missingCount} to recent participants with played:N', () => {
    const msg: MessageSettings = {
      template: '{missing:played:1:names}|{missing:played:2:names}|{missing:names}|{missingCount:played:1}|{missingCount}',
      targetLine: '',
      coordPrecision: 6,
    };
    // Alice played the previous round, Bob two rounds ago, Carol never.
    const out = renderAnnouncement(
      targets,
      msg,
      generation,
      {
        missingPlayers: [{ name: 'Alice', lastPlayedAgo: 1 }, { name: 'Bob', lastPlayedAgo: 2 }, { name: 'Carol' }],
      },
      SITE,
    );
    expect(out).toBe('Alice|Alice, Bob|Alice, Bob, Carol|1|3');
  });

  it('never lists opted-out players in {missing}, but {missingCount} still counts them', () => {
    const msg: MessageSettings = {
      template: '{missing}|{missing:names}|{missing:list}|{missingCount}|{missingCount:played:1}',
      targetLine: '',
      coordPrecision: 6,
    };
    const out = renderAnnouncement(
      targets,
      msg,
      generation,
      {
        missingPlayers: [
          { name: 'Alice', lastPlayedAgo: 1 },
          { name: 'Bob', lastPlayedAgo: 1, optedOut: true },
          { name: 'Carol', optedOut: true },
        ],
      },
      SITE,
    );
    // Bob and Carol appear in no list format; the counts include them.
    expect(out).toBe('@Alice|Alice|- Alice|3|2');
  });

  it('parses played:N and the style in either order, and bare played as N=1', () => {
    const msg: MessageSettings = {
      template: '{missing:names:played:2}|{missing:played:list}',
      targetLine: '',
      coordPrecision: 6,
    };
    const out = renderAnnouncement(
      targets,
      msg,
      generation,
      {
        missingPlayers: [
          { name: 'Alice', lastPlayedAgo: 1 },
          { name: 'Bob', lastPlayedAgo: 2 },
        ],
      },
      SITE,
    );
    expect(out).toBe('Alice, Bob|- Alice');
  });

  it('blanks {missing} and zeroes {missingCount} when everyone submitted', () => {
    const msg: MessageSettings = { template: 'M{missing}C{missingCount}', targetLine: '', coordPrecision: 6 };
    expect(renderAnnouncement(targets, msg, generation, { missingPlayers: [] }, SITE)).toBe('MC0');
    expect(renderAnnouncement(targets, msg, generation, {}, SITE)).toBe('MC0');
  });

  it('blanks {round} and {leaderboard} without extras (no literal tokens leak)', () => {
    const msg: MessageSettings = {
      template: 'R{round}L{leaderboard}',
      targetLine: '',
      coordPrecision: 6,
    };
    expect(renderAnnouncement(targets, msg, generation, {}, SITE)).toBe('RL');
  });

  it('exposes line-mode endpoint placeholders', () => {
    const lineTargets: GeneratedTarget[] = [{ coord: { lat: 1.5, lng: 2.5 }, lineEnd: { lat: 3.5, lng: 4.5 } }];
    const out = renderAnnouncement(lineTargets, { ...message, targetLine: '{coords} -> {coords2}' }, generation, {}, SITE);
    expect(out).toContain('1.500000, 2.500000 -> 3.500000, 4.500000');
  });

  it('leaves unknown placeholders intact', () => {
    const out = renderAnnouncement(targets, { ...message, template: '{nope} {count}' }, generation, {}, SITE);
    expect(out).toContain('{nope} 2');
  });
});

describe('renderAnnouncement — results tokens', () => {
  const boardRow = (name: string, distanceKm: number, points: number, rank: number): HostLeaderboardRow => ({
    name,
    players: [name],
    playerIds: [name],
    coord: { lat: 0, lng: 0 },
    sourceCoords: [{ lat: 0, lng: 0 }],
    distanceKm,
    rank,
    points,
    breakdown: [],
    imageUrls: [],
  });
  const board = [boardRow('Alice', 5, 5000, 1), boardRow('Bob', 42.5, 4200, 2), boardRow('Cara', 1200, 3100, 3)];
  const results = (template: string, resultLine = '{medal} {name}') =>
    renderAnnouncement(targets, { template, targetLine: '', resultLine }, generation, { rows: board }, SITE);

  it('renders {winner} facts by borrowing the leaderboard export renderer', () => {
    expect(results('{winner}')).toBe('Alice');
    expect(results('{winner:distance}')).toBe('5.00 km');
    expect(results('{winner:points}')).toBe('5000');
  });

  it('renders {podium} as the top 3 through the per-result line', () => {
    expect(results('{podium}')).toBe('🥇 Alice\n🥈 Bob\n🥉 Cara');
  });

  it('filters {results} and {resultCount} by top / within (distance) / points', () => {
    expect(results('{results:top:2}', '{name}')).toBe('Alice\nBob');
    expect(results('{results:within:10}', '{name}')).toBe('Alice'); // ≤ 10 km
    expect(results('{results:points:4000}', '{name}')).toBe('Alice\nBob'); // ≥ 4000 pts
    expect(results('{resultCount}')).toBe('3');
    expect(results('{resultCount:within:10}')).toBe('1');
  });

  it('blanks the results tokens when the round has no scored rows (no leaks)', () => {
    const msg = { template: 'W{winner}P{podium}R{results}C{resultCount}', targetLine: '', resultLine: '{name}' };
    expect(renderAnnouncement(targets, msg, generation, { rows: [] }, SITE)).toBe('WPRC0');
    expect(renderAnnouncement(targets, msg, generation, {}, SITE)).toBe('WPRC0');
  });

  it('renders {podium} and {results} with their own per-variable lines', () => {
    const out = renderAnnouncement(
      targets,
      {
        template: 'P:\n{podium}\nR:\n{results:top:2}',
        targetLine: '',
        resultLine: '{name}', // legacy fallback (unused once overrides set)
        lineTemplates: { podium: '{medal} {name}', results: '{rank}. {name}' },
      },
      generation,
      { rows: board },
      SITE,
    );
    expect(out).toBe('P:\n🥇 Alice\n🥈 Bob\n🥉 Cara\nR:\n1. Alice\n2. Bob');
  });

  it('falls back to resultLine for {podium}/{results} when no override is set', () => {
    const out = renderAnnouncement(targets, { template: '{podium}', targetLine: '', resultLine: '★ {name}' }, generation, { rows: board }, SITE);
    expect(out).toBe('★ Alice\n★ Bob\n★ Cara');
  });

  it('tags the winner with {winner:mention} from the Discord directory', () => {
    const out = renderAnnouncement(
      targets,
      { template: '{winner:mention}', targetLine: '' },
      generation,
      {
        rows: board,
        discordTags: { alice: '100000000000000001' },
      },
      SITE,
    );
    expect(out).toBe('<@100000000000000001>');
  });
});

describe('renderAnnouncement — {results} ranges, ties & inline facts', () => {
  const row = (name: string, distanceKm: number, points: number, rank: number): HostLeaderboardRow => ({
    name,
    players: [name],
    playerIds: [name],
    coord: { lat: 0, lng: 0 },
    sourceCoords: [{ lat: 0, lng: 0 }],
    distanceKm,
    rank,
    points,
    breakdown: [],
    imageUrls: [],
  });
  // Bob & Cara TIE for 2nd (rank 2); Dan is 4th.
  const tied = [row('Alice', 5, 5000, 1), row('Bob', 40, 4000, 2), row('Cara', 42, 4000, 2), row('Dan', 900, 2000, 4)];
  const r = (template: string, resultLine = '{name}') =>
    renderAnnouncement(
      targets,
      { template, targetLine: '', resultLine },
      generation,
      { rows: tied, discordTags: { alice: '100000000000000001', bob: '@bobby' } },
      SITE,
    );

  it('place:N is tie-aware — a place can list several players', () => {
    expect(r('{results:place:1}')).toBe('Alice');
    expect(r('{results:place:2}')).toBe('Bob\nCara');
  });

  it('top:N covers the top N places, ties included', () => {
    expect(r('{results:top:2}')).toBe('Alice\nBob\nCara'); // places 1, 2, 2
  });

  it('bottom:N takes the worst N places', () => {
    expect(r('{results:bottom:1}')).toBe('Dan');
    expect(r('{results:bottom:2}')).toBe('Bob\nCara\nDan'); // places 2 and 4
  });

  it('places:A-B selects a range of places', () => {
    expect(r('{results:places:2-4}')).toBe('Bob\nCara\nDan');
  });

  it('beyond:N filters by distance further than N (host unit)', () => {
    expect(r('{results:beyond:50}')).toBe('Dan'); // > 50 km
    expect(r('{results:within:50}')).toBe('Alice\nBob\nCara'); // ≤ 50 km
  });

  it('points:A-B selects a points band', () => {
    expect(r('{results:points:3000-4500}')).toBe('Bob\nCara');
  });

  it('an inline fact joins values instead of listing lines (the unified {winner})', () => {
    expect(r('{results:place:1:name}')).toBe('Alice');
    expect(r('{results:place:1:mention}')).toBe('<@100000000000000001>'); // numeric id → real ping
    expect(r('{results:place:2:mention}')).toBe('@bobby @Cara'); // tie → both, space-joined
    expect(r('{results:top:2:name}')).toBe('Alice, Bob, Cara'); // comma-joined
  });

  it('{winner} stays a back-compat shorthand for {results:place:1}', () => {
    expect(r('{winner}')).toBe('Alice');
    expect(r('{winner:points}')).toBe('5000');
    expect(r('{winner:mention}')).toBe('<@100000000000000001>');
  });
});

describe('renderAnnouncement — every distance takes a unit', () => {
  const row = (name: string, distanceKm: number, points: number, rank: number): HostLeaderboardRow => ({
    name,
    players: [name],
    playerIds: [name],
    coord: { lat: 0, lng: 0 },
    sourceCoords: [{ lat: 0, lng: 0 }],
    distanceKm,
    rank,
    points,
    breakdown: [],
    imageUrls: [],
  });
  const board = [row('Alice', 5, 5000, 1), row('Bob', 42.5, 4200, 2), row('Cara', 1200, 3100, 3)];
  const r = (template: string, resultLine = '{name}') =>
    renderAnnouncement(targets, { template, targetLine: '', resultLine }, generation, { rows: board }, SITE);

  it('a distance fact takes the unit and format modifiers {distance} does, and labels its unit', () => {
    expect(r('{results:place:1:distance}')).toBe('5.00 km');
    expect(r('{results:place:1:distance:mi}')).toBe('3.11 mi'); // 5 km ≈ 3.107 mi
    expect(r('{results:place:1:distance:m:round}')).toBe('5000 m');
    expect(r('{results:top:2:distance:mi:1}')).toBe('3.1 mi, 26.4 mi');
    expect(r('{winner:distance:nmi:2}')).toBe('2.70 nmi'); // the old shorthand too
  });

  it('other facts keep their own modifiers too', () => {
    expect(r('{results:place:1:points:comma}')).toBe('5,000');
    expect(r('{results:place:1:name:upper}')).toBe('ALICE');
  });

  it('a distance band can name its unit', () => {
    expect(r('{results:within:30mi}')).toBe('Alice\nBob'); // 30 mi ≈ 48.3 km
    expect(r('{results:within:5000m}')).toBe('Alice');
    expect(r('{results:beyond:100mi}')).toBe('Cara');
    expect(r('{resultCount:within:30mi}')).toBe('2');
    expect(r('{results:within:30mi:distance:mi:round}')).toBe('3 mi, 26 mi');
  });
});

describe('discordMention', () => {
  it('turns a numeric user ID into a real ping, a handle into @handle, and falls back to @name', () => {
    expect(discordMention('Alice', '100000000000000001')).toBe('<@100000000000000001>');
    expect(discordMention('Alice', '@alice')).toBe('@alice');
    expect(discordMention('Alice', 'alice')).toBe('@alice');
    expect(discordMention('Alice')).toBe('@Alice');
    expect(discordMention('Alice', '   ')).toBe('@Alice');
  });
});

describe('renderAnnouncement — {missing} Discord tagging', () => {
  it("uses each player's Discord handle when set, else @name", () => {
    const msg: MessageSettings = { template: '{missing}', targetLine: '', coordPrecision: 6 };
    const out = renderAnnouncement(
      targets,
      msg,
      generation,
      {
        missingPlayers: [{ name: 'Alice' }, { name: 'Bob' }],
        discordTags: { alice: '100000000000000001' }, // Bob has none
      },
      SITE,
    );
    expect(out).toBe('<@100000000000000001> @Bob');
  });
});

const rows: HostLeaderboardRow[] = [
  {
    name: 'Alice',
    players: ['Alice'],
    playerIds: ['Alice'],
    coord: { lat: 10.5, lng: 20.5 },
    sourceCoords: [{ lat: 10.5, lng: 20.5 }],
    distanceKm: 42.5,
    rank: 1,
    points: 1234,
    breakdown: [{ ruleId: 'dist', label: 'Distance', points: 1234 }],
    imageUrls: [],
  },
];

describe('hostLeaderboardKML', () => {
  it('emits one flat My Maps-styled folder: black location pins + podium pins', () => {
    const kml = hostLeaderboardKML(rows, targets, 'point', undefined, 'closest', false, 'Test <Round>');
    expect(kml).toContain('<?xml version="1.0"');
    expect(kml).toContain('Test &lt;Round&gt;');
    // Locations are named by their coordinates (5dp) and use the black pin.
    expect(kml).toContain('<name>48.85840, 2.29450</name>');
    expect(kml).toContain('<name>-33.85680, 151.21530</name>');
    expect(kml).toContain('<styleUrl>#icon-1502-000000</styleUrl>');
    // Finisher: bare name, "lat, lng | dist km" description, gold pin (rank 1).
    expect(kml).toContain('<name>Alice</name>');
    expect(kml).toContain('10.500000, 20.500000 |');
    expect(kml).toContain('<styleUrl>#icon-1899-FBC02D</styleUrl>');
    expect(kml).toContain('20.5,10.5,0'); // Point coords are lng,lat
    // The My Maps style scaffolding is present (StyleMap + stock pin icon).
    expect(kml).toContain('<StyleMap id="icon-1899-FBC02D">');
    expect(kml).toContain('503-wht-blank_maps.png');
    // Exactly one folder; no sub-folders, lines, rank prefixes, or Data columns.
    expect((kml.match(/<Folder>/g) ?? []).length).toBe(1);
    expect(kml).not.toContain('<LineString>');
    expect(kml).not.toContain('<name>1. Alice</name>');
    expect(kml).not.toContain('<Data name="Type"');
  });

  it('draws a Line TPG target as a single great-circle line, not points', () => {
    const lineTargets = [{ coord: { lat: 0, lng: 0 }, lineEnd: { lat: 0, lng: 10 } }];
    const midpointRows: HostLeaderboardRow[] = [
      {
        name: 'Alice + Bob',
        players: ['Alice', 'Bob'],
        playerIds: ['Alice', 'Bob'],
        coord: { lat: 0, lng: 5 },
        sourceCoords: [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 10 },
        ],
        distanceKm: 0,
        rank: 1,
        points: 100,
        breakdown: [],
        imageUrls: [],
      },
    ];
    const kml = hostLeaderboardKML(midpointRows, lineTargets, 'line', undefined, 'midpoint');
    // The target is one line placemark named by both ends, using the line style.
    expect(kml).toContain('<name>0.00000, 0.00000 → 0.00000, 10.00000</name>');
    expect(kml).toContain('<LineString>');
    expect(kml).toContain('<styleUrl>#line-1521-000000</styleUrl>');
    // Endpoints are NOT emitted as their own location pins.
    expect(kml).not.toContain('<name>0.00000, 0.00000</name>');
    expect(kml).not.toContain('midpoint'); // no team-member connector lines
    // Densified geodesic: more than just the two endpoints.
    const coords = kml
      .match(/<coordinates>([^<]+)<\/coordinates>/)![1]
      .trim()
      .split(/\s+/);
    expect(coords.length).toBeGreaterThan(2);
  });

  it('never emits team source markers or connector lines', () => {
    const multiCoordRow: HostLeaderboardRow[] = [
      {
        name: 'Alice',
        players: ['Alice'],
        playerIds: ['Alice'],
        coord: { lat: 0, lng: 1 },
        sourceCoords: [
          { lat: 0, lng: 1 },
          { lat: 0, lng: 2 },
        ], // posted two guesses
        distanceKm: 111,
        rank: 1,
        points: 100,
        breakdown: [],
        imageUrls: [],
      },
    ];
    const kml = hostLeaderboardKML(multiCoordRow, [{ coord: { lat: 0, lng: 0 } }], 'point', undefined, 'closest');
    expect(kml).not.toContain('midpoint');
    expect(kml).not.toContain('<LineString>');
    expect(kml).toContain('<name>0.00000, 0.00000</name>');
  });

  it('emits a single location point for circle targets (no ring)', () => {
    const kml = hostLeaderboardKML(rows, [{ coord: { lat: 0, lng: 0 } }], 'circle', 500);
    expect(kml).not.toContain('<LineString>');
    expect(kml).not.toContain('circle (500 km)');
    expect(kml).toContain('<name>0.00000, 0.00000</name>');
  });

  it('describes finishers as "lat, lng | dist km" with no rank or points text', () => {
    const kml = hostLeaderboardKML(rows, targets);
    expect(kml).toContain('10.500000, 20.500000 |');
    expect(kml).toContain('km]]>'); // description ends in km
    expect(kml).not.toContain('pts');
    expect(kml).not.toContain('Rank ');
  });

  it('embeds submission images as balloon HTML and gx_media_links when enabled', () => {
    const url = 'https://example.invalid/attachments/1/2/proof.png?ex=abc&hm=def';
    const withImage = [{ ...rows[0], imageUrls: [url] }];
    const kml = hostLeaderboardKML(withImage, targets, 'point', undefined, 'closest', true);
    expect(kml).toContain('<![CDATA[');
    expect(kml).toContain(`<img src="${url}"`);
    expect(kml).toContain('gx_media_links');
    expect(kml).toContain('ex=abc&amp;hm=def'); // escaped in ExtendedData
  });

  it('omits submission images by default (player PII stays out of the file)', () => {
    const url = 'https://example.invalid/attachments/1/2/proof.png?ex=abc&hm=def';
    const withImage = [{ ...rows[0], imageUrls: [url] }];
    const kml = hostLeaderboardKML(withImage, targets);
    expect(kml).not.toContain('<img');
    expect(kml).not.toContain('gx_media_links');
  });
});
