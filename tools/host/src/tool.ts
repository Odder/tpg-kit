import { defineTool } from '@tpg-kit/shell';
// The flags' entry, for the types only: the declaration below adds the host's three to its registry.
import type {} from '@tpg-kit/shell/flags';
import BackupStatus from './BackupStatus';

// The Host section: for signed-in organisers. Every route is behind the sign-in gate, and the site's
// nav hides the section while signed out. One page renders every mode, from the path. /host and
// /host/generate (the Generate page, split into Generators and Round) land on Round. The host
// keeps living at the site's own origin (D8: its IndexedDB and sign-in are per origin).
//
// The slots: the context menu at the right of the sub-nav while the section is active, and the cloud
// backup's status line in the user chip's menu. The status line is part of the site's first chunk,
// so its module stays tiny and free of the host's stores. The three flags are the host's (D47), each
// off by default, with a note on what it gates; their choke points are the host's (fairOn() in the
// round, the Setup page's Competition picker, the bot hook).

declare module '@tpg-kit/shell/flags' {
  interface FlagRegistry {
    fairDraw: true;
    pairingFormats: true;
    botHook: true;
  }
}

export default defineTool({
  id: 'host',
  title: 'Host',
  description: 'Runs a competition: its setup and generators, the rounds, submissions, leaderboard and announcements.',
  section: 'host',
  requiresAuth: true,
  routes: [
    { path: '/host/setup', component: () => import('./Host'), nav: { label: 'Setup' }, name: 'setup' },
    { path: '/host/generators', component: () => import('./Host'), nav: { label: 'Generators' }, name: 'generators' },
    { path: '/host/round', component: () => import('./Host'), nav: { label: 'Round' }, name: 'round' },
    { path: '/host/communications', component: () => import('./Host'), nav: { label: 'Communications' }, name: 'communications' },
    { path: '/host/submissions', component: () => import('./Host'), nav: { label: 'Submissions' }, name: 'submissions' },
    { path: '/host/leaderboard', component: () => import('./Host'), nav: { label: 'Leaderboard' }, name: 'leaderboard' },
    { path: '/host/scoreboard', component: () => import('./Host'), nav: { label: 'Standings' }, name: 'scoreboard' },
    { path: '/host/configurations', component: () => import('./Host'), nav: { label: 'Contexts' }, name: 'configurations' },
  ],
  redirects: {
    '/host': '/host/round',
    '/host/generate': '/host/round',
  },
  status: 'stable',
  slots: {
    subNav: () => import('./HostContextMenu'),
    userMenu: { status: BackupStatus },
  },
  flags: [
    {
      id: 'fairDraw',
      default: false,
      note:
        'Fair Draw — provably-fair round generation in the host tool: commit the ' +
        "round's settings up front, then let the coordinates draw themselves from " +
        "drand's public randomness at the committed moment.\n\n" +
        "Off since 2026-07-26. Nothing is broken; it's hidden until we want it back. " +
        "What the flag covers: the host's Fair Draw card and its commit/draw path, " +
        'the pending-draw countdown published to boards, and the {verify} chip in the ' +
        'announcement palette.\n\n' +
        'What it deliberately does NOT cover: /verify, and the proof links on rounds ' +
        'that were already drawn. Those are driven by published data — a board that ' +
        'promised verifiability has to keep it, flag or no flag.',
    },
    {
      id: 'pairingFormats',
      default: false,
      note:
        'Pairing formats — the three competition modes where competitors are drawn ' +
        'against each other rather than all scored on one leaderboard: Tournament ' +
        '(single-elim bracket), Swiss and Group stage.\n\n' +
        'Off since 2026-08-22. The engine is written and tested (lib/host/formats.ts, ' +
        "the RoundMatch plumbing, the Swiss/Group standings tables) — what's missing " +
        'is the hosting experience around it, so a host who picks one today ends up ' +
        'somewhere half-built. Standard and Gauntlet are the two supported formats.\n\n' +
        "What the flag covers: which modes the Setup page's Competition picker lets " +
        'you CHOOSE (isFormatActive in lib/host/rounds.ts). Turning it on brings the ' +
        'three back, with their bracket/seeding/rounds settings.\n\n' +
        'What it deliberately does NOT cover: a context that is already on one of ' +
        'these formats. Its rounds, matches and standings keep working, and its mode ' +
        'stays selected in the picker — the flag gates picking a pairing format, not ' +
        'honouring a competition already being played as one.',
    },
    {
      id: 'botHook',
      default: false,
      note:
        'The TPG bot: a Host competition takes its submissions from a game on the ' +
        'bot, with nothing to paste, and review decisions go back to it.\n\n' +
        "Off since 2026-11-06, while it's built and tried on a test server. The hook " +
        "needs the bot's API, and real rounds need the bot's backups and hardening " +
        "done first (tpg-bot's docs/decisions.md). What the flag covers: the Setup " +
        'page\'s "TPG bot" card (connecting a game), the round bar\'s bot steps (start, ' +
        'end, post results), what Communications sends through the bot, and the sync ' +
        'behind it all. On, a host can connect a game. Off, the round bar walks the ' +
        "paste-and-copy way, as for any competition that isn't on the bot.\n\n" +
        'What it deliberately does NOT cover: rows already in a round. A context ' +
        'that was linked keeps its posts and rulings with the flag off, and just stops ' +
        'updating. Bot rows still render in Review, using their stored data.',
    },
  ],
  storage: [
    {
      id: 'host',
      order: 60,
      label: 'Host',
      // Contexts live in IndexedDB (the host database, `tpg-host`); these keys
      // are small markers (which context a browser last opened, the storage
      // version) and copies left over from before the host database.
      description: 'Host markers and older copies of host data. Your contexts themselves are stored in IndexedDB.',
      reclaimable: false,
      test: (k) => k.startsWith('tpg_host'),
    },
  ],
});
