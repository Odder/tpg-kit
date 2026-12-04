// The flags the shell itself declares (D47). A tool declares its own in its manifest (`flags`).
//
// analysisLinks is the shell's because its choke point is: the shell's toolPath (over
// @tpg-kit/links' pure toolPath) reads it, and the boards, the games and the host all build their
// generated links through it.

import type { FlagDefinition } from '../types';

export const SHELL_FLAGS: readonly FlagDefinition[] = [
  {
    id: 'analysisLinks',
    default: false,
    note:
      'Analysis links — where a generated "open this in the tool" link points: ' +
      "the leaderboard's Analyse/Open-round/coverage buttons, the Games pages' " +
      "round links, and the host announcement's {maplink}.\n\n" +
      'Off since 2026-09-28. /analysis/proximity IS the default tool in the nav, ' +
      "but a link posted to Discord lands on whatever it points at, and we don't " +
      'want to move everyone onto the new page mid-season. Off, every generated ' +
      'link opens the matching classic page (Closest/Midpoint, single or multi) ' +
      'exactly as it did before. On, they all open Analysis, which reads the same ' +
      'link format plus the scoring mode (sc=).\n\n' +
      'What it deliberately does NOT cover: links a person follows on purpose — ' +
      'the "Open this there →" note on the classic pages, and Analysis\'s own ' +
      'share links (?s=), which only exist because someone shared a setup.',
  },
];
