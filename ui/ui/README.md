# @tpg-kit/ui

The primitive components ([architecture.md § UI packages](../../docs/architecture.md#ui-packages)):
Button, Card, Modal, Tabs, Switch, Input, Badge, VirtualList, CollapsibleSidebar,
MobileSearchOverlay, SmartInput, ImagePreview, ViewModeToggle, ExportButtons, ScoreAsIcon, and the
flag components (FlagText, FlagName, CountryFlag). Props in, events out: no stores, no services,
no site config. The equivalence tests below hold how they look and behave to recorded goldens.

`ui/ui` sits above `ui/solid` in the ui order (solid → ui → map → widgets → shell). It imports
`solid-js`, `@tpg-kit/solid` (for `useIsMobile`) and `@tpg-kit/base` (for SmartInput's keys,
`listKey`), nothing else.

Entry points: `.` (`src/index.ts`), and `./gallery` (`src/gallery.tsx`): the primitives' gallery entries
which [`tools/gallery`](../../tools/gallery/README.md) renders and `.` never loads. Every component
has one, with at most three states (`src/gallery.test.ts` checks; the three flag components share one), each
mirroring a golden case's props. `.` also holds
the gallery's entry contract, as types only: `GalleryEntry`, `GalleryState`, `GalleryFrame` and
`GalleryWidth` (`src/gallery-entry.ts`), so every ui package can name it without a cycle.

```tsx
import { Button, Card, Modal, setUiPlatform } from '@tpg-kit/ui';

setUiPlatform({ storage: localStorage, twemojiBaseUrl: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg' });

<Card title="Targets" collapsible storageKey="targets">
  <Button variant="secondary" size="sm" onClick={open}>Add</Button>
</Card>
```

## What a site supplies

1. **The tokens.** Load `@tpg-kit/tokens/tokens.css` and put the tokens' Tailwind preset in the
   site's Tailwind config ([packages/tokens](../../packages/tokens/README.md)). The components' class
   names (`bg-bg-tertiary`, `text-accent-blue/20` …) are the preset's, which it maps onto the
   theme's variables. The fonts are the site's to load.
2. **Tailwind's `content` glob for these sources**, `ui/ui/src/**/*.tsx` (in an app outside the
   workspace, the installed package's `src`). Every class is a whole literal, so no safelist is
   needed. Classes a caller passes in (`MobileSearchOverlay`'s `ringClass`, any `class` prop) live
   in the caller's files, which the site scans anyway.
3. **Two utilities**, which Modal (`pb-safe`), CollapsibleSidebar
   (`pb-safe`) and MobileSearchOverlay (`pt-safe`) use. They belong to the site's base CSS:

   ```css
   @layer utilities {
     .pb-safe { padding-bottom: env(safe-area-inset-bottom, 0px); }
     .pt-safe { padding-top: env(safe-area-inset-top, 0px); }
   }
   ```

4. **The platform**, once, before the first render: `setUiPlatform({ storage, twemojiBaseUrl })`
   (below). Cellery's shell passes `localStorage` and jsDelivr's Twemoji folder,
   `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg`. Twemoji's graphics are licensed
   CC-BY 4.0, so a site that shows them credits them; a site that would rather not load them leaves
   `twemojiBaseUrl` out.
5. **Room for the layers.** Modal, SmartInput's dropdown and MobileSearchOverlay render through a
   Solid `Portal` into `document.body` (as its direct children: Solid 2's Portal adds no wrapper).
   The stacking: the phone bottom sheet is `z-40`, Modal `z-50`, SmartInput's dropdown and
   MobileSearchOverlay `z-[9999]`.

## The platform: `setUiPlatform`

One capability slot ([D31](../../docs/decisions.md), [D44](../../docs/decisions.md)) in
`src/platform.ts`. The components never read `localStorage` or a site URL themselves.

```ts
interface UiPlatform {
  storage?: UiStorage;         // { getItem(key): string | null; setItem(key, value): void }
  twemojiBaseUrl?: string;     // a folder of <codepoints>.svg; a trailing slash makes no difference
}
setUiPlatform(platform: UiPlatform | null): void;  // null removes it
```

- **`storage`**: where Card and CollapsibleSidebar remember whether they're collapsed, under the
  keys `tpg_collapse_<storageKey>` and `tpg_sidebar_<storageKey>`, the strings `'true'` and
  `'false'`. A site that passes `localStorage` keeps everyone's remembered states, and the Storage
  tab's "Panels & layout" rule (`@tpg-kit/browser/storage`) still finds them. A storage
  that throws (a browser that refuses site data, a full one) never breaks a component: the read
  answers null, the write is dropped, and Card and CollapsibleSidebar carry on from their default.
- **`onStorageError`**: called each time the storage throws, with `{ op, key, error }`, so the site
  can tell the person that nothing is being remembered (the shell shows a notice). Without it the
  failure goes to `console.error`.
- **`twemojiBaseUrl`**: where the flag components load images on Windows, which draws no flag
  emoji. A flag becomes `<img src="<base>/<codepoints>.svg">` (`🇳🇴` → `<base>/1f1f3-1f1f4.svg`).

**Without a platform** (or without one of the two), nothing breaks:

- **Nothing is remembered.** Card and CollapsibleSidebar start from `defaultCollapsed` on every
  mount, whatever the store would have said. They still fold and unfold, and write nothing.
  `setCardCollapsed` does nothing.
- **The flags stay text** on Windows, exactly as they render off Windows: FlagText, FlagName and
  CountryFlag show the emoji (`isWindows` is still true there; it just isn't enough on its own).
  `countryCodeToTwemojiUrl`, which the components only call with a folder installed, has nothing
  to build on without one.

`src/platform.test.tsx` pins both.

## The components

Each one's props. Defaults in brackets.

| Component | Props |
|---|---|
| `Button` | `variant` (`'primary'` · `'secondary'` · `'ghost'` · `'danger'`) [primary], `size` (`'sm'` · `'md'` · `'lg'`) [md], `fullWidth`, `class`, `children`, and every `<button>` attribute (spread on it; no default `type`) |
| `Badge` | `variant` (`'default'` · `'success'` · `'warning'` · `'danger'` · `'info'`) [default], `class`, `children` |
| `Card` | `title`, `icon`, `headerRight`, `collapsible`, `defaultCollapsed` (read once, as the card is made: a later change folds nothing), `storageKey` (remembered through the platform; a new key takes what it holds), `keepMounted` (hide instead of unmount), `collapsedContent` (shown while folded), `level` (`1` · `2`) [2 with an `icon`, else 1], `standalone` (own border and rounding; the default is the sidebar look, full-bleed with `-mx-4`), `class`, `children`. Also `setCardCollapsed(storageKey, collapsed)`: fold or open a remembered card before its page mounts |
| `CollapsibleSidebar` | `children`, `storageKey`, `defaultCollapsed` (read once, as for Card). Desktop: a 23rem rail with a collapse tab. Phone (`useIsMobile`): a bottom sheet with a drag handle and three snap points (8, 45 and 85 vh) |
| `ExportButtons` | `onCopy: () => Promise<boolean>` (a tick for 2 s when it resolves true), `onDownload: () => void`. Both clicks stop propagating |
| `FlagText` | `text`, `class`: a leading flag (or a run of them) as images on Windows (platform) |
| `FlagName` | `text`, `class`, `style`: flags anywhere in the text. Also `splitFlags`, `stripFlagEmojis`, `countryCodeToTwemojiUrl`, `isWindows` |
| `CountryFlag` | `code` (ISO 3166-1 alpha-2), `class` |
| `ImagePreview` | `url`, `alt` [Preview], `class` (on the `<img>`). Renders nothing if the image fails to load; a click opens it in a new tab (`noopener,noreferrer`) |
| `Input` | `label`, `error`, `class`, and every `<input>` attribute |
| `MobileSearchOverlay` | `open`, `onClose`, `placeholder`, `query`, `onInput(value)`, `onPaste?`, `onKeyDown?`, `ringClass?` [the blue ring], `action?` (a header button), `inputRef?` (focus it inside the opening tap: iOS only shows the keyboard for that), `children` (the rows). The parent keeps all the state |
| `Modal` | `isOpen`, `onClose` (Escape, the backdrop, ×), `title?`, `size` (`'sm'` · `'md'` · `'lg'` · `'full'`) [md], `children`. Locks the body's scrolling while open. On a phone, a bottom sheet |
| `ScoreAsIcon` | `class` [w-3.5 h-3.5], `title?` (without one it's `aria-hidden`) |
| `SmartInput` | `placeholder`, `accent` (`'blue'` · `'orange'` · `'green'` · `'purple'`) [blue], `rows(rawText) → SmartInputRow[]`, `hint?(rawText)`, `onRawText?`, `onOpen?`. A row is `{ section, label, flagged?, sub?, run, onRemove? }`. The keyboard model: typing or focus opens it, Escape closes, ↑/↓ move, Enter runs the highlighted row (or the first, only when there's text), running a row clears and closes (`@tpg-kit/base`'s `listKey` with `SMART_INPUT_KEYS`); a paste reaches `rows` with its line breaks. On a phone it opens MobileSearchOverlay |
| `Switch` | `checked`, `onChange(checked)`, `label?`, `description?`, `size` (`'sm'` · `'md'`) [sm], `disabled?` |
| `Tabs` | `tabs` (`{ id, label, icon? }[]`), `activeTab: Accessor<string>`, `onTabChange(id)`, `size` (`'sm'` · `'md'`) [md] |
| `ViewModeToggle` | `modes` (`{ id, label }[]`), `activeMode: Accessor`, `onModeChange(id)`, `color` (`'blue'` · `'green'` · `'purple'` · `'orange'`) [blue], `size` (`'sm'` · `'md'`) [md], `class` |
| `VirtualList` | `count`, `rowHeight`, `children(index)`, `class`, `style`, `overscan` [6], `scrollToIndex?`, `onRange?(start, end)`, `ref?` |

Colours (D38): the components hold no colour literal. Their theme classes go through the tokens'
preset; the Tailwind palette classes they use (`text-white`, `border-white/10`, `bg-black/60` …) are
exempt for now and listed as light-theme work (D38). `src/hard-coded.test.ts` checks that no runtime file
here holds a colour literal equal to a theme value, or a URL.

Icons are inline SVG paths: Heroicons v1 outline paths (the chevrons, ×, the
tick), Lucide/Feather paths (the back arrow, ×, +, copy), and the site's own (the download glyph,
ScoreAsIcon). There are no image files and no icon library.

## Tests

Every test runs in vitest's **jsdom** environment (jsdom 31.0.1) on Solid's **browser** build,
through @solidjs/vite-plugin, with Solid's own `render` and plain DOM events ([D44](../../docs/decisions.md)).
The ui packages' shared vitest preset (`tooling/vitest/solid.ts`) sets up what jsdom lacks before
every test file (`tooling/vitest/jsdom.test-utils.ts`; `src/viewport.test-utils.ts` hands its
controls to the tests): `matchMedia` (driven by a viewport width, so a test can switch a mounted
component between the desktop and phone layouts) and `ResizeObserver`.
Solid is pinned to one copy, its browser dev build (the preset says why: without it the
workspace run loaded a second one), and `src/browser-build.test.ts` runs the ui packages' shared
checks (`tooling/vitest/browser-build.test-utils.ts`), which fail if there is ever a server build or
a second copy in use. Layout and pixels aren't tested here (jsdom has no layout); that's the
gallery's job.

- **`equivalence.test.tsx`: each component against its golden.** `src/cases.test-utils.tsx`
  holds 162 cases over every component: the props (every variant, size and flag), the viewport, the
  stored state, and a script of DOM events. The ui packages' shared harness
  (`tooling/vitest/equiv.test-utils.ts`, which `src/equiv.test-utils.ts` re-exports) plays a case
  and records the whole `<body>` after mounting, after every step and after unmounting (Portals
  included; every element, every attribute sorted, class tokens in order), the body's style, every
  callback call and what localStorage holds. The test plays each case with Cellery's platform
  installed and requires exactly the recorded golden (`src/__fixtures__/components-goldens.json`).
- **`equivalence-windows.test.tsx`: the flags on Windows** (11 cases). With jsDelivr's Twemoji
  folder they match the Windows recordings (`components-goldens-windows.json`); without one they match the
  recordings off Windows.
- **`platform.test.tsx`**: the platform slot, with and without a platform.
- **`behaviour.test.tsx`**: what a recording can't show: listeners and media queries released on
  unmount, the body's scroll lock given back, a live switch between the layouts, focus inside the
  tap (iOS), the keyboard inset, ExportButtons' 2 s tick.
- **`hard-coded.test.ts`**: no theme colour literal and no URL in the runtime files.
- **`FlagText.test.ts`**: `splitFlags` and `stripFlagEmojis`, with synthetic names (D24).

**Changing a case means re-recording** its golden
([tooling/vitest](../../tooling/vitest/README.md#re-recording-the-json-goldens)): a case without a
golden, or a golden without a case, fails `equivalence.test.tsx`.
