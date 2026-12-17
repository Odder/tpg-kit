import { Portal } from '@solidjs/web';
import { type Accessor, createEffect, createMemo, createSignal, For, Show, untrack } from 'solid-js';
import { Button } from '@tpg-kit/ui';
import { Map as MapComponent, MapDisplayOptions, LayerIcons, type LayerOption, type TargetLabel, type ContextMenuExtraOption } from '@tpg-kit/map';
import { MarkerLayer, BatchedArcLayer, BatchedMarkerLayer, GeoJsonAreaLayer, type ArcDefinition, type MarkerDefinition } from '@tpg-kit/map';
import { hostNow, threadMessages, updateThreadMessage, working, roster, teams, playerName, resolveNames, suggestPlayers, competitionFormat, botLink, viewedRound, pushHostNotice } from '../stores/host';
import { botDecide, botMoveCoordinate, botPostIsOpen } from '../stores/host-bot';
import { BOT_HISTORY_WORDS, BOT_STATUS_WORDS } from '../lib/bot/adapter';
import { botPhotoUrl, botPhotoWords } from '../lib/bot/photos';
import { discordPostUrl } from '@tpg-kit/client';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { normalizeName } from '@tpg-kit/scoring';
import { hostTargets } from '../stores/host';
import { messageHasImage, isSubmission, distanceToRoundTargets, teamFromEntries, withScoringSpots, type ScoredEntry } from '@tpg-kit/scoring';
import { reviewTermName, reviewTermsOf } from '@tpg-kit/scoring';
import { parseCoordinate, formatCoordinate, googleMapsUrl, streetViewUrl, googleEarthUrl, peakFinderUrl, distance } from '@tpg-kit/geo';
import { formatDistance, mapTheme } from '@tpg-kit/shell/settings';
import { getDistanceToTargets, getMidpoint, getBearing } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/geo';
import type { ParsedThreadMessage, ScoreAs, SubmissionEntry } from '@tpg-kit/import';
import { regionAt, type GenRegion } from '@tpg-kit/targets';
import { FlagName } from '@tpg-kit/ui';
import { StreetViewCone } from './ReviewStreetViewCone';
import { ScoreAsControl, type ScoreAsCandidate } from './ScoreAsControl';
import { ScoreAsIcon } from '@tpg-kit/ui';
import { ReviewStreetViewPanorama, type StreetViewStatus } from './ReviewStreetViewPanorama';
import { hasGoogleMaps } from '@tpg-kit/browser';
import { siteApi } from '@tpg-kit/shell/api';

// The same post on the bot's own site (the site client's bot.siteUrl).
const botSiteUrl = (guildId: string, roundId: string, submissionId?: string) => siteApi().bot.siteUrl(guildId, roundId, submissionId);

/** "Score as" accent (cyan) — the ring + dashed hop to where a ruling scores. */
const SCORE_AS_COLOR = '#06b6d4';

/** Horizontal field of view of the Street View panorama at its default zoom, degrees. */
const SV_FOV_DEG = 90;

/** With a Maps key we render the interactive panorama (readable heading + location);
 *  without one we fall back to the keyless svembed iframe. Fixed per session. */
const USE_GOOGLE_PANO = hasGoogleMaps();

interface ReviewModalProps {
  open: boolean;
  onClose: () => void;
  /** When set, open focused on this submission instead of the first unreviewed. */
  focusId?: () => string | null;
  /** Where targets can land, as the map behind shows it (null: anywhere). */
  dataset?: Accessor<GeoJSON.FeatureCollection | null>;
  /** The dataset's shapes (countries, or a custom GeoJSON's), to name the one a submission is in. */
  regions?: Accessor<GenRegion[]>;
}

/** What the map can show or hide around the submission (its "Layers" panel). */
type ReviewLayer = 'dataset' | 'targets' | 'lines' | 'cone';

/**
 * Fullscreen review flow: step through submissions one by one, see the actual
 * images, verify or correct the extracted coordinates, and approve/exclude.
 * Review state is persisted by message fingerprint, so re-importing the same
 * thread later only surfaces what's new.
 *
 * Shortcuts: Enter/Space approve · X exclude · ←/→ navigate · M Google Maps · Esc close.
 */
export function ReviewModal(props: ReviewModalProps) {
  // No zoomed photo is left over from the last time it was open.
  const [zoomUrl, setZoomUrl] = createSignal<string | null>(() => {
    props.open;
    return null;
  });

  const queue = createMemo(() =>
    threadMessages().filter(m => messageHasImage(m) || m.entries.length > 0)
  );
  // The cursor is the submission's ID, not its position: another tab adding or
  // removing a submission shifts positions, and the next keypress must still
  // act on the submission that's on screen.
  //
  // On open, it jumps to the focused submission (if any) or the first unreviewed. Only opening it
  // does: the queue is read from the engine as it is then (hostNow), not tracked, so reviewing a
  // message (which changes the queue) doesn't yank the cursor, and which submission was asked for
  // is read as it opens and not followed (untrack), so an ask that arrives while Review is open
  // doesn't either. A derived signal, so the review opens on that submission and draws it once.
  let lastIndex = 0;
  const [cursorId, setCursorId] = createSignal<string | null>(prev => {
    if (!props.open) return prev ?? null;
    const fid = untrack(() => props.focusId?.() ?? null);
    const q = hostNow.threadMessages().filter(m => messageHasImage(m) || m.entries.length > 0);
    const focused = fid ? q.findIndex(m => m.id === fid) : -1;
    const firstNew = q.findIndex(m => !m.reviewed);
    lastIndex = focused >= 0 ? focused : firstNew >= 0 ? firstNew : 0;
    return q[lastIndex]?.id ?? null;
  });
  const index = createMemo(() => {
    const q = queue();
    const at = cursorId() ? q.findIndex(m => m.id === cursorId()) : -1;
    if (at >= 0) return (lastIndex = at);
    return Math.min(lastIndex, Math.max(0, q.length - 1));
  });
  const setIndex = (i: number) => {
    lastIndex = i;
    setCursorId(queue()[i]?.id ?? null);
  };
  const rawCurrent = createMemo<ParsedThreadMessage | null>(() => queue()[index()] ?? null);

  // ─── A post from the TPG bot ───
  // Its photos need a login, so no link to one is stored. They're fetched here, for
  // the post on screen and no other, as every fetch is a logged read at the bot, and
  // handed to the page below as if they'd been there all along.
  const isBot = () => rawCurrent()?.source === 'bot';
  const botOpen = () => { const m = rawCurrent(); return !!m && botPostIsOpen(m); };
  const liveBotLink = () => (flagEnabled('botHook') ? botLink() : undefined);
  const [spoilerShownFor, setSpoilerShownFor] = createSignal<string | null>(null);
  const storedBotPhotos = () => rawCurrent()?.bot?.photos.filter(photo => photo.state === 'stored') ?? [];
  const spoilerHidden = () => storedBotPhotos().some(photo => photo.isSpoiler) && spoilerShownFor() !== rawCurrent()?.id;
  // What Review asks the bot for: the photos of the post on screen. Each run is a new ask, a new object
  // on purpose, so a photo that didn't come is asked for again at the next change, as it always was.
  const botPhotoAsk = createMemo(() => {
    const m = rawCurrent();
    const link = liveBotLink();
    const id = m?.id ?? '';
    // This stays mounted while it's closed, and nobody's looking at a photo then.
    if (!props.open || !m || m.source !== 'bot' || !link || spoilerHidden()) return { id, guildId: null, photos: [] as string[] };
    return { id, guildId: link.guildId, photos: storedBotPhotos().map(photo => photo.id) };
  });
  // The bot's answer, beside the ask it answers. An answer to an older ask shows nothing: the effect
  // used to empty the photos itself before it asked, which is state worked out from what it read,
  // written a flush late. Now `current` works that out, and the effect's only write is the answer.
  const [botImages, setBotImages] = createSignal<{ ask: object | null; urls: string[] }>({ ask: null, urls: [] });
  createEffect(botPhotoAsk, (ask) => {
    const { guildId } = ask;
    if (!guildId) return;
    void Promise.all(ask.photos.map(photo => botPhotoUrl(guildId, photo, 'full').catch(() => null))).then(urls => {
      if (botPhotoAsk() === ask) setBotImages({ ask, urls: urls.filter((url): url is string => !!url) });
    });
  });
  const current = createMemo<ParsedThreadMessage | null>(() => {
    const m = rawCurrent();
    if (m?.source !== 'bot') return m;
    const held = botImages();
    return { ...m, imageUrls: held.ask === botPhotoAsk() ? held.urls : [] };
  });
  const botPostUrl = () => {
    const m = rawCurrent();
    const link = botLink();
    const roundId = viewedRound()?.botRoundId;
    return m && link && roundId ? botSiteUrl(link.guildId, roundId, m.id) : null;
  };
  const botDiscordUrl = () => {
    const m = rawCurrent();
    const link = botLink();
    return m?.bot?.messageId && link ? discordPostUrl(link.guildId, link.threadId, m.bot.messageId) : null;
  };
  /** Why there's no photo to show, for a bot post. */
  const botNoPhoto = () => {
    const m = rawCurrent();
    const photos = m?.bot?.photos ?? [];
    if (photos.length === 0) return 'No photo in this post.';
    if (storedBotPhotos().length > 0) return liveBotLink() ? 'Loading the photo…' : 'Connect this game to the TPG bot to see its photo.';
    return botPhotoWords(photos[0].state, m?.bot?.status === 'incomplete');
  };
  /** A decision that tells the player why: turning a post down, or asking them to fix it. */
  // Both start over with each post.
  const rawId = createMemo(() => rawCurrent()?.id);
  const [asking, setAsking] = createSignal<'reject' | 'request_edit' | null>(() => { rawId(); return null; });
  const rejecting = () => asking() !== null;
  const setRejecting = (on: boolean) => setAsking(on ? 'reject' : null);
  const [rejectReason, setRejectReason] = createSignal<string>(() => { rawId(); return ''; });

  /** The bot owns the decision. It takes a Reopen to change one, there as on Discord. */
  function botVerify(message: ParsedThreadMessage) {
    if (!botPostIsOpen(message)) {
      pushHostNotice({ kind: 'info', text: 'That post has been decided already. Reopen it first.' });
      return;
    }
    if (message.entries.length === 0) {
      pushHostNotice({ kind: 'info', text: 'It needs a coordinate first. Add one below.' });
      return;
    }
    void botDecide(message, 'verify');
    advanceAfterAction();
  }
  function botNotASubmission() {
    const message = current();
    if (!message) return;
    void botDecide(message, 'ignore');
    advanceAfterAction();
  }
  function submitReject(event: Event) {
    event.preventDefault();
    const message = current();
    const reason = rejectReason().trim();
    const decision = asking();
    if (!message || !decision || reason.length < 3) return;
    void botDecide(message, decision, reason);
    setAsking(null);
    advanceAfterAction();
  }
  /** The player is asked to fix their post, with a reason they see. It doesn't count until they have. */
  function askToEdit() {
    const message = current();
    if (!message) return;
    if (botPostIsOpen(message)) setAsking('request_edit');
    else pushHostNotice({ kind: 'info', text: 'That post has been decided already. Reopen it first.' });
  }

  const reviewedCount = createMemo(() => queue().filter(m => m.reviewed).length);

  // ─── Focus within a message: review (image, location) pairs one at a time ───
  const currentId = createMemo(() => current()?.id ?? null);
  // Back to the first pair only when the *message* changes (not on every coord edit).
  const [pairIndex, setPairIndex] = createSignal<number>(() => { currentId(); return 0; });
  const pairCount = createMemo(() => {
    const m = current();
    return Math.max(1, m?.imageUrls.length ?? 0, m?.entries.length ?? 0);
  });
  const focusPair = () => Math.min(pairIndex(), pairCount() - 1);
  const focusedImage = createMemo<string | null>(() => {
    const imgs = current()?.imageUrls ?? [];
    return imgs.length === 0 ? null : imgs[focusPair()] ?? imgs[imgs.length - 1];
  });
  const focusedEntryIndex = createMemo(() => {
    const n = current()?.entries.length ?? 0;
    return n === 0 ? -1 : Math.min(focusPair(), n - 1);
  });
  const focusedCoord = createMemo<Coordinate | null>(() => {
    const i = focusedEntryIndex();
    return i < 0 ? null : current()!.entries[i].coord;
  });

  /** Teams the current submission's players belong to (+ any on no team). */
  const currentTeams = createMemo(() => {
    const byPlayer = new Map<string, string>();
    for (const t of teams()) {
      const label = t.name?.trim() || t.memberIds.map(playerName).join(' + ');
      for (const id of t.memberIds) byPlayer.set(id, label);
    }
    const set = new Set<string>();
    const unmatched: string[] = [];
    const seen = new Set<string>();
    for (const e of current()?.entries ?? []) {
      const name = e.playerId ? byPlayer.get(e.playerId) : undefined;
      if (name) set.add(name);
      else if (teams().length > 0 && e.playerId && !seen.has(e.playerId)) { seen.add(e.playerId); unmatched.push(e.player || playerName(e.playerId)); }
    }
    return { teams: [...set], unmatched };
  });

  /** Plain navigation: strictly sequential. */
  function next() {
    if (index() < queue().length - 1) {
      setIndex(index() + 1);
    } else {
      props.onClose();
    }
  }

  function prev() {
    setIndex(Math.max(0, index() - 1));
  }

  /**
   * After approve/exclude: go to the next UNREVIEWED message, skipping ones
   * already handled (wrapping to earlier ones if needed). When nothing is
   * left to review, the session is done — close.
   */
  function advanceAfterAction() {
    const list = queue();
    for (let i = index() + 1; i < list.length; i++) {
      if (!list[i].reviewed) { setIndex(i); return; }
    }
    for (let i = 0; i < index(); i++) {
      if (!list[i].reviewed) { setIndex(i); return; }
    }
    props.onClose();
  }

  function approve() {
    const message = current();
    if (!message) return;
    if (message.source === 'bot') return botVerify(message);
    const wasReviewed = message.reviewed;
    updateThreadMessage(message.id, { reviewed: true, excluded: false });
    // Updating an already-reviewed item stays put; a fresh decision advances.
    if (!wasReviewed) advanceAfterAction();
  }

  function exclude() {
    const message = current();
    if (!message) return;
    if (message.source === 'bot') {
      if (botPostIsOpen(message)) setRejecting(true);
      else pushHostNotice({ kind: 'info', text: 'That post has been decided already. Reopen it first.' });
      return;
    }
    const wasReviewed = message.reviewed;
    updateThreadMessage(message.id, { reviewed: true, excluded: true });
    if (!wasReviewed) advanceAfterAction();
  }

  /** Gauntlet only: this submission shields its player(s) from the round's cut. */
  const immunityAvailable = () => competitionFormat().mode === 'gauntlet';
  function toggleImmunity() {
    const message = current();
    if (!message || !immunityAvailable()) return;
    updateThreadMessage(message.id, { immune: !message.immune });
  }

  /** Re-open a reviewed item — sends it back to the "needs review" queue. */
  function unreview() {
    const message = current();
    if (!message) return;
    if (message.source === 'bot') {
      void botDecide(message, 'reopen');
      return;
    }
    updateThreadMessage(message.id, { reviewed: false });
  }

  /**
   * The streamline key (V): step to the next image/location pair in this
   * message; on the last pair, approve the message and jump to the next.
   */
  function verifyNext() {
    const message = current();
    if (!message) return;
    if (focusPair() < pairCount() - 1) {
      setPairIndex(focusPair() + 1);
      return;
    }
    if (message.source === 'bot') return botVerify(message);
    updateThreadMessage(message.id, { reviewed: true, excluded: false });
    advanceAfterAction();
  }

  function setEntries(entries: SubmissionEntry[]) {
    const message = current();
    if (!message) return;
    updateThreadMessage(message.id, { entries });
  }

  function updateEntryCoord(entryIndex: number, coord: Coordinate) {
    const message = current();
    if (!message) return;
    if (message.source === 'bot') {
      void botMoveCoordinate(message, entryIndex, coord);
      return;
    }
    setEntries(message.entries.map((e, i) =>
      i === entryIndex ? { ...e, coord, corrected: true } : e
    ));
  }

  /** Reassign a coordinate to another player (mis-attributed "submitting for" posts). */
  function updateEntryPlayer(entryIndex: number, player: string) {
    const message = current();
    const name = player.trim();
    if (!message || !name || message.source === 'bot') return;
    if (message.entries[entryIndex]?.player === name) return;
    // Resolve the typed name to a stable player id (minting one if new), and
    // remember this spelling so it auto-resolves next time.
    const id = resolveNames([name])[0];
    setEntries(message.entries.map((e, i) =>
      i === entryIndex ? { ...e, player: name, playerId: id, match: undefined, corrected: true, autoMatchedFrom: undefined } : e
    ));
  }

  /** Name suggestions for reassignment: the roster + everyone seen in the thread. */
  const nameSuggestions = createMemo(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    const add = (name: string) => {
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        names.push(name);
      }
    };
    roster().forEach(add);
    for (const message of threadMessages()) {
      add(message.username);
      message.entries.forEach(e => add(e.player));
    }
    return names;
  });

  function removeEntry(entryIndex: number) {
    const message = current();
    if (!message || message.source === 'bot') return;
    setEntries(message.entries.filter((_, i) => i !== entryIndex));
  }

  function addEntry(coord: Coordinate) {
    const message = current();
    if (!message) return;
    if (message.source === 'bot') {
      // The bot takes a first coordinate for a post with none, and no more than that.
      if (message.entries.length === 0) void botMoveCoordinate(message, null, coord);
      return;
    }
    setEntries([
      ...message.entries,
      { playerId: resolveNames([message.username])[0], player: message.username, coord, sourceLine: 'added during review', viaMention: false, corrected: true },
    ]);
  }

  // ─── Hand-applied bonuses (the formula's Review terms) ───

  /** The formula's review terms — one control per submission each. */
  const reviewTerms = createMemo(() => reviewTermsOf(working.scoring.formula));

  /** Set (or clear, with null) one review bonus on the current message. */
  function setBonus(termId: string, value: number | null) {
    const message = current();
    if (!message) return;
    const bonuses = { ...message.bonuses };
    if (value == null) delete bonuses[termId];
    else bonuses[termId] = value;
    updateThreadMessage(message.id, { bonuses });
  }

  // ─── Score as (host rulings) ───
  // Resolved over the WHOLE thread: a link can point at any submission in the
  // round, and the spot it lands on follows that one's own ruling.

  const scoredThread = createMemo(() => withScoringSpots(threadMessages()));
  const scoredById = createMemo(() => new Map(scoredThread().map(m => [m.id, m])));
  /** The current message's entries as scoring sees them (`at` = scored spot). */
  const scoredEntries = createMemo<ScoredEntry[]>(() => scoredById().get(currentId() ?? '')?.entries ?? []);

  /** First message per fingerprint — what a link resolves to (as in the engine). */
  const byFingerprint = createMemo(() => {
    const map = new Map<string, ParsedThreadMessage>();
    for (const m of threadMessages()) if (!map.has(m.fingerprint)) map.set(m.fingerprint, m);
    return map;
  });

  /** Does following links from (fp, idx) arrive back at (selfFp, selfIdx)? */
  function linksBackTo(fp: string, idx: number, selfFp: string, selfIdx: number): boolean {
    const seen = new Set<string>();
    let cur = byFingerprint().get(fp)?.entries[idx];
    while (cur?.scoreAs?.kind === 'link') {
      const { fingerprint, entry } = cur.scoreAs;
      if (fingerprint === selfFp && entry === selfIdx) return true;
      const key = `${fingerprint}#${entry}`;
      if (seen.has(key)) return false;
      seen.add(key);
      cur = byFingerprint().get(fingerprint)?.entries[entry];
    }
    return false;
  }

  /** Everything this entry could be scored as: every other coordinate in the
   *  round, minus ones that would loop back onto it. */
  function scoreAsCandidates(entryIndex: number): ScoreAsCandidate[] {
    const message = current();
    const self = message?.entries[entryIndex];
    if (!message || !self) return [];
    const out: ScoreAsCandidate[] = [];
    for (const m of scoredThread()) {
      if (byFingerprint().get(m.fingerprint)?.id !== m.id) continue; // a duplicate no link can address
      m.entries.forEach((e, j) => {
        if (m.id === message.id && j === entryIndex) return;
        if (linksBackTo(m.fingerprint, j, message.fingerprint, entryIndex)) return;
        out.push({
          fingerprint: m.fingerprint,
          entry: j,
          player: e.player || playerName(e.playerId),
          at: e.at,
          awayKm: distance(self.coord, e.coord),
          targetLabel: entryDistance(e.at),
          excluded: m.excluded,
        });
      });
    }
    return out;
  }

  /** Set (or clear, with null) the score-as ruling on one entry. Clearing
   *  drops the key outright, so the context YAML round-trips byte-identically. */
  function setScoreAs(entryIndex: number, value: ScoreAs | null) {
    const message = current();
    if (!message) return;
    setEntries(message.entries.map((e, i) => {
      if (i !== entryIndex) return e;
      const { scoreAs: _old, ...rest } = e;
      return value ? { ...rest, scoreAs: value } : rest;
    }));
  }

  /** Which entry's score-as editor is open — held here because every edit
   *  re-renders the entry card. Closes on navigation. */
  const [scoreAsOpen, setScoreAsOpen] = createSignal<string | null>(() => { currentId(); return null; });
  const scoreAsKey = (entryIndex: number) => `${currentId()}#${entryIndex}`;

  /** Map right-click: score the focused coordinate from here (keeps its note). */
  function scoreFocusedAsHere(coord: Coordinate) {
    const message = current();
    const i = focusedEntryIndex();
    if (!message || i < 0) return;
    const note = message.entries[i].scoreAs?.note;
    setScoreAs(i, { kind: 'spot', coord, ...(note ? { note } : {}) });
  }

  const entryDistance = (coord: Coordinate): string | null => {
    const targets = hostTargets.validTargets();
    if (targets.length === 0) return null;
    return formatDistance(
      distanceToRoundTargets(coord, targets, hostTargets.targetMode(), hostTargets.circleRadius())
    );
  };

  /** The dataset's shape a coordinate is in, by name: "California". Null outside them all. */
  const regionName = (coord: Coordinate): string | null => regionAt(coord, props.regions?.() ?? [])?.name ?? null;

  // ─── Embedded map ───

  const targetCoords = createMemo(() => hostTargets.validTargets().map(t => t.coord));
  const entryCoords = createMemo(() => current()?.entries.map(e => e.coord) ?? []);

  /** Midpoint mode: the team pair + scored midpoint for the current message. */
  const teamMidpoint = createMemo(() => {
    if (working.scoring.scorer !== 'midpoint') return null;
    const message = current();
    if (!message) return null;
    const pair = teamFromEntries(scoredEntries());
    if (!pair) return null;
    // Scored where each partner scores (a ruling moves the midpoint).
    return { ...pair, midpoint: getMidpoint(pair.pair[0].at, pair.pair[1].at) };
  });

  /**
   * Arcs: in midpoint mode the pair line + midpoint → target; otherwise each
   * entry → its nearest target point (mode-aware).
   */
  const entryArcs = createMemo((): ArcDefinition[] => {
    const targets = hostTargets.validTargets();
    const team = teamMidpoint();
    if (team) {
      const arcs: ArcDefinition[] = [{ start: team.coords[0], end: team.coords[1], color: '#a855f7' }];
      if (targets.length > 0) {
        arcs.push({
          start: team.midpoint,
          end: getDistanceToTargets(team.midpoint, targets, hostTargets.targetMode(), hostTargets.circleRadius()).nearestPoint,
        });
      }
      return arcs;
    }
    if (targets.length === 0) return [];
    // From where each entry SCORES — that's the distance being measured.
    return scoredEntries().map(e => ({
      start: e.at,
      end: getDistanceToTargets(e.at, targets, hostTargets.targetMode(), hostTargets.circleRadius()).nearestPoint,
    }));
  });

  /** Score-as rulings on the map: a dashed hop from each ruled coordinate to a
   *  ring where it's scored. The submission marker itself stays put. */
  const scoreAsHops = createMemo((): ArcDefinition[] =>
    scoredEntries().filter(e => e.ruled).map(e => ({ start: e.coord, end: e.at })));
  const scoreAsRings = createMemo((): MarkerDefinition[] =>
    scoredEntries().filter(e => e.ruled).map((e, i) => ({
      id: String(i),
      point: e.at,
      color: SCORE_AS_COLOR,
      strokeColor: SCORE_AS_COLOR,
      size: mapTheme().pointSize + 3,
      hollow: true,
    })));

  /**
   * Fly tight onto the submission's coordinate(s) — the host is verifying the
   * spot, not the geometry of the round. Falls back to the targets when the
   * message has no coordinates yet. In midpoint mode the whole pair +
   * midpoint stays in frame.
   */
  const mapBounds = createMemo<[Coordinate, Coordinate] | null>(() => {
    const team = teamMidpoint();
    const focus = focusedCoord();
    // Non-midpoint: fly tight onto the focused pair's coordinate (and where it's
    // scored, when a ruling moved that).
    const ruled = scoredEntries()[focusedEntryIndex()];
    const entries = team
      ? [...entryCoords(), team.midpoint]
      : focus ? (ruled?.ruled ? [focus, ruled.at] : [focus]) : entryCoords();
    const coords = entries.length > 0 ? entries : targetCoords();
    if (coords.length === 0) return null;
    const lats = coords.map(c => c.lat);
    const lngs = coords.map(c => c.lng);
    // ~0.003° ≈ 300 m around a single point → building-level zoom; targets-only fallback stays wide.
    const pad = entries.length > 0 ? 0.003 : 2;
    return [
      { lat: Math.max(-85, Math.min(...lats) - pad), lng: Math.min(...lngs) - pad },
      { lat: Math.min(85, Math.max(...lats) + pad), lng: Math.max(...lngs) + pad },
    ];
  });

  /** Targets with labels so the context menu shows distances (mode-aware). */
  const reviewTargetLabels = createMemo((): TargetLabel[] => {
    const targets = hostTargets.validTargets();
    const single = targets.length === 1;
    return targets.map((t, i) => ({
      coord: t.coord,
      label: single ? 'target' : `Target #${i + 1}`,
      lineEnd: t.lineEnd,
      mode: hostTargets.targetMode(),
      circleRadius: hostTargets.circleRadius(),
    }));
  });

  /** Right-click actions: relocate the (nearest) extracted point, or add one. */
  const contextMenuOptions = createMemo((): ContextMenuExtraOption[] => {
    const message = current();
    if (!message) return [];
    const options: ContextMenuExtraOption[] = [];
    if (message.entries.length > 0) {
      options.push({
        label: message.entries.length > 1 ? 'Move nearest point here' : 'Move point here',
        icon: '📍',
        divider: true,
        action: coord => {
          const entries = message.entries;
          let nearest = 0;
          for (let i = 1; i < entries.length; i++) {
            if (distance(entries[i].coord, coord) < distance(entries[nearest].coord, coord)) nearest = i;
          }
          updateEntryCoord(nearest, coord);
        },
      });
    }
    if (message.entries.length > 0) {
      options.push({
        label: message.entries.length > 1 ? 'Score focused point as here' : 'Score as here',
        icon: '🎯',
        action: coord => scoreFocusedAsHere(coord),
      });
    }
    options.push({
      label: 'Add coordinate here',
      icon: '➕',
      divider: message.entries.length === 0,
      action: coord => addEntry(coord),
    });
    options.push({
      label: 'Street View here',
      icon: '👁️',
      action: coord => window.open(streetViewUrl(coord.lat, coord.lng), '_blank', 'noopener'),
    });
    return options;
  });

  /** Google Maps link for the focused coordinate. */
  const mapsLink = createMemo(() => {
    const coord = focusedCoord();
    return coord ? googleMapsUrl(coord.lat, coord.lng) : null;
  });

  /** Street View at the focused coordinate — drops into the nearest panorama. */
  const streetViewLink = createMemo(() => {
    const coord = focusedCoord();
    return coord ? streetViewUrl(coord.lat, coord.lng) : null;
  });

  // Embedded Street View pane (key-less legacy svembed endpoint).
  const [showStreetView, setShowStreetView] = createSignal(
    (() => { try { return localStorage.getItem('tpg_host_review_sv') !== 'false'; } catch { return true; } })()
  );
  function toggleStreetView() {
    const next = !showStreetView();
    setShowStreetView(next);
    try { localStorage.setItem('tpg_host_review_sv', String(next)); } catch {}
  }

  // ─── Street View heading & camera position ───
  // `svHeading` is the heading shared by the cone and the panorama. `svCoord`
  // is the camera's actual position: it seeds from the submission coordinate
  // and, in the interactive (keyed) panorama, updates to the snapped/walked
  // location the panorama reports — so the cone's apex sits where Street View
  // really is. `svAim` is the committed heading the keyless iframe loads,
  // decoupled so dragging the cone doesn't thrash-reload it (the interactive
  // panorama ignores svAim and follows svHeading live).
  /** Default aim: point the panorama at the nearest target, so the guess→answer
   *  relationship is framed on open. Falls back to due north with no target. */
  const svSeed = createMemo(() => {
    const coord = focusedCoord();
    if (!coord) return null;
    const targets = hostTargets.validTargets();
    const heading = targets.length
      ? (getBearing(coord, getDistanceToTargets(coord, targets, hostTargets.targetMode(), hostTargets.circleRadius()).nearestPoint) + 360) % 360
      : 0;
    return { coord, heading };
  });
  // Each starts from the seed whenever there is a new one (another coordinate, other targets): the
  // aim, the camera's position, and no coverage status. With no coordinate they stay as they were.
  const [svHeading, setSvHeading] = createSignal<number>(prev => svSeed()?.heading ?? prev ?? 0);
  const [svAim, setSvAim] = createSignal<number>(prev => svSeed()?.heading ?? prev ?? 0);
  const [svCoord, setSvCoord] = createSignal<Coordinate | null>(prev => svSeed()?.coord ?? prev ?? null);
  const [svStatus, setSvStatus] = createSignal<StreetViewStatus | null>(prev => (svSeed() ? null : (prev ?? null)));

  /** The camera anchor: the panorama's true position when known, else the
   *  focused submission coordinate. */
  const svCamera = createMemo<Coordinate | null>(() => svCoord() ?? focusedCoord());

  const svEmbedUrl = createMemo(() => {
    const coord = focusedCoord();
    if (!coord) return null;
    // The cbp (camera) parameter is required — without it Google redirects to
    // an empty world-map embed instead of the panorama. Verified empirically.
    // The second field is the heading (yaw, degrees clockwise from north).
    return `https://maps.google.com/maps?q=&layer=c&cbll=${coord.lat},${coord.lng}&cbp=11,${Math.round(svAim())},0,0,0&output=svembed`;
  });

  // ─── Map layers ───
  // The host's picks, kept in this browser as the pane's is. The dataset is off until it's picked: up
  // close it's a wash of green over the spot being checked.
  const [layerPicks, setLayerPicks] = createSignal<Partial<Record<ReviewLayer, boolean>>>(
    (() => { try { return JSON.parse(localStorage.getItem('tpg_host_review_layers') ?? '{}') ?? {}; } catch { return {}; } })()
  );
  const shows = (id: ReviewLayer) => layerPicks()[id] ?? id !== 'dataset';
  function showLayer(id: ReviewLayer, on: boolean) {
    const next = { ...layerPicks(), [id]: on };
    setLayerPicks(next);
    try { localStorage.setItem('tpg_host_review_layers', JSON.stringify(next)); } catch {}
  }
  const coneCamera = () => (showStreetView() ? svCamera() : null);
  const mapLayers = createMemo<LayerOption[]>(() => {
    const out: LayerOption[] = [];
    const offer = (id: ReviewLayer, about: Pick<LayerOption, 'label' | 'icon' | 'color' | 'description'>) =>
      out.push({ id, ...about, checked: shows(id), onChange: on => showLayer(id, on) });
    if (props.dataset?.()) offer('dataset', { label: 'Dataset', icon: LayerIcons.filter, color: '#22c55e', description: 'Where targets can land' });
    if (targetCoords().length > 0) offer('targets', { label: 'Targets', icon: LayerIcons.target, color: mapTheme().targetColor });
    if (entryArcs().length > 0) offer('lines', { label: 'Distance lines', icon: LayerIcons.paths, color: '#f97316' });
    if (coneCamera()) offer('cone', { label: 'Street View cone', color: '#fbbf24', description: 'Which way Street View looks' });
    return out;
  });

  /** Google Earth at the focused coordinate — top-down, to tilt/rotate from. */
  const earthLink = createMemo(() => {
    const coord = focusedCoord();
    return coord ? googleEarthUrl(coord.lat, coord.lng) : null;
  });

  /** PeakFinder at the focused coordinate — horizon panorama pointed the same way
   *  the Street View camera looks, to match a skyline against named peaks. */
  const peakFinderLink = createMemo(() => {
    const coord = focusedCoord();
    return coord ? peakFinderUrl(coord.lat, coord.lng, svHeading()) : null;
  });

  function openUrl(url: string | null) {
    if (url) window.open(url, '_blank', 'noopener');
  }
  const openInGoogleMaps = () => openUrl(mapsLink());
  const openStreetView = () => openUrl(streetViewLink());
  const openGoogleEarth = () => openUrl(earthLink());
  const openPeakFinder = () => openUrl(peakFinderLink());

  // Keyboard shortcuts while open.
  createEffect(
    () => props.open,
    open => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
      if (e.key === 'Escape') {
        if (zoomUrl()) setZoomUrl(null);
        else if (inInput) target.blur();
        else props.onClose();
        return;
      }
      if (zoomUrl()) return; // while zoomed, swallow other shortcuts
      // A ticked box keeps the focus, but nobody's typing in it: only Space is its own.
      if ((target as HTMLInputElement).type === 'checkbox' ? e.key === ' ' : inInput) return;
      if (e.key === 'v' || e.key === 'V') { e.preventDefault(); verifyNext(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
      else if (e.key === 'Enter' || e.key === ' ' || e.key === 'a' || e.key === 'A') { e.preventDefault(); approve(); }
      else if (e.key === 'x' || e.key === 'X') { e.preventDefault(); exclude(); }
      else if (e.key === 'i' || e.key === 'I') { e.preventDefault(); toggleImmunity(); }
      else if (e.key === 'm' || e.key === 'M') { e.preventDefault(); openInGoogleMaps(); }
      else if (e.key === 's' || e.key === 'S') { e.preventDefault(); openStreetView(); }
      else if (e.key === 'e' || e.key === 'E') { e.preventDefault(); openGoogleEarth(); }
      else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); openPeakFinder(); }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
    },
  );

  return (
    <Show when={props.open}>
      <Portal>
        <div class="fixed inset-0 z-[60] bg-bg-primary flex flex-col">
          {/* Header */}
          <div class="flex items-center justify-between px-4 py-3 border-b border-white/10 flex-shrink-0">
            <div class="flex items-center gap-3">
              <h2 class="text-base font-semibold text-text-primary">Review submissions</h2>
              <span class="text-sm text-text-muted">
                {index() + 1} / {queue().length} · {reviewedCount()} reviewed
              </span>
            </div>
            <button
              class="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors"
              onClick={() => props.onClose()}
              title="Close (Esc)"
            >
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Progress bar */}
          <div class="h-1 bg-white/5 flex-shrink-0">
            <div
              class="h-full bg-accent-green transition-all"
              style={{ width: `${queue().length ? (reviewedCount() / queue().length) * 100 : 0}%` }}
            />
          </div>

          <Show
            when={current()}
            fallback={
              <div class="flex-1 flex items-center justify-center text-text-muted">
                Nothing to review — paste a thread first.
              </div>
            }
          >
            {message => (
              <div class="flex-1 min-h-0 overflow-y-auto md:overflow-hidden md:flex md:flex-col">
                {/* ─── Top: images | details ─── */}
                <div class="grid grid-cols-1 md:grid-cols-[1.45fr_1fr] md:flex-[1.5] md:min-h-0 border-b border-white/10">
                  {/* ─── Images: the focused one, large, + thumbnail strip ─── */}
                  <div class="p-3 flex flex-col gap-2 md:border-r md:border-white/10 md:overflow-hidden">
                    <Show
                      when={message().imageUrls.length > 0}
                      fallback={
                        <div class="flex-1 flex items-center justify-center min-h-[12rem] rounded-xl border border-dashed border-white/15 text-sm text-text-muted text-center px-6">
                          <Show
                            when={isBot()}
                            fallback={
                              <Show
                                when={message().hasImageIndicator}
                                fallback={<span class="text-accent-orange">No image in this message — it won't count as a submission.</span>}
                              >
                                Has an image, but previews need an HTML paste (copy the thread from Discord in the browser).
                              </Show>
                            }
                          >
                            <Show
                              when={spoilerHidden()}
                              fallback={
                                <div class="space-y-1">
                                  <div>{botNoPhoto()}</div>
                                  <Show when={botDiscordUrl()}>
                                    {url => <a class="text-accent-blue hover:text-accent-blue/80" href={url()} target="_blank" rel="noreferrer noopener">Open on Discord</a>}
                                  </Show>
                                </div>
                              }
                            >
                              <div class="space-y-2">
                                <div>They marked this photo as a spoiler.</div>
                                <Button size="sm" variant="secondary" onClick={() => setSpoilerShownFor(rawCurrent()?.id ?? null)}>Show it</Button>
                              </div>
                            </Show>
                          </Show>
                        </div>
                      }
                    >
                      <Show when={message().imageUrls.length > 1}>
                        <div class="text-[11px] text-text-muted flex-shrink-0 text-center">
                          Image {focusPair() + 1} of {message().imageUrls.length}
                        </div>
                      </Show>
                      {/* display:contents so the <img> is the flex item and can fit the column. */}
                      <div class="flex-1 min-h-0 flex items-center justify-center">
                        <button type="button" class="contents" title="Click to zoom" onClick={() => focusedImage() && setZoomUrl(focusedImage()!)}>
                          <img
                            src={focusedImage()!}
                            class="max-h-[70vh] max-w-full md:max-h-full object-contain rounded-xl border border-white/10 cursor-zoom-in"
                            loading="lazy"
                          />
                        </button>
                      </div>
                      <Show when={message().imageUrls.length > 1}>
                        <div class="flex gap-1.5 flex-wrap justify-center flex-shrink-0">
                          <For each={message().imageUrls}>
                            {(url, i) => (
                              <button
                                type="button"
                                class={`w-12 h-12 rounded overflow-hidden border transition ${
                                  i() === focusPair() ? 'border-accent-blue ring-1 ring-accent-blue' : 'border-white/10 opacity-60 hover:opacity-100'
                                }`}
                                title={`Image ${i() + 1}`}
                                onClick={() => setPairIndex(i())}
                              >
                                <img src={url} class="w-full h-full object-cover" loading="lazy" />
                              </button>
                            )}
                          </For>
                        </div>
                      </Show>
                    </Show>
                  </div>

                  {/* ─── Details ─── */}
                  <div class="space-y-4 p-4 md:overflow-y-auto">
                    <div class="flex items-center gap-3 flex-wrap">
                      <span class="text-lg font-semibold text-text-primary"><FlagName text={message().username} /></span>
                      <span class="text-xs text-text-muted">{isBot() ? new Date(message().timestamp).toLocaleString() : message().timestamp}</span>
                      <Show when={message().reviewed}>
                        <span class={`px-2 py-0.5 text-[11px] rounded-full ${message().excluded ? 'bg-accent-red/15 text-accent-red' : 'bg-accent-green/15 text-accent-green'}`}>
                          {message().bot ? BOT_STATUS_WORDS[message().bot!.status] : message().excluded ? 'excluded' : 'approved'}
                        </span>
                      </Show>
                      <Show when={message().bot?.history}>
                        {kind => (
                          <Show
                            when={botPostUrl()}
                            fallback={<span class="px-2 py-0.5 text-[11px] rounded-full bg-accent-orange/15 text-accent-orange">{BOT_HISTORY_WORDS[kind()] ?? kind()}</span>}
                          >
                            {url => (
                              <a class="px-2 py-0.5 text-[11px] rounded-full bg-accent-orange/15 text-accent-orange hover:bg-accent-orange/25 no-underline" href={url()} target="_blank" rel="noreferrer noopener" title="See this photo's history on the bot's site">
                                {BOT_HISTORY_WORDS[kind()] ?? kind()} ↗
                              </a>
                            )}
                          </Show>
                        )}
                      </Show>
                      <Show when={message().bot?.late}>
                        <span class="px-2 py-0.5 text-[11px] rounded-full bg-accent-orange/15 text-accent-orange">After the deadline</span>
                      </Show>
                      <Show when={message().immune}>
                        <span class="px-2 py-0.5 text-[11px] rounded-full bg-accent-purple/15 text-accent-purple flex items-center gap-1" title="Immune to elimination this round">
                          <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.031 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                          </svg>
                          immune
                        </span>
                      </Show>
                      <Show when={!isSubmission(message())}>
                        <span class="px-2 py-0.5 text-[11px] rounded-full bg-accent-orange/15 text-accent-orange">
                          {message().entries.length === 0 ? 'no coordinates' : 'no image'}
                        </span>
                      </Show>
                      <For each={currentTeams().teams}>
                        {tn => <span class="px-2 py-0.5 text-[11px] rounded-full bg-accent-blue/15 text-accent-blue"><FlagName text={tn} /></span>}
                      </For>
                      <Show when={currentTeams().unmatched.length > 0}>
                        <span class="px-2 py-0.5 text-[11px] rounded-full bg-accent-orange/15 text-accent-orange" title={`On no team: ${currentTeams().unmatched.join(', ')}`}>
                          not on a team
                        </span>
                      </Show>
                    </div>

                    {/* Entries (editable) */}
                    <div class="space-y-2">
                      <div class="flex items-start justify-between gap-3">
                        <div class="text-xs font-medium text-text-secondary shrink-0 pt-0.5">Extracted coordinates</div>
                        <div class="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                          <Show when={mapsLink()}>
                            {url => (
                              <a
                                href={url()}
                                target="_blank"
                                rel="noopener"
                                class="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors"
                                title="Open in Google Maps (M)"
                              >
                                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                </svg>
                                Maps
                                <kbd class="px-1 py-0.5 bg-white/10 rounded text-[10px]">M</kbd>
                              </a>
                            )}
                          </Show>
                          <Show when={streetViewLink()}>
                            {url => (
                              <a
                                href={url()}
                                target="_blank"
                                rel="noopener"
                                class="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors"
                                title="Open in Street View (S)"
                              >
                                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                </svg>
                                Street View
                                <kbd class="px-1 py-0.5 bg-white/10 rounded text-[10px]">S</kbd>
                              </a>
                            )}
                          </Show>
                          <Show when={earthLink()}>
                            {url => (
                              <a
                                href={url()}
                                target="_blank"
                                rel="noopener"
                                class="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors"
                                title="Open in Google Earth — top-down; tilt & rotate from there (E)"
                              >
                                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3.6 9h16.8M3.6 15h16.8M12 3a15 15 0 010 18 15 15 0 010-18z" />
                                </svg>
                                Earth
                                <kbd class="px-1 py-0.5 bg-white/10 rounded text-[10px]">E</kbd>
                              </a>
                            )}
                          </Show>
                          <Show when={peakFinderLink()}>
                            {url => (
                              <a
                                href={url()}
                                target="_blank"
                                rel="noopener"
                                class="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors"
                                title="Open in PeakFinder, horizon pointed along the current Street View heading (P)"
                              >
                                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 20h18L14.5 8.5l-3 5-2.5-3.5L3 20z" />
                                </svg>
                                PeakFinder
                                <kbd class="px-1 py-0.5 bg-white/10 rounded text-[10px]">P</kbd>
                              </a>
                            )}
                          </Show>
                        </div>
                      </div>
                      <For keyed={false} each={message().entries}>
                        {(entry, entryIndex) => (
                          <div
                            class={`px-3 py-2 bg-bg-secondary rounded-lg border space-y-1.5 cursor-pointer transition-colors ${
                              entryIndex === focusedEntryIndex() ? 'border-accent-blue/60 ring-1 ring-accent-blue/40' : 'border-white/10'
                            }`}
                            onClick={() => setPairIndex(entryIndex)}
                            title="Focus this location"
                          >
                            <div class="flex items-center justify-between gap-2 text-xs">
                              <span class="flex items-center gap-1 min-w-0">
                                <input
                                  class={`bg-transparent border-b border-transparent hover:border-white/20 focus:border-accent-blue/50 focus:outline-none min-w-0 w-32 ${
                                    entry().viaMention ? 'text-accent-purple' : 'text-text-secondary'
                                  }`}
                                  value={entry().player}
                                  readonly={isBot()}
                                  list="review-name-suggestions"
                                  title={isBot() ? "The bot says whose this is" : 'Reassign this coordinate to another player'}
                                  onChange={e => updateEntryPlayer(entryIndex, e.currentTarget.value)}
                                  onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                                />
                                <span class="text-text-muted flex-shrink-0">
                                  {entry().viaMention ? '(tagged)' : ''}
                                  {entry().corrected ? ' · corrected' : ''}
                                </span>
                                <Show when={entry().autoMatchedFrom}>
                                  <span
                                    class="text-accent-blue/80 flex-shrink-0"
                                    title={`Auto-matched to your roster — submitted as “${entry().autoMatchedFrom}”`}
                                  >
                                    ≈ <FlagName text={entry().autoMatchedFrom} />
                                  </span>
                                </Show>
                              </span>
                              <div class="flex items-center gap-2">
                                <Show
                                  when={scoredEntries()[entryIndex]?.ruled}
                                  fallback={
                                    <Show when={entryDistance(entry().coord)}>
                                      {dist => <span class="text-text-muted">{dist()} from target</span>}
                                    </Show>
                                  }
                                >
                                  <Show when={entryDistance(scoredEntries()[entryIndex].at)}>
                                    {dist => (
                                      <span
                                        class="flex items-center gap-1 text-accent-cyan"
                                        title={`Scored as — submitted ${entryDistance(entry().coord) ?? ''} from target`}
                                      >
                                        <ScoreAsIcon class="w-3 h-3" />
                                        {dist()} from target
                                      </span>
                                    )}
                                  </Show>
                                </Show>
                                <Show when={!isBot()}>
                                <button
                                  class="p-1 rounded text-text-muted hover:text-accent-red hover:bg-white/10"
                                  title="Remove this coordinate"
                                  onClick={() => removeEntry(entryIndex)}
                                >
                                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                                  </svg>
                                </button>
                                </Show>
                              </div>
                            </div>
                            {/* ── Identity clarity: who's this credited to, and is it a new/unknown player? ── */}
                            <Show when={normalizeName(entry().player) !== normalizeName(message().username)}>
                              <div class="flex items-start gap-1.5 px-2 py-1.5 rounded-md bg-accent-orange/10 border border-accent-orange/30 text-[11px] text-accent-orange">
                                <span>
                                  Credited to <span class="font-semibold"><FlagName text={entry().player} /></span>, but <span class="font-semibold"><FlagName text={message().username} /></span> posted it — treated as submitting on their behalf.<Show when={!isBot()}> If that's wrong, reassign it above.</Show>
                                </span>
                              </div>
                            </Show>
                            <Show when={entry().match === 'none'}>
                              <div
                                class={[
                                  'px-2 py-1.5 rounded-md border text-[11px] space-y-1',
                                  {
                                    'bg-accent-orange/10 border-accent-orange/30 text-accent-orange': !entry().playerId,
                                    'bg-accent-blue/10 border-accent-blue/30 text-accent-blue': !!entry().playerId,
                                  },
                                ]}
                              >
                                <div class="flex items-start gap-1.5">
                                  <span class="shrink-0">{entry().playerId ? '🆕' : '🚫'}</span>
                                  <span>
                                    <Show
                                      when={entry().playerId}
                                      fallback={<><span class="font-semibold"><FlagName text={entry().player} /></span> isn't on the roster, and it's locked — approving won't add them. Reassign to an existing player, or add them on the Setup page.</>}
                                    >
                                      New player — <span class="font-semibold"><FlagName text={entry().player} /></span> hasn't submitted before. Approving will create them.
                                    </Show>
                                  </span>
                                </div>
                                <Show when={!isBot() && suggestPlayers(entry().player, entry().playerId).length > 0}>
                                  <div class="flex items-center gap-1.5 flex-wrap pl-5">
                                    <span class="text-text-muted">Did you mean</span>
                                    <For each={suggestPlayers(entry().player, entry().playerId)}>
                                      {s => (
                                        <button
                                          type="button"
                                          class="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-text-primary transition-colors"
                                          onClick={() => updateEntryPlayer(entryIndex, s.name)}
                                          title={`Reassign to ${s.name}`}
                                        >
                                          <FlagName text={s.name} />
                                        </button>
                                      )}
                                    </For>
                                    <span class="text-text-muted">?</span>
                                  </div>
                                </Show>
                              </div>
                            </Show>
                            <CoordEditor
                              coord={entry().coord}
                              onCommit={coord => updateEntryCoord(entryIndex, coord)}
                            />
                            <ScoreAsControl
                              value={entry().scoreAs}
                              resolved={!entry().scoreAs || !!scoredEntries()[entryIndex]?.ruled}
                              scoredDistance={entryDistance(scoredEntries()[entryIndex]?.at ?? entry().coord)}
                              submittedDistance={entryDistance(entry().coord)}
                              candidates={scoreAsCandidates(entryIndex)}
                              onChange={value => setScoreAs(entryIndex, value)}
                              open={scoreAsOpen() === scoreAsKey(entryIndex)}
                              onOpenChange={o => setScoreAsOpen(o ? scoreAsKey(entryIndex) : null)}
                              leading={
                                <Show when={regionName(entry().coord)}>
                                  {name => <div class="text-[11px] text-text-muted truncate" title={name()}>in {name()}</div>}
                                </Show>
                              }
                            />
                          </div>
                        )}
                      </For>
                      <Show when={!isBot() || message().entries.length === 0}>
                        <AddEntryRow onAdd={addEntry} />
                      </Show>
                      <datalist id="review-name-suggestions">
                        <For each={nameSuggestions()}>{name => <option value={name} />}</For>
                      </datalist>

                      {/* Midpoint mode: what actually gets scored */}
                      <Show when={teamMidpoint()}>
                        {team => (
                          <div class="px-3 py-2 bg-accent-orange/10 border border-accent-orange/30 rounded-lg text-xs space-y-0.5">
                            <div class="font-medium text-text-primary">
                              Midpoint — <FlagName text={team().players.join(' + ')} />
                            </div>
                            <div class="font-mono text-text-secondary">
                              {formatCoordinate(team().midpoint.lat, team().midpoint.lng, 5)}
                            </div>
                            <Show when={entryDistance(team().midpoint)}>
                              {dist => <div class="text-text-muted">{dist()} from target</div>}
                            </Show>
                          </div>
                        )}
                      </Show>
                      <Show when={working.scoring.scorer === 'midpoint' && (current()?.entries.length ?? 0) > 0 && !teamMidpoint()}>
                        <div class="text-[11px] text-accent-orange">
                          Can't form a midpoint team — needs a partner tag or a second coordinate.
                        </div>
                      </Show>
                    </div>

                    {/* Hand-applied bonuses — one control per Review term in the formula.
                        Only rendered when the formula defines them, so most hosts never
                        see this section. */}
                    <Show when={reviewTerms().length > 0}>
                      <div class="space-y-1.5">
                        <div class="text-xs font-medium text-text-secondary">
                          Bonuses <span class="font-normal text-text-muted">· applied to this submission's score</span>
                        </div>
                        <div class="px-3 bg-bg-secondary rounded-lg border border-white/10 divide-y divide-white/5">
                          <For each={reviewTerms()}>
                            {term => (
                              <Show
                                when={term.control === 'mark'}
                                fallback={
                                  <div class="flex items-center gap-2 py-2 text-xs">
                                    <span class="flex-1 text-text-primary truncate">{reviewTermName(term)}</span>
                                    <span class="text-text-muted">{term.op === 'multiply' ? '×' : '+'}</span>
                                    <input
                                      type="number"
                                      step="any"
                                      class="w-20 px-1.5 py-0.5 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary text-right
                                             placeholder:text-text-muted/50 focus:outline-none focus:border-accent-blue/50
                                             [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                      placeholder={term.op === 'multiply' ? '1' : '0'}
                                      title={term.op === 'multiply'
                                        ? "Multiplies this submission's score — empty leaves it untouched"
                                        : "Added to this submission's score — negative works as a penalty, empty leaves it untouched"}
                                      value={message().bonuses?.[term.id] ?? ''}
                                      onInput={e => {
                                        const v = e.currentTarget.value.trim();
                                        const n = Number(v);
                                        setBonus(term.id, v === '' || !Number.isFinite(n) ? null : n);
                                      }}
                                    />
                                    <Show when={term.op === 'add'}><span class="text-text-muted">pts</span></Show>
                                  </div>
                                }
                              >
                                <label class="flex items-center gap-2 py-2 text-xs cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    class="rounded border-white/20"
                                    checked={message().bonuses?.[term.id] != null}
                                    onChange={e => setBonus(term.id, e.currentTarget.checked ? 1 : null)}
                                  />
                                  <span class="flex-1 text-text-primary truncate">{reviewTermName(term)}</span>
                                  <span class="text-text-muted">{term.op === 'multiply' ? `×${term.amount ?? 1} score` : `+${term.amount ?? 0} pts`}</span>
                                </label>
                              </Show>
                            )}
                          </For>
                        </div>
                      </div>
                    </Show>

                    {/* Immunity — gauntlet only: a standout photo shields its
                        player(s) from this round's cut (it passes to the
                        next-worst competitor instead). */}
                    <Show when={immunityAvailable()}>
                      <div class="space-y-1.5">
                        <div class="text-xs font-medium text-text-secondary">
                          Immunity <span class="font-normal text-text-muted">· protects from this round's elimination</span>
                        </div>
                        <label
                          class={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer select-none transition-colors ${
                            message().immune ? 'bg-accent-purple/10 border-accent-purple/40' : 'bg-bg-secondary border-white/10'
                          }`}
                          title="The cut skips this submission's player(s) and passes to the next-worst competitor"
                        >
                          <input
                            type="checkbox"
                            class="rounded border-white/20"
                            checked={!!message().immune}
                            onChange={toggleImmunity}
                          />
                          <svg class={`w-3.5 h-3.5 flex-shrink-0 ${message().immune ? 'text-accent-purple' : 'text-text-muted'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.031 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                          </svg>
                          <span class="flex-1 text-text-primary">This photo earns immunity — can't be eliminated this round</span>
                          <kbd class="px-1 py-0.5 bg-white/10 rounded text-[10px]">I</kbd>
                        </label>
                      </div>
                    </Show>

                    {/* Raw message */}
                    <div>
                      <div class="text-xs font-medium text-text-secondary mb-1">Raw message</div>
                      <pre class="px-3 py-2 bg-bg-secondary rounded-lg border border-white/10 text-xs text-text-muted whitespace-pre-wrap break-words max-h-40 overflow-y-auto">{message().body || '(no text)'}</pre>
                    </div>
                  </div>

                </div>

                {/* ─── Bottom: map + embedded Street View ─── */}
                <div class="h-[45vh] md:h-auto md:flex-1 md:min-h-0 flex">
                  <div class="relative flex-1">
                    <MapComponent
                      center={entryCoords()[0] ?? targetCoords()[0] ?? { lat: 20, lng: 0 }}
                      zoom={3}
                      minZoom={1}
                      flyToBounds={mapBounds()}
                      flyToMaxZoom={17}
                      targets={reviewTargetLabels()}
                      contextMenuExtraOptions={contextMenuOptions()}
                      class="absolute inset-0"
                    >
                      <Show when={shows('dataset')}>
                        <GeoJsonAreaLayer id="review-dataset" data={props.dataset?.() ?? null} color="#22c55e" />
                      </Show>
                      <Show when={shows('lines')}>
                        <BatchedArcLayer
                          id="review-arcs"
                          arcs={entryArcs()}
                          color="#f97316"
                          width={1.5}
                          opacity={0.7}
                        />
                      </Show>
                      <BatchedArcLayer
                        id="review-score-as"
                        arcs={scoreAsHops()}
                        color={SCORE_AS_COLOR}
                        width={2}
                        opacity={0.9}
                        dashArray={[2, 2]}
                      />
                      <Show when={shows('targets')}>
                        <MarkerLayer
                          id="review-targets"
                          points={targetCoords()}
                          color={mapTheme().targetColor}
                          size={mapTheme().targetSize}
                        />
                      </Show>
                      <MarkerLayer
                        id="review-entries"
                        points={entryCoords()}
                        color={teamMidpoint() ? '#a855f7' : '#f97316'}
                        size={mapTheme().pointSize + 2}
                      />
                      <BatchedMarkerLayer id="review-score-as-rings" markers={scoreAsRings()} />
                      <MarkerLayer
                        id="review-midpoint"
                        points={teamMidpoint() ? [teamMidpoint()!.midpoint] : []}
                        color="#f97316"
                        size={mapTheme().pointSize + 3}
                      />
                      {/* The focused submission — the point being scored, and the
                          prominent one. Kept visible under Street View so the smaller
                          camera marker reads as the offset reference it is. */}
                      <MarkerLayer
                        id="review-focus"
                        points={focusedCoord() ? [focusedCoord()!] : []}
                        color="#3b82f6"
                        size={mapTheme().pointSize + 6}
                      />
                      {/* Street View camera + view cone — where and which way the
                          panorama pane is looking. Drag the cone to re-aim it; with
                          a Maps key the panorama also drives it back (two-way). */}
                      <Show when={shows('cone') && coneCamera()}>
                        {camera => (
                          <StreetViewCone
                            coord={camera()}
                            heading={svHeading()}
                            fov={SV_FOV_DEG}
                            rotatable={!USE_GOOGLE_PANO}
                            onRotate={setSvHeading}
                            onCommit={setSvAim}
                          />
                        )}
                      </Show>

                      <MapDisplayOptions layers={mapLayers()} />
                    </MapComponent>
                  </div>

                  {/* Street View pane, desktop only. With a Maps key: the interactive
                      panorama, whose heading + position drive the cone (two-way). Without
                      one: the keyless svembed iframe (map-driven cone only). */}
                  <Show when={showStreetView() && focusedCoord()}>
                    <div class="relative flex-1 border-l border-white/10 hidden md:block">
                      <Show
                        when={USE_GOOGLE_PANO}
                        fallback={
                          <Show when={svEmbedUrl()}>
                            {url => (
                              // `credentialless` lets the cross-origin frame load under our
                              // COEP header (needed for WASM threads). Chromium-only attr —
                              // on Firefox/Safari COEP blocks the embed and the pane stays
                              // empty; the S-shortcut new-tab flow still works there.
                              <iframe
                                ref={el => el.setAttribute('credentialless', '')}
                                src={url()}
                                class="absolute inset-0 w-full h-full border-0"
                                referrerpolicy="no-referrer-when-downgrade"
                                title="Street View at the submission"
                              />
                            )}
                          </Show>
                        }
                      >
                        <ReviewStreetViewPanorama
                          coord={svCamera()!}
                          heading={svHeading()}
                          onPovChange={setSvHeading}
                          onPositionChange={setSvCoord}
                          onStatus={setSvStatus}
                        />
                        <Show when={svStatus() === 'none' || svStatus() === 'error'}>
                          <div class={['absolute inset-x-0 bottom-0 p-2 bg-bg-primary/85 text-[11px] text-center pointer-events-none', { 'text-accent-orange': svStatus() === 'none', 'text-accent-red': svStatus() === 'error' }]}>
                            <Show
                              when={svStatus() === 'none'}
                              fallback={<>Couldn't load Street View — check the API key's referrer &amp; API restrictions in the Google Cloud console.</>}
                            >
                              No Street View coverage within ~{60} m of this point.
                            </Show>
                          </div>
                        </Show>
                      </Show>
                    </div>
                  </Show>
                </div>
              </div>
            )}
          </Show>

          {/* Footer */}
          <div class="border-t border-white/10 px-4 py-3 flex-shrink-0">
            <div class="flex items-center justify-between gap-3 flex-wrap">
              <div class="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={prev} disabled={index() === 0}>
                  ← Prev
                </Button>
                <Button variant="ghost" size="sm" onClick={next}>
                  Next →
                </Button>
                <Button variant="ghost" size="sm" class="hidden md:inline-block" onClick={toggleStreetView}>
                  {showStreetView() ? 'Hide Street View' : 'Show Street View'}
                </Button>
              </div>
              <div class="hidden md:flex items-center gap-3 text-[11px] text-text-muted">
                <span><kbd class="px-1 py-0.5 bg-accent-blue/20 text-accent-blue rounded">V</kbd> verify · next</span>
                <span><kbd class="px-1 py-0.5 bg-white/10 rounded">Enter</kbd> approve</span>
                <span><kbd class="px-1 py-0.5 bg-white/10 rounded">X</kbd> exclude</span>
                <span><kbd class="px-1 py-0.5 bg-white/10 rounded">←</kbd><kbd class="px-1 py-0.5 bg-white/10 rounded ml-0.5">→</kbd> navigate</span>
                <span><kbd class="px-1 py-0.5 bg-white/10 rounded">M</kbd> Maps</span>
                <span><kbd class="px-1 py-0.5 bg-white/10 rounded">S</kbd> Street View</span>
                <span><kbd class="px-1 py-0.5 bg-white/10 rounded">E</kbd> Earth</span>
                <span><kbd class="px-1 py-0.5 bg-white/10 rounded">P</kbd> PeakFinder</span>
              </div>
              <Show
                when={isBot()}
                fallback={
              <div class="flex items-center gap-2">
                <Show when={current()?.reviewed}>
                  <Button variant="ghost" size="sm" onClick={unreview} title="Send back to needs-review">
                    Re-open
                  </Button>
                </Show>
                <Button variant="danger" size="sm" onClick={exclude} disabled={!current()}>
                  Exclude
                </Button>
                <Button size="sm" onClick={verifyNext} disabled={!current()} title="Verify this image & location, then next (V)">
                  {focusPair() < pairCount() - 1 ? `Verify ${focusPair() + 1}/${pairCount()} →` : 'Verify →'}
                </Button>
              </div>
                }
              >
                <div class="flex flex-wrap items-center gap-2">
                  <Show when={botDiscordUrl()}>
                    {url => <a class="text-[11px] text-accent-blue hover:text-accent-blue/80" href={url()} target="_blank" rel="noreferrer noopener">Discord ↗</a>}
                  </Show>
                  <Show when={botPostUrl()}>
                    {url => <a class="text-[11px] text-accent-blue hover:text-accent-blue/80" href={url()} target="_blank" rel="noreferrer noopener" title="This photo's history, and everything else, on the bot's site">Bot's site ↗</a>}
                  </Show>
                  <Show
                    when={!rejecting()}
                    fallback={
                      <form class="flex flex-wrap items-center gap-2" onSubmit={submitReject}>
                        <label for="bot-reject-reason" class="text-xs font-medium text-text-primary">
                          {asking() === 'request_edit' ? 'What should they change? The player sees this.' : 'Why? The player sees this.'}
                        </label>
                        <input
                          id="bot-reject-reason"
                          ref={element => queueMicrotask(() => element.focus())}
                          class="w-64 px-2 py-1 text-xs rounded-md bg-bg-primary border border-white/15 text-text-primary focus:border-accent-blue/50 focus:outline-none"
                          maxlength={200}
                          value={rejectReason()}
                          onInput={event => setRejectReason(event.currentTarget.value)}
                        />
                        <Show
                          when={asking() === 'request_edit'}
                          fallback={<Button size="sm" variant="danger" type="submit" disabled={rejectReason().trim().length < 3}>Reject, and say so in the thread</Button>}
                        >
                          <Button size="sm" type="submit" disabled={rejectReason().trim().length < 3} title="The bot tells them in the thread. Their post doesn't count until they've edited it.">
                            Ask them to edit it
                          </Button>
                        </Show>
                        <Button size="sm" variant="ghost" type="button" onClick={() => setAsking(null)}>Cancel</Button>
                      </form>
                    }
                  >
                    <Show
                      when={botOpen()}
                      fallback={
                        <Button variant="ghost" size="sm" onClick={unreview} title="Decide this post again">
                          Reopen
                        </Button>
                      }
                    >
                      <Button variant="ghost" size="sm" onClick={botNotASubmission} title="It isn't a submission at all. Nothing goes in the thread.">
                        Not a submission
                      </Button>
                      <Button variant="secondary" size="sm" onClick={askToEdit} title="Ask the player to fix their post, with a reason they see. It doesn't count until they have.">
                        Ask to edit
                      </Button>
                      <Button variant="danger" size="sm" onClick={exclude} title="Turn it down, with a reason the player sees (X)">
                        Reject
                      </Button>
                      <Button size="sm" onClick={verifyNext} title="Verify this image & location, then next (V)">
                        {focusPair() < pairCount() - 1 ? `Verify ${focusPair() + 1}/${pairCount()} →` : 'Verify →'}
                      </Button>
                    </Show>
                  </Show>
                </div>
              </Show>
            </div>
          </div>
        </div>
      </Portal>

      {/* Click-to-zoom lightbox */}
      <Show when={zoomUrl()}>
        <Portal>
          <div
            class="fixed inset-0 z-[70] bg-black/90 flex items-center justify-center p-4 cursor-zoom-out animate-fade-in"
            onClick={() => setZoomUrl(null)}
            title="Click anywhere to close"
          >
            <img src={zoomUrl()!} class="max-w-[96vw] max-h-[96vh] object-contain rounded-lg" />
            <button
              class="absolute top-3 right-3 p-2 rounded-lg bg-white/10 text-white hover:bg-white/20"
              onClick={() => setZoomUrl(null)}
            >
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </Portal>
      </Show>
    </Show>
  );
}

/** Coordinate text input that commits on Enter/blur when the value parses. */
function CoordEditor(props: { coord: Coordinate; onCommit: (coord: Coordinate) => void }) {
  const [dirty, setDirty] = createSignal(false);
  // The same, kept plainly: Enter commits and then blurs, and the blur's commit runs before the
  // signal shows the first one's `false`.
  let dirtyNow = false;
  const markDirty = (next: boolean) => {
    dirtyNow = next;
    setDirty(next);
  };

  // Reflects external changes (navigating to another message) when not editing.
  const [text, setText] = createSignal<string>(prev => {
    const formatted = formatCoordinate(props.coord.lat, props.coord.lng, 6);
    return dirty() && prev !== undefined ? prev : formatted;
  });

  const parsed = createMemo(() => parseCoordinate(text()));

  function commit() {
    const coord = parsed();
    if (dirtyNow && coord && (coord.lat !== props.coord.lat || coord.lng !== props.coord.lng)) {
      props.onCommit(coord);
    }
    markDirty(false);
  }

  return (
    <input
      class={`w-full px-2.5 py-1.5 bg-bg-tertiary border rounded-lg text-xs font-mono text-text-primary focus:outline-none ${
        parsed() ? 'border-white/10 focus:border-accent-blue/50' : 'border-accent-red/60'
      }`}
      value={text()}
      onInput={e => { setText(e.currentTarget.value); markDirty(true); }}
      onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') { commit(); e.currentTarget.blur(); } }}
      title="Correct the coordinate — any format works"
    />
  );
}

/** Inline "add a missed coordinate" row. */
function AddEntryRow(props: { onAdd: (coord: Coordinate) => void }) {
  const [text, setText] = createSignal('');
  const parsed = createMemo(() => parseCoordinate(text()));

  function add() {
    const coord = parsed();
    if (!coord) return;
    props.onAdd(coord);
    setText('');
  }

  return (
    <div class="flex gap-2">
      <input
        class="flex-1 px-2.5 py-1.5 bg-bg-tertiary border border-white/10 rounded-lg text-xs font-mono text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-blue/50"
        placeholder="Add a missed coordinate…"
        value={text()}
        onInput={e => setText(e.currentTarget.value)}
        onKeyDown={e => { if (e.key === 'Enter') add(); }}
      />
      <Button size="sm" variant="secondary" disabled={!parsed()} onClick={add}>
        Add
      </Button>
    </div>
  );
}
