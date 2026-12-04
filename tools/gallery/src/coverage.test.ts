// The coverage helper's own checks (tooling/vitest/gallery.test-utils.ts), which each ui package's
// src/gallery.test.ts runs: they see what they look for. A made-up main entry and gallery, and a
// made-up __fixtures__ folder in the OS temp folder.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type CoverageEntry,
  coverageProblems,
  entryProblems,
  exportedComponents,
  galleryImports,
  goldenIds,
  MAX_STATES_PER_COMPONENT,
} from '../../../tooling/vitest/gallery.test-utils';

const component = () => null;
class Thrown extends Error {}
const ENTRY = {
  Button: component,
  Card: function Card() {
    return null;
  },
  Provider: component,
  Later: component,
  Thrown,
  Context: { id: Symbol('context'), Provider: component },
  CONSTANT: 3,
  helper: component,
  useThing: component,
};

// Every name the made-up gallery file imports.
const imported = new Set(Object.keys(ENTRY));

const state = (id: string, extra: Partial<CoverageEntry['states'][number]> = {}) => ({ id, title: id, ...extra });
const entry = (id: string, covers: string[], extra: Partial<CoverageEntry> = {}): CoverageEntry => ({
  id,
  title: covers[0] ?? id,
  covers,
  frame: 'block',
  states: [state('a')],
  ...extra,
});

describe('the components of an entry', () => {
  it('are its capitalised function exports: not a class, a context, a constant, a helper or a hook', () => {
    expect(exportedComponents(ENTRY)).toEqual(['Button', 'Card', 'Later', 'Provider']);
  });
});

describe('the coverage', () => {
  const exempt = { Provider: 'renders nothing' };
  it('passes when every component has an entry, an exemption or a gap', () => {
    expect(coverageProblems({ entry: ENTRY, gallery: [entry('x/button', ['Button', 'Card'])], exempt, gaps: ['Later'], imported })).toEqual([]);
  });

  it('fails on a component on no list', () => {
    expect(coverageProblems({ entry: ENTRY, gallery: [entry('x/button', ['Button'])], exempt, gaps: ['Later'], imported })).toEqual([
      'Card is exported but has no gallery entry (add one, or exempt it with a reason)',
    ]);
  });

  it('fails on a list that names the wrong thing', () => {
    expect(
      coverageProblems({
        entry: ENTRY,
        gallery: [entry('x/button', ['Button', 'Card', 'Missing', 'helper', 'Later', 'Provider'])],
        exempt: { Provider: ' ', Gone: 'no such export', Later: 'both' },
        gaps: ['Later', 'Thrown'],
        imported,
      }),
    ).toEqual([
      "x/button covers Missing, which the main entry doesn't export",
      "x/button covers helper, which isn't a component (a capitalised function)",
      'exempt Provider has an entry: take it off the exempt list',
      'exempt Provider gives no reason',
      "exempt Gone isn't an exported component",
      'exempt Later has an entry: take it off the exempt list',
      'Later is both exempt and a gap',
      'gap Later has an entry now: take it off the gaps',
      "gap Thrown isn't an exported component",
    ]);
  });

  it('fails on a component in two entries, or twice in one: a second entry would lift its cap', () => {
    expect(
      coverageProblems({
        entry: ENTRY,
        gallery: [entry('x/button', ['Button', 'Card']), entry('x/button-more', ['Button']), entry('x/card', ['Card', 'Card'])],
        exempt,
        gaps: ['Later'],
        imported,
      }),
    ).toEqual([
      "x/button-more covers Button, which x/button covers already: a component is in one entry's covers",
      "x/card covers Card, which x/button covers already: a component is in one entry's covers",
      "x/card covers Card, which x/button covers already: a component is in one entry's covers",
    ]);
    expect(coverageProblems({ entry: ENTRY, gallery: [entry('x/button', ['Button', 'Button', 'Card'])], exempt, gaps: ['Later'], imported })).toEqual([
      'x/button covers Button twice',
    ]);
  });

  it("fails on a covered name the gallery file doesn't import: covers is checked, not taken on trust", () => {
    expect(
      coverageProblems({ entry: ENTRY, gallery: [entry('x/button', ['Button', 'Card', 'Later'])], exempt, imported: new Set(['Button', 'Provider']) }),
    ).toEqual([
      "x/button covers Card, which the package's gallery file doesn't import",
      "x/button covers Later, which the package's gallery file doesn't import",
    ]);
  });

  describe('of components the main entry does not export (unexported)', () => {
    const Nav = () => null;
    const UserChip = () => null;
    const unexported = { Nav, UserChip };
    const base = { entry: ENTRY, exempt, imported: new Set([...imported, 'Nav', 'UserChip']) };
    it('counts them as components: an entry covers them, or they are exempt or a gap', () => {
      expect(
        coverageProblems({ ...base, gallery: [entry('x/button', ['Button', 'Card']), entry('x/nav', ['Nav'])], unexported, gaps: ['Later', 'UserChip'] }),
      ).toEqual([]);
      expect(coverageProblems({ ...base, gallery: [entry('x/button', ['Button', 'Card'])], unexported, gaps: ['Later'] })).toEqual([
        'Nav is on the unexported list but has no gallery entry (add one, or exempt it with a reason)',
        'UserChip is on the unexported list but has no gallery entry (add one, or exempt it with a reason)',
      ]);
      expect(
        coverageProblems({
          ...base,
          gallery: [entry('x/button', ['Button', 'Card']), entry('x/nav', ['Nav'])],
          unexported,
          gaps: ['Later', 'Nav', 'UserChip'],
        }),
      ).toEqual(['gap Nav has an entry now: take it off the gaps']);
    });

    it('fails on one the main entry exports, or one that is no component', () => {
      expect(
        coverageProblems({
          ...base,
          gallery: [entry('x/button', ['Button', 'Card'])],
          unexported: { Button: component, Nav, lower: component, Klass: Thrown, Data: { a: 1 } },
          gaps: ['Later', 'Nav'],
        }),
      ).toEqual([
        'unexported Button is exported by the main entry: take it off the unexported list',
        "unexported lower isn't a component (a capitalised function)",
        "unexported Klass isn't a component (a capitalised function)",
        "unexported Data isn't a component (a capitalised function)",
      ]);
    });
  });
});

describe('the gallery file', () => {
  it('imports, as values, the names it brings in, by their exported names', () => {
    const code = [
      "import { For } from 'solid-js';",
      "import { Map as MapComponent } from './Map';",
      "import {\n  Badge,\n  type BadgeProps,\n  Card as C,\n} from './index';",
      "import type { GalleryEntry } from './gallery-entry';",
      "import type Thing from './thing';",
      "import Default, { Named } from './default';",
      "import * as everything from './all';",
      "import './side-effect.css';",
      "export { Reexported } from './re';",
      "const lazy = () => import('./Lazy');",
      "// import { Commented } from './commented';",
      "/* import { Blocked } from './blocked'; */",
      // a "/*" in a line comment starts no block comment, and a "//" in a string ends no line
      '// the props mirror the golden cases (src/*.cases.test-utils.tsx)',
      "import { After } from './after//slashes';",
      '/** a doc comment */',
      // import text inside a string is no import (the re-audit's K4-K6): a double-quoted string, a
      // template literal, an entry's notes; and an escaped quote doesn't end a string
      `const SAMPLE = "import { InDouble } from './double'";`,
      "const TEMPLATE = `import { InTemplate } from './template'`;",
      `  notes: 'next to a badge (in code: import { InNotes } from "@tpg-kit/ui").',`,
      "const quoted = 'it\\'s import { InEscaped } from \"x\"';",
      "import { AfterStrings } from './after-strings';",
    ].join('\n');
    expect([...galleryImports(code)].sort()).toEqual(['After', 'AfterStrings', 'Badge', 'Card', 'Default', 'For', 'Map', 'Named']);
  });
});

describe('the entries', () => {
  const goldens = new Set(['Button primary', 'Card plain']);
  it('pass when well formed', () => {
    const ok = entry('x/button', ['Button'], {
      frame: 'fill',
      height: 300,
      states: [state('one', { golden: 'Button primary', widths: ['phone'] }), state('two-words')],
    });
    expect(entryProblems('x', [ok, entry('x/card', ['Card'])], goldens)).toEqual([]);
  });

  it('fail on bad ids, titles, frames, heights, states, widths and goldens', () => {
    const many = Array.from({ length: MAX_STATES_PER_COMPONENT + 1 }, (_, i) => state(`s${i}`));
    expect(
      entryProblems(
        'x',
        [
          entry('y/button', ['Button']),
          entry('x/Card', ['Card'], { title: ' ' }),
          entry('x/card/more', ['Card'], { frame: 'page', height: 0 }),
          entry('x/dup', ['Button']),
          entry('x/dup', ['Button'], { states: [] }),
          entry('x/many', ['Button'], { states: many }),
          entry('x/bad-states', ['Button', 'Card'], {
            states: [state('Bad'), state('twice'), state('twice', { title: '', golden: 'nope', widths: ['tablet'] }), state('none', { widths: [] })],
          }),
        ],
        goldens,
      ),
    ).toEqual([
      'entry id "y/button" isn\'t x/<lower-case-dashed>',
      'entry id "x/Card" isn\'t x/<lower-case-dashed>',
      'x/Card has no title',
      'entry id "x/card/more" isn\'t x/<lower-case-dashed>',
      'x/card/more\'s frame "page" isn\'t one of inline, block, fill, overlay',
      "x/card/more's height isn't a positive number",
      'entry id x/dup is used twice',
      'x/dup has no states',
      `x/many has ${MAX_STATES_PER_COMPONENT + 1} states; at most ${MAX_STATES_PER_COMPONENT} (${MAX_STATES_PER_COMPONENT} per component it covers)`,
      'x/bad-states: state id "Bad" isn\'t lower-case-dashed',
      'x/bad-states: state id twice is used twice',
      'x/bad-states/twice has no title',
      'x/bad-states/twice: golden "nope" isn\'t a case in __fixtures__',
      'x/bad-states/twice: width "tablet" isn\'t desktop or phone',
      'x/bad-states/none is shown at no width',
    ]);
  });

  it('an entry that covers two components may have twice the states', () => {
    const six = Array.from({ length: 2 * MAX_STATES_PER_COMPONENT }, (_, i) => state(`s${i}`));
    expect(entryProblems('x', [entry('x/two', ['Button', 'Card'], { states: six })], goldens)).toEqual([]);
  });

  it('the cap counts a covered name once, and an entry covers one component at least', () => {
    const four = Array.from({ length: MAX_STATES_PER_COMPONENT + 1 }, (_, i) => state(`s${i}`));
    expect(entryProblems('x', [entry('x/twice', ['Button', 'Button'], { states: four }), entry('x/none', [])], goldens)).toEqual([
      `x/twice has ${MAX_STATES_PER_COMPONENT + 1} states; at most ${MAX_STATES_PER_COMPONENT} (${MAX_STATES_PER_COMPONENT} per component it covers)`,
      'x/none covers no component: name the ones it shows',
    ]);
  });
});

describe('the golden ids', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-goldens-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('are the cases of an equivalence golden and the keys of a stores golden, in every *goldens*.json', () => {
    mkdirSync(join(dir, 'nested'));
    writeFileSync(join(dir, 'frame-goldens.json'), JSON.stringify({ source: 's', frames: [], cases: { 'Card plain': {}, 'Card open': {} } }));
    writeFileSync(join(dir, 'components-goldens-windows.json'), JSON.stringify({ cases: { 'FlagText a flag': {} } }));
    writeFileSync(join(dir, 'stores-goldens.json'), JSON.stringify({ 'load none': {}, 'load fresh': {} }));
    writeFileSync(join(dir, 'other.json'), JSON.stringify({ 'not a golden': {} }));
    expect([...goldenIds(dir)].sort()).toEqual(['Card open', 'Card plain', 'FlagText a flag', 'load fresh', 'load none']);
  });
});
