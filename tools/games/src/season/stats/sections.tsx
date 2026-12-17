// The stat book's sections. Each is a heading, a line on what it measures, and
// one or two sortable tables over the season file.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { formatDistance } from '@tpg-kit/shell/settings';
import { ordinal } from '@tpg-kit/format';
import { CONTINENTS, finderSpeedTable, fmtHours, pct } from '@tpg-kit/board';
import { cutRows, hotSeatRows, meanPlacementShare, records, roundRows, type CutRow, type HotSeatRow, type RoundRow } from '@tpg-kit/board';
import type { SeasonFile, SeasonPlayer } from '@tpg-kit/board';
import { StatTile } from '../parts';
import { StatTable, type Col } from './StatTable';
import { ContinentDot, PlayerLink, RateBar, RoundLink, SectionHead, type StatsLinks } from './cells';

interface SectionProps {
  season: SeasonFile;
  links: StatsLinks;
  /** CSV file stem prefix, e.g. "mystery-gauntlet-s1". */
  stem: string;
}

const km = (k: number | null | undefined) => (k == null ? '–' : formatDistance(k, { decimals: 0 }));
const fixed = (x: number | null | undefined, d = 2) => (x == null ? '–' : x.toFixed(d));

/** "Won", "Round 44 (tiebreak)", "Left in round 12". */
function wentOut(season: SeasonFile, p: SeasonPlayer): string {
  if (season.winner === p.name) return 'Won';
  if (p.status === 'alive') return 'Still in';
  if (p.status === 'left') return `Left in round ${p.outRound}`;
  return `Round ${p.outRound}${p.outVia === 'tiebreak' ? ' (tiebreak)' : ''}`;
}

/** The player column. The links come as an accessor: a column is made once, as its section is set up, and reads them where its cells render. */
function playerCol<T>(links: () => StatsLinks, get: (row: T) => SeasonPlayer): Col<T> {
  return {
    key: 'player', label: 'Player', align: 'left', first: 'asc', pin: true, pinEdge: true,
    value: r => get(r).name,
    cell: r => <PlayerLink name={get(r).name} aka={get(r).aka} links={links()} />,
  };
}

// ─── Standings ───

export function Standings(props: SectionProps) {
  const s = () => props.season;
  const share = createMemo(() => meanPlacementShare(s()));
  const findRate = (p: SeasonPlayer) => (p.rounds ? p.finds / p.rounds : null);
  const cols: Col<SeasonPlayer>[] = [
    {
      key: 'place', label: '#', first: 'asc', pin: true, width: '1.75rem', value: p => p.place,
      cell: p => <span class={s().winner === p.name ? 'text-accent-yellow font-bold' : 'text-text-secondary'}>{p.place ?? '–'}</span>,
    },
    playerCol(() => props.links, p => p),
    {
      key: 'out', label: 'Went out', align: 'left', first: 'desc', title: 'The round they went out in',
      value: p => (s().winner === p.name ? 999 : p.outRound),
      csv: p => wentOut(s(), p),
      cell: p => <span class={s().winner === p.name ? 'text-accent-yellow' : 'text-text-secondary'}>{wentOut(s(), p)}</span>,
    },
    { key: 'rounds', label: 'Rounds', value: p => p.rounds },
    { key: 'wins', label: 'Wins', title: 'Rounds they were ranked 1st in', value: p => p.wins },
    { key: 'poles', label: 'Poles', title: 'Rounds they led the three-round race after', value: p => p.poles },
    { key: 'mean', label: 'Mean rank', first: 'asc', title: 'Average official rank over every round they played', value: p => p.meanRank, cell: p => fixed(p.meanRank) },
    {
      key: 'meanPct', label: 'Mean rank %', first: 'asc',
      title: 'Average place as a share of the field that round: 0% is 1st every round, 100% is last. Fairer than the mean rank, which flatters whoever played the small late rounds',
      value: p => share().get(p.name), csv: p => { const v = share().get(p.name); return v == null ? null : Math.round(v * 1000) / 10; },
      cell: p => { const v = share().get(p.name); return v == null ? '–' : `${(v * 100).toFixed(1)}%`; },
    },
    { key: 'median', label: 'Median', first: 'asc', value: p => p.medianRank },
    { key: 'best', label: 'Best', first: 'asc', value: p => p.bestRank, cell: p => (p.bestRank ? ordinal(p.bestRank) : '–') },
    { key: 'finds', label: 'Finds', value: p => p.finds },
    {
      key: 'findPct', label: 'Find %', title: 'Share of the rounds they played that they found', value: findRate,
      csv: p => { const v = findRate(p); return v == null ? null : Math.round(v * 1000) / 10; },
      cell: p => { const v = findRate(p); return v == null ? '–' : pct(v); },
    },
    { key: 'hot', label: 'Hot seats', value: p => p.hotSeats },
    { key: 'photos', label: 'Photos used', title: 'Rounds played on their photo', value: p => p.photosUsed },
  ];
  const fiveKs = () => s().stats.fiveKs.length;

  return (
    <div class="space-y-6">
      <SectionHead title="Standings">
        Final places from the official sheet. A win is a round they were ranked 1st in; pole is leading the three-round race after a round.
        The mean rank flatters the finalists, who played the small late rounds; mean rank % puts each place against the field it was in.
      </SectionHead>
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <StatTile label="Rounds" value={s().rounds.length} />
        <StatTile label="Players" value={s().players.length} />
        <StatTile label="Finds" value={s().stats.finds} />
        <StatTile label="Nobody found" value={s().stats.zeroFindRounds.length} note="rounds" />
        <StatTile label="5Ks" value={fiveKs()} />
        <StatTile label="Finder won" value={s().stats.finderWonRound[0]} note={`of ${s().stats.finderWonRound[1]} rounds`} />
      </div>
      <StatTable id="standings" title="Every player" cols={cols} rows={s().players} sort={{ key: 'place', dir: 'asc' }} csvName={`${props.stem}-standings`} />
    </div>
  );
}

// ─── Finding ───

export function Finding(props: SectionProps) {
  const s = () => props.season;
  const fast = createMemo(() => finderSpeedTable(s()));
  const fewer = () => s().players.filter(p => p.finds > 0 && p.finds < 5).length;
  const maxSpeed = () => Math.max(3, ...fast().map(p => p.finder!.speed));
  const cols: Col<SeasonPlayer>[] = [
    playerCol(() => props.links, p => p),
    { key: 'finds', label: 'Finds', value: p => p.finds },
    {
      key: 'rate', label: 'Of their rounds', title: 'Share of the rounds they played that they found', value: p => p.finder!.rate,
      cell: p => <RateBar value={p.finder!.rate} text={`${pct(p.finder!.rate)}`} />,
    },
    { key: 'first', label: 'First to find', value: p => p.firstFinds },
    {
      key: 'speed', label: 'Speed', title: 'From the order the host listed finders: 1.0 is an average finder, 2.0 gets there first twice as often', value: p => p.finder!.speed,
      cell: p => <RateBar value={p.finder!.speed / maxSpeed()} tick={1 / maxSpeed()} width={84} text={p.finder!.speed.toFixed(2)} />,
    },
    { key: 'h2h', label: 'Beat other finders', title: 'Share of head-to-heads won against the other finders of the same round', value: p => p.finder!.h2h, cell: p => pct(p.finder!.h2h) },
    { key: 'ranked', label: 'Ordered finds', title: 'Finds in rounds with two or more finders, where the order says something', value: p => p.finder!.ranked },
  ];

  const continentRows = () => CONTINENTS.map(c => ({ ...c, ...(s().stats.continents.find(x => x.name === c.name) ?? { rounds: 0, findShare: 0 }) }));
  type CRow = ReturnType<typeof continentRows>[number];
  const continentCols: Col<CRow>[] = [
    { key: 'name', label: 'Continent', align: 'left', first: 'asc', value: c => c.name, cell: c => <span class="inline-flex items-center gap-2"><ContinentDot name={c.name} />{c.name}</span> },
    { key: 'rounds', label: 'Rounds', value: c => c.rounds },
    { key: 'share', label: 'Field that found it', title: 'Average share of the players still in who found it', value: c => c.findShare, cell: c => <RateBar value={c.findShare} /> },
  ];
  const whose = () => {
    const [host, player] = s().stats.hostVsPlayerFindShare;
    const hostRounds = s().rounds.filter(r => r.hostPhoto).length;
    return [
      { who: `${s().host}'s own photos`, rounds: hostRounds, share: host },
      { who: "Players' photos", rounds: s().rounds.length - hostRounds, share: player },
    ];
  };
  type WRow = ReturnType<typeof whose>[number];
  const whoseCols: Col<WRow>[] = [
    { key: 'who', label: 'Whose photo', align: 'left', first: 'asc', value: w => w.who },
    { key: 'rounds', label: 'Rounds', value: w => w.rounds },
    { key: 'share', label: 'Field that found it', value: w => w.share, cell: w => <RateBar value={w.share} /> },
  ];

  return (
    <div class="space-y-8">
      <SectionHead title="Finding">
        A find is sending {s().host} the exact spot before the round closes. Finders are scored at 10% of their distance, and a finder won {s().stats.finderWonRound[0]} of the {s().stats.finderWonRound[1]} rounds that had one.
      </SectionHead>
      <StatTable
        id="finders"
        title="Finders"
        about={<>Players with five or more finds; {fewer()} more found between one and four. The tick on each speed bar is 1.0, an average finder.</>}
        cols={cols}
        rows={fast()}
        sort={{ key: 'speed', dir: 'desc' }}
        csvName={`${props.stem}-finders`}
      />
      <div class="grid gap-8 lg:grid-cols-2">
        <StatTable id="continents" title="By continent" cols={continentCols} rows={continentRows()} sort={{ key: 'rounds', dir: 'desc' }} csvName={`${props.stem}-finds-by-continent`} />
        <StatTable id="whose" title="By whose photo" cols={whoseCols} rows={whose()} sort={{ key: 'rounds', dir: 'desc' }} csvName={`${props.stem}-finds-by-owner`} />
      </div>
    </div>
  );
}

// ─── Accuracy ───

export function Accuracy(props: SectionProps) {
  const s = () => props.season;
  const c = () => s().stats.closest;
  const rows = () => s().players.filter(p => p.closest);
  const cols: Col<SeasonPlayer>[] = [
    playerCol(() => props.links, p => p),
    { key: 'rounds', label: 'Rounds', value: p => p.rounds },
    {
      key: 'rate', label: 'Played their closest', title: 'Share of rounds where the photo they played was the closest one they had', value: p => p.closest!.rate,
      cell: p => <RateBar value={p.closest!.rate} />,
    },
    { key: 'found', label: 'When they found it', title: 'The same, in the rounds they found', value: p => p.closest!.rateFound, cell: p => (p.closest!.rateFound == null ? '–' : pct(p.closest!.rateFound)) },
    { key: 'lost', label: 'Places lost a round', first: 'asc', title: 'How many places a round playing something else cost them, on average', value: p => p.closest!.placesLost, cell: p => p.closest!.placesLost.toFixed(1) },
  ];
  return (
    <div class="space-y-6">
      <SectionHead title="Accuracy">
        Did they play the closest photo they had? Known photos are their official TPG submissions plus everything they'd posted in the thread by the round's close.
        Finders played their closest {pct(c().rateFound)} of the time, everyone else {pct(c().rateNotFound)}, and those other picks were typically only {Math.round((c().medianRatioNotFound - 1) * 100)}% farther than their best.
      </SectionHead>
      <StatTable id="accuracy" title="Closest photo" cols={cols} rows={rows()} sort={{ key: 'rate', dir: 'desc' }} csvName={`${props.stem}-accuracy`} />
    </div>
  );
}

// ─── Timing ───

export function Timing(props: SectionProps) {
  const s = () => props.season;
  const rows = () => s().players.filter(p => p.timing);
  const cols: Col<SeasonPlayer>[] = [
    playerCol(() => props.links, p => p),
    { key: 'rounds', label: 'Rounds', value: p => p.rounds },
    {
      key: 'before', label: 'Typically posted', first: 'asc', title: 'Median time before the round closed that their counted post went up', value: p => p.timing!.hoursBeforeClose,
      cell: p => `${fmtHours(p.timing!.hoursBeforeClose)} before close`,
    },
    {
      key: 'where', label: 'Open → close', title: 'Where in the round their counted post typically landed', value: p => p.timing!.medianFrac,
      cell: p => (
        <span class="relative inline-block w-24 h-1.5 rounded-full bg-white/[0.08] align-middle" aria-label={`${pct(p.timing!.medianFrac)} of the way through`}>
          <span class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-accent-blue ring-2 ring-[#10101b]" style={{ left: `${p.timing!.medianFrac * 100}%` }} />
        </span>
      ),
    },
    { key: 'last', label: 'Final hour', title: 'Share of rounds their counted post landed in the final hour', value: p => p.timing!.lastHour, cell: p => pct(p.timing!.lastHour) },
    { key: 'resub', label: 'Resubmitted', title: 'Share of rounds with a labelled resubmission', value: p => p.timing!.resub, cell: p => pct(p.timing!.resub) },
  ];
  return (
    <div class="space-y-6">
      <SectionHead title="Timing">
        {pct(s().stats.lastHourShare)} of counted posts went up in the final hour, {pct(s().stats.last10MinShare)} in the last ten minutes. Posting later doesn't place better, even comparing each player with themselves.
      </SectionHead>
      <StatTable id="timing" title="When they posted" cols={cols} rows={rows()} sort={{ key: 'before', dir: 'asc' }} csvName={`${props.stem}-timing`} />
    </div>
  );
}

// ─── Survival ───

export function Survival(props: SectionProps) {
  const s = () => props.season;
  const hot = createMemo(() => hotSeatRows(s()));
  const cuts = createMemo(() => cutRows(s()));
  const hotCols: Col<HotSeatRow>[] = [
    playerCol(() => props.links, r => r.player),
    { key: 'seats', label: 'Hot seats', value: r => r.seats },
    {
      key: 'away', label: 'Got away', title: 'Still in after the next round', value: r => r.gotAway,
      cell: r => (
        <span class="inline-flex items-center gap-[3px] justify-end" aria-label={`${r.gotAway} of ${r.seats}`}>
          <For each={r.rounds}>
            {(n, i) => {
              // Only the last hot seat can be the one they went out after.
              const outNext = () => r.gotAway < r.seats && i() === r.seats - 1;
              return <span class={`w-2.5 h-2.5 rounded-[2px] ${outNext() ? 'bg-accent-red' : 'bg-accent-yellow'}`} title={`After round ${n}${outNext() ? ': out the next round' : ''}`} />;
            }}
          </For>
          <span class="ml-1.5 w-12 text-right text-text-primary">{r.gotAway} of {r.seats}</span>
        </span>
      ),
    },
    { key: 'place', label: 'Final place', first: 'asc', value: r => r.player.place, cell: r => (r.player.place ? ordinal(r.player.place) : '–') },
    { key: 'out', label: 'Went out', align: 'left', value: r => (s().winner === r.player.name ? 999 : r.player.outRound), csv: r => wentOut(s(), r.player), cell: r => <span class="text-text-secondary">{wentOut(s(), r.player)}</span> },
  ];
  const cutCols: Col<CutRow>[] = [
    { key: 'n', label: 'Round', first: 'asc', pin: true, width: '3.25rem', value: c => c.n, cell: c => <RoundLink n={c.n} links={props.links} /> },
    {
      key: 'player', label: 'Went out', align: 'left', first: 'asc', pin: true, pinEdge: true, value: c => c.player,
      cell: c => <PlayerLink name={c.player} links={props.links} />,
    },
    { key: 'ranks', label: 'Last three', title: 'Their ranks in this round and the two before', noSort: true, value: c => c.ranks.join(' · '), cell: c => <span class="text-text-secondary">{c.ranks.join(' · ') || '–'}</span> },
    { key: 'avg', label: 'Average', value: c => c.avg, cell: c => fixed(c.avg) },
    { key: 'next', label: 'Closest escape', align: 'left', title: 'The worst average among the players who stayed in', value: c => c.next?.name, cell: c => (c.next ? <PlayerLink name={c.next.name} links={props.links} /> : '–') },
    { key: 'nextAvg', label: 'Their average', value: c => c.next?.avg, cell: c => fixed(c.next?.avg) },
    { key: 'margin', label: 'Margin', title: 'How far behind the closest escape they were', value: c => c.margin, cell: c => (c.margin == null ? '–' : `${c.margin >= 0 ? '+' : '−'}${Math.abs(c.margin).toFixed(2)}`) },
    { key: 'note', label: 'Note', align: 'left', noSort: true, value: c => c.note ?? '', cell: c => <span class="text-text-secondary">{c.note ?? ''}</span> },
  ];
  return (
    <div class="space-y-8">
      <SectionHead title="Survival">
        After each round {s().host} named the players on the hot seat, the ones closest to going out. There were {s().stats.hotSeat.appearances} hot-seat spots over the season, and {s().stats.hotSeat.eliminatedNext} of them went out the round after.
      </SectionHead>
      <StatTable id="hotseat" title="Hot seats" cols={hotCols} rows={hot()} sort={{ key: 'seats', dir: 'desc' }} csvName={`${props.stem}-hot-seats`} />
      <StatTable
        id="cuts"
        title="The cuts"
        about="Who went out each round, on their average placement over that round and the two before it, against the player who only just stayed in. A 5K is safe whatever the average."
        cols={cutCols}
        rows={cuts()}
        sort={{ key: 'n', dir: 'asc' }}
        csvName={`${props.stem}-eliminations`}
      />
    </div>
  );
}

// ─── Rounds ───

export function Rounds(props: SectionProps) {
  const s = () => props.season;
  const all = createMemo(() => roundRows(s()));
  const [continent, setContinent] = createSignal('');
  const [hostOnly, setHostOnly] = createSignal(false);
  const [nobody, setNobody] = createSignal(false);
  const [fiveK, setFiveK] = createSignal(false);
  const rows = createMemo(() =>
    all().filter(r =>
      (!continent() || r.round.continent === continent())
      && (!hostOnly() || r.round.hostPhoto)
      && (!nobody() || r.round.finders.length === 0)
      && (!fiveK() || r.fiveK.length > 0)),
  );
  const cols: Col<RoundRow>[] = [
    { key: 'n', label: 'Round', first: 'asc', pin: true, pinEdge: true, value: r => r.round.n, cell: r => <RoundLink n={r.round.n} label={r.round.label} links={props.links} /> },
    {
      key: 'label', label: 'Where', align: 'left', first: 'asc', value: r => r.round.label,
      cell: r => <span class="inline-flex items-center gap-2 max-w-[18rem]"><ContinentDot name={r.round.continent} /><span class="truncate" title={r.round.label}>{r.round.label}</span></span>,
    },
    { key: 'continent', label: 'Continent', align: 'left', first: 'asc', value: r => r.round.continent, cell: r => <span class="text-text-secondary">{r.round.continent}</span> },
    {
      key: 'owner', label: 'Photo by', align: 'left', first: 'asc', value: r => r.round.owner ?? '',
      cell: r => (r.round.hostPhoto || !r.round.owner ? <span class="text-text-secondary">{r.round.owner}{r.round.hostPhoto ? ' (host)' : ''}</span> : <PlayerLink name={r.round.owner} links={props.links} />),
      csv: r => (r.round.hostPhoto ? `${r.round.owner} (host)` : r.round.owner),
    },
    { key: 'alive', label: 'Players', value: r => r.round.alive },
    { key: 'finders', label: 'Finders', value: r => r.round.finders.length, cell: r => <span class={r.round.finders.length ? '' : 'text-text-muted'}>{r.round.finders.length}</span> },
    { key: 'share', label: 'Found it', title: 'Share of the players still in who found it', value: r => r.round.finders.length / r.round.alive, cell: r => pct(r.round.finders.length / r.round.alive) },
    { key: 'first', label: 'First to find', align: 'left', first: 'asc', value: r => r.round.finders[0] ?? '', cell: r => (r.round.finders[0] ? <PlayerLink name={r.round.finders[0]} links={props.links} /> : <span class="text-text-muted">nobody</span>) },
    { key: 'top', label: 'Ranked 1st', align: 'left', first: 'asc', value: r => r.top ?? '', cell: r => (r.top ? <PlayerLink name={r.top} links={props.links} /> : '–') },
    {
      key: 'closest', label: 'Closest', csvLabel: 'Closest (km)', first: 'asc', value: r => (r.fiveK.length ? 0 : r.closestKm),
      csv: r => (r.fiveK.length ? '5K' : r.closestKm),
      cell: r => (r.fiveK.length ? <span class="font-bold text-accent-yellow">5K</span> : km(r.closestKm)),
    },
    { key: 'median', label: 'Median', csvLabel: 'Median (km)', first: 'asc', title: 'The middle distance of the counted submissions', value: r => r.medianKm, cell: r => <span class="text-text-secondary">{km(r.medianKm)}</span> },
    { key: 'out', label: 'Went out', align: 'left', first: 'asc', value: r => r.round.out.join(', '), cell: r => <span class="text-red-200">{r.round.out.join(', ')}</span> },
    { key: 'gap', label: 'From last', csvLabel: 'From last (km)', title: "Distance from the previous round's location", value: r => r.round.gapKm, cell: r => <span class="text-text-secondary">{km(r.round.gapKm)}</span> },
    { key: 'hours', label: 'Open for', value: r => r.round.hours, cell: r => <span class="text-text-secondary">{r.round.hours != null ? `${Math.round(r.round.hours)} h` : '–'}</span> },
  ];
  const chip = (on: boolean) => `h-8 px-3 rounded-full border text-xs transition-colors ${on ? 'border-accent-yellow/50 bg-accent-yellow/15 text-yellow-100' : 'border-white/10 text-text-secondary hover:text-text-primary'}`;

  return (
    <div class="space-y-6">
      <SectionHead title="Rounds">
        Every round in one row. A round number opens it on the map. Round 1 ran before the submissions thread existed, so it has ranks and finders but no distances.
      </SectionHead>
      <StatTable
        id="rounds"
        title="All rounds"
        cols={cols}
        rows={rows()}
        sort={{ key: 'n', dir: 'asc' }}
        csvName={`${props.stem}-rounds`}
        empty="No round matches those filters."
        toolbar={
          <>
            <button type="button" aria-pressed={hostOnly() ? 'true' : 'false'} class={chip(hostOnly())} onClick={() => setHostOnly(v => !v)}>Host's photos</button>
            <button type="button" aria-pressed={nobody() ? 'true' : 'false'} class={chip(nobody())} onClick={() => setNobody(v => !v)}>Nobody found it</button>
            <button type="button" aria-pressed={fiveK() ? 'true' : 'false'} class={chip(fiveK())} onClick={() => setFiveK(v => !v)}>Had a 5K</button>
            <label class="sr-only" for="rounds-continent">Continent</label>
            <select
              id="rounds-continent"
              value={continent()}
              onChange={e => setContinent(e.currentTarget.value)}
              class="h-8 rounded-lg border border-white/10 bg-bg-secondary px-2 text-xs text-text-primary"
            >
              <option value="">All continents</option>
              <For each={CONTINENTS}>{c => <option value={c.name}>{c.name}</option>}</For>
            </select>
          </>
        }
      />
    </div>
  );
}

// ─── Records ───

export function Records(props: SectionProps) {
  const tables = createMemo(() => records(props.season, (k) => formatDistance(k, { decimals: k < 10 ? 1 : 0 })));
  return (
    <div class="space-y-6">
      <SectionHead title="Records">The season's bests and oddities. Names open a game log, rounds open on the map.</SectionHead>
      <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <For each={tables()}>
          {t => (
            <section class="rounded-xl border border-white/10 bg-white/[0.02] p-3.5" aria-labelledby={`rec-${t.id}`}>
              <h3 id={`rec-${t.id}`} class="text-[11px] font-semibold uppercase tracking-[0.16em] text-accent-yellow mb-1.5">{t.title}</h3>
              <table class="w-full text-sm tabular-nums">
                <tbody>
                  <For each={t.rows}>
                    {(r, i) => (
                      <tr class="border-t border-white/5 first:border-t-0">
                        <td class="py-1.5 pr-2 w-6 text-xs text-text-muted align-top">{i() + 1}</td>
                        <td class="py-1.5 pr-2 min-w-0">
                          <Show
                            when={r.player}
                            fallback={<Show when={r.round != null} fallback={<span class="text-text-primary">{r.label}</span>}><a href={props.links.round(r.round!)} class="text-text-primary hover:text-accent-yellow hover:underline underline-offset-2">{r.label}</a></Show>}
                          >
                            <PlayerLink name={r.player!} links={props.links} />
                          </Show>
                          <Show when={r.note}><div class="text-xs text-text-secondary truncate max-w-[16rem]" title={r.note}>{r.note}</div></Show>
                        </td>
                        <td class="py-1.5 text-right font-semibold text-text-primary whitespace-nowrap align-top">
                          <Show when={r.player && r.round != null} fallback={r.value}>
                            <a href={props.links.round(r.round!)} class="hover:text-accent-yellow hover:underline underline-offset-2">{r.value}</a>
                          </Show>
                        </td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </section>
          )}
        </For>
      </div>
    </div>
  );
}

