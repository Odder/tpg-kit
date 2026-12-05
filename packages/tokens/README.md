# @tpg-kit/tokens

The design tokens: the site's colours and fonts, in three forms that always agree.

- **`tokens.css`**: the values as CSS variables, set per theme.
- **A Tailwind preset** (Tailwind 4 loads it with `@config`): the site's class names (`bg-bg-primary`, `text-accent-blue/20`,
  `border-text-muted`) read those variables.
- **TS constants**: the same values, for places that can't read a CSS variable cheaply (MapLibre
  paint, canvas, SVG built in code).

It is a layer of its own that imports nothing, not even a type
([architecture.md](../../docs/architecture.md#layers-and-dependency-rules)), so any framework can
use it ([D5](../../docs/decisions.md)). It ships the dark theme only, built so a second theme can
slot in ([D38](../../docs/decisions.md)).

Entry points: `.` (`src/index.ts`, the constants), `./tailwind` (`src/tailwind.ts`, the preset),
`./tokens.css`.

## The tokens

| Variable | Old Tailwind key | Dark |
|---|---|---|
| `--tpg-surface-page` | `bg.primary` | `#0f0f1a` |
| `--tpg-surface-panel` | `bg.secondary` | `#1a1a2e` |
| `--tpg-surface-raised` | `bg.tertiary` | `#252545` |
| `--tpg-text-primary` | `text.primary` | `#f1f5f9` |
| `--tpg-text-secondary` | `text.secondary` | `#94a3b8` |
| `--tpg-text-muted` | `text.muted` | `#64748b` |
| `--tpg-accent-blue` | `accent.blue` | `#3b82f6` |
| `--tpg-accent-green` | `accent.green` | `#22c55e` |
| `--tpg-accent-red` | `accent.red` | `#ef4444` |
| `--tpg-accent-orange` | `accent.orange` | `#f97316` |
| `--tpg-accent-purple` | `accent.purple` | `#a855f7` |
| `--tpg-accent-yellow` | `accent.yellow` | `#eab308` |
| `--tpg-accent-cyan` | `accent.cyan` | `#06b6d4` |

**Roles** say what a colour means on a TPG site. Each one names an accent and has no value of its
own, so it follows that accent in every theme: `--tpg-list-a` (blue), `--tpg-list-b` (purple),
`--tpg-target` (red), `--tpg-success` (green), `--tpg-warning` (orange).

**Fonts**, the same in every theme: `--tpg-font-sans` (`Inter, system-ui, sans-serif`) and
`--tpg-font-mono` (`JetBrains Mono, Consolas, monospace`). The package only names them. The site
loads them: today that's one Google Fonts stylesheet in `index.html`, with Inter 400–700, JetBrains
Mono 400 and 500, and Big Shoulders Display 600–800 (the board's, World Cup's and tournament's
display face, which their own CSS names).

The preset also carries the animations (`animate-slide-in`, `fade-in`, `glow-pulse`,
`slide-up`, `slide-down`) and their keyframes. The glow is accent purple at 30% and 50%.

## Using them on a site

**1. Load `tokens.css` once** (the shell does this). Where it goes among the site's stylesheets
doesn't matter: the variables apply wherever they're read.

```ts
import '@tpg-kit/tokens/tokens.css';
```

**2. Add the preset to the site's Tailwind config, and name the config in the site's stylesheet.**
Tailwind 4 takes the rest from the stylesheet: the files it reads for class names (`@source`), and
the classes built at run time, which no file holds (`@source inline`).

```ts
// tailwind.config.ts
import tokens from '@tpg-kit/tokens/tailwind';

export default {
  presets: [tokens],
};
```

```css
/* src/main.css */
@import '@tpg-kit/tokens/tokens.css';
@import 'tailwindcss' source(none);
@import '@tpg-kit/tokens/tailwind3.css';

@config '../tailwind.config.ts';
@source '../index.html';
@source '../src/**/*.{ts,tsx}'; /* and the ui/ and tools/ sources … */
@source inline('bg-accent-purple bg-accent-purple/20'); /* such as the nav's section colours */
```

**`tailwind3.css` keeps Tailwind 3's look.** The components were written with Tailwind 3's class
names and defaults. Tailwind 4 gave some of those names new values (`shadow-sm`, `rounded-sm`,
`blur-sm`, a bare `ring`), dropped a few (`flex-shrink-0`), changed the palette to OKLCH, and
resets more of the browser's own styles (a border's colour, a placeholder's, a button's cursor, a
text field's background). The file puts each of those back, and says why beside it, so a site on the
toolkit looks the same under Tailwind 4. A site that imports none of the toolkit's components
doesn't need it.

The preset extends Tailwind's default theme (it doesn't set `presets` itself), so the default
palette classes still work.

**3. Read the constants where CSS can't reach:**

```ts
import { cssVar, ROLES, THEMES } from '@tpg-kit/tokens';

const paint = { 'circle-color': THEMES.dark[ROLES.target] }; // '#ef4444'
cssVar('surface-panel'); // '--tpg-surface-panel'
```

**4. Plain CSS** (no Tailwind) wraps a colour variable in `rgb()`:

```css
.panel { background: rgb(var(--tpg-surface-panel) / 0.8); color: rgb(var(--tpg-text-primary)); }
```

## Opacity modifiers need the channel form

A colour variable holds its channels (`--tpg-accent-blue: 59 130 246`), not a whole colour. The
preset writes each colour as `rgb(var(--tpg-accent-blue) / <alpha-value>)`, and Tailwind fills in
the alpha:

```css
/* a hex config (accent.blue: '#3b82f6') */
.bg-accent-blue\/20 { background-color: rgb(59 130 246 / 0.2) }
/* the preset */
.bg-accent-blue\/20 { background-color: rgb(var(--tpg-accent-blue) / 0.2) }
```

With a variable that held a hex (`accent.blue: 'var(--tpg-accent-blue)'`), Tailwind can't apply an
opacity, and it silently generates nothing for `bg-accent-blue/20`. `src/tailwind.test.ts` shows
this.

## Themes and the `:where()` selector

The default theme is set on `:where(:root), [data-theme="dark"]`. `:where()` has no specificity, so
a `[data-theme="…"]` block wins over the default whatever order the stylesheets load in. The dark
theme can also be asked for by name on a subtree (`<div data-theme="dark">`). The roles are set on
`:where(:root), [data-theme]`, every theme root, so a themed subtree resolves them against its own
accents.

**A second theme adds itself** without touching the first:

1. Add its name to `ThemeName` and an entry to `THEMES` in `src/themes.ts`. `satisfies` makes it
   set every colour token, and `src/themes.test.ts` checks it at run time too.
2. Regenerate `tokens.css` (below). The theme gets its own `[data-theme="<name>"]` block after the
   dark one, and the dark block's bytes don't change.
3. The site picks a theme with `document.documentElement.dataset.theme = '<name>'`. Code that uses
   the constants (MapLibre paint) reads `THEMES[<current theme>]` and repaints when it changes.

## `tokens.css` is generated

`src/themes.ts` is the one source of truth. `tokens.css` is rendered from it by
`renderTokensCss()` (`src/render-css.ts`) and committed, so anything that isn't JavaScript can use
the file directly. `src/tokens-css.test.ts` compares the committed file with what `themes.ts`
renders (`toMatchFileSnapshot`), so a stale `tokens.css` fails the tests. After changing
`themes.ts`, rewrite it with vitest's `-u` on that one test:

```
pnpm --filter @tpg-kit/tokens exec vitest run -u src/tokens-css.test.ts
```

CI never runs with `-u`.

## What isn't here

Per D38's addendum, these aren't tokens: Tailwind's own palette classes (`border-white/10`,
`bg-black/50` and the default colours), colours written as literals that aren't theme values, the
pages' own looks (the board's, the tournament's, the World Cup's and the maths CSS), and data
palettes (`lib/colors.ts`, whose output is saved into teams and players, and core's palettes baked
into published snapshots). The base styles and the MapLibre overrides belong to the shell and
`ui/map`, and the nav's run-time classes to the site's stylesheet (the shell
lists them: `navSafelist`).

## Tests

- `src/themes.test.ts`: every theme sets every colour token, and nothing else, as `#rrggbb`; the
  dark theme matches the reference Tailwind theme (copied into the test) key for key; the roles
  match the reference colour scheme; the fonts the reference stacks.
- `src/tokens-css.test.ts`: the committed `tokens.css` is what `themes.ts` renders; every theme's
  block sets every token to its channels on the theme selector; the fonts, the roles, no other
  colour, and no at-rule.
- `src/tailwind.test.ts`: the preset under the real Tailwind 4. Every key of the reference
  config (copied into the test) maps onto a
  variable that `tokens.css` declares, and the preset holds no colour literal (the glow reads
  `--tpg-accent-purple`). With the dark theme's values written in, the preset compiles a fixed
  list of classes (every colour utility over every reference key, with modifiers and a variant, the
  animations, the fonts and the nav's classes: 1,000+ rules) to the very stylesheet the reference
  config gives. Every class the nav builds is generated.
