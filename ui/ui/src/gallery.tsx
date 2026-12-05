// @tpg-kit/ui/gallery: the primitives' gallery entries (D4), which tools/gallery renders.
// A separate entry: `.` never imports this file (tools/gallery's no-ship test), so a site's bundle
// carries it only when it lists the gallery. Each state's props mirror its golden case
// (src/cases.test-utils.tsx); the states are written here, never imported from test code.
//
// At most three states a component, picked for looking the most different. The
// solo page installs a fresh in-memory UI storage before a state's setup, so a setup that seeds a
// remembered state writes into that one (through `uiStorage`, the components' own slot). Every name
// and label is synthetic (D24): the mock's cast (player-a …), "Place 1", made-up places.
import type { JSX } from '@solidjs/web';
import { createSignal, For } from 'solid-js';
import { Badge } from './Badge';
import { Button } from './Button';
import { Card } from './Card';
import { CollapsibleSidebar } from './CollapsibleSidebar';
import { ExportButtons } from './ExportButtons';
import { CountryFlag, FlagName, FlagText } from './FlagText';
import type { GalleryEntry } from './gallery-entry';
import { ImagePreview } from './ImagePreview';
import { Input } from './Input';
import { MobileSearchOverlay } from './MobileSearchOverlay';
import { Modal } from './Modal';
import { uiStorage } from './platform';
import { ScoreAsIcon } from './ScoreAsIcon';
import { SmartInput, type SmartInputRow } from './SmartInput';
import { Switch } from './Switch';
import { Tabs } from './Tabs';
import { ViewModeToggle } from './ViewModeToggle';
import { VirtualList } from './VirtualList';

// ─── DOM events, the way a person causes them (as the golden cases' scripts do) ───

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The first element `selector` finds in `root` (the document by default: portals render into <body>). */
function find<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`the state has no ${selector}`);
  return el;
}

/** Waits until `ready()` holds, checking every 50 ms, for up to `ms`. */
async function until(ready: () => boolean, what: string, ms = 5000): Promise<void> {
  for (let t = 0; !ready(); t += 50) {
    if (t >= ms) throw new Error(`${what} didn't happen within ${ms / 1000} s`);
    await wait(50);
  }
}

const typeInto = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new InputEvent('input', { bubbles: true }));
};
const pressKey = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

// ─── Shared bits of the states ───

const VARIANTS = ['primary', 'secondary', 'ghost', 'danger'] as const;
const SIZES = ['sm', 'md', 'lg'] as const;

/** A small outline icon, where a case passes one (`<i class="w-4 h-4" />` there). */
const Glyph = (props: { class?: string }) => (
  <svg class={props.class ?? 'w-4 h-4'} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="8" stroke-width="2" />
    <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
  </svg>
);

/** A caption of the gallery's own beside a variant: muted, never the component's text. */
const Caption = (props: { children: JSX.Element }) => <span class="text-[11px] font-mono text-text-muted">{props.children}</span>;

/** A sidebar's worth of panels, as CollapsibleSidebar holds them on a tool's page. */
const SidebarPanels = () => (
  <div class="px-4">
    <Card title="Targets" collapsible headerRight={<span class="text-xs text-text-muted">3</span>}>
      <ul class="space-y-1.5 text-sm text-text-secondary">
        <li>Place 1</li>
        <li>Place 2</li>
        <li>Place 3</li>
      </ul>
    </Card>
    <Card title="Players" collapsible icon={<Glyph class="w-4 h-4 text-accent-blue" />}>
      <ul class="space-y-1.5 text-sm text-text-secondary">
        <li>player-a</li>
        <li>player-b</li>
      </ul>
    </Card>
  </div>
);

/** The page beside a sidebar, or behind an overlay. */
const Workspace = (props: { children?: JSX.Element }) => (
  <div class="flex-1 min-w-0 p-6 bg-bg-primary">
    <h1 class="text-lg font-semibold text-text-primary">Proximity</h1>
    <p class="mt-1 text-sm text-text-secondary">The page’s workspace: a map goes here.</p>
    {props.children}
  </div>
);

/** SmartInput's rows, as in the cases: recents (one removable, one flagged) and a search match. */
const smartRows = (raw: string): SmartInputRow[] => [
  { section: 'Recent', label: 'player-a', sub: 'tracker', run: () => {}, onRemove: () => {} },
  { section: 'Recent', label: '🇳🇴 Place 1', flagged: true, run: () => {} },
  { section: 'Search', label: `match ${raw}`, run: () => {} },
];

/** The modal states: open from the start, reopened by the button behind it once closed. */
function ModalState(props: { size?: 'sm' | 'md' | 'lg' | 'full'; title?: string }) {
  const [open, setOpen] = createSignal(true);
  return (
    <>
      <Workspace>
        <div class="mt-4">
          <Button variant="secondary" size="sm" type="button" onClick={() => setOpen(true)}>
            Open the modal again
          </Button>
        </div>
      </Workspace>
      <Modal isOpen={open()} onClose={() => setOpen(false)} title={props.title} size={props.size}>
        <div class="px-4 md:px-6 py-4 space-y-3">
          <p class="text-sm text-text-secondary">Share this setup: anyone with the link sees the same targets and players.</p>
          <Input label="Link" value="tpg-kit gallery · setup 1" readonly />
          <div class="flex justify-end gap-2">
            <Button variant="secondary" size="sm" type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" type="button">
              Copy link
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

/** MobileSearchOverlay's states: the parent keeps the query; rows are the parent's too. */
function OverlayState(props: { query: string; ringClass?: string; action?: JSX.Element }) {
  const [q, setQ] = createSignal(() => props.query);
  const rows = () => ['player-a', 'player-b', 'player-c'].filter((name) => name.includes(q().trim()));
  return (
    <MobileSearchOverlay open onClose={() => {}} placeholder="Search players" query={q()} onInput={setQ} ringClass={props.ringClass} action={props.action}>
      <For each={rows()} fallback={<p class="px-4 py-3 text-sm text-text-muted">No player matches “{q().trim()}”.</p>}>
        {(name) => (
          <button type="button" class="w-full px-4 py-3 text-left text-base text-text-primary border-b border-white/5 active:bg-white/5">
            {name}
            <span class="block text-xs text-text-muted">tracker</span>
          </button>
        )}
      </For>
    </MobileSearchOverlay>
  );
}

/** A synthetic photo for ImagePreview, drawn on a canvas (so the file holds no URL). */
function syntheticPhoto(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 270;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('no 2D canvas for the synthetic photo');
  const sky = g.createLinearGradient(0, 0, 0, 270);
  sky.addColorStop(0, '#1d3557');
  sky.addColorStop(1, '#a8c5da');
  g.fillStyle = sky;
  g.fillRect(0, 0, 480, 270);
  g.fillStyle = '#2b4c3f';
  g.beginPath();
  g.moveTo(0, 270);
  g.lineTo(0, 190);
  g.lineTo(120, 120);
  g.lineTo(220, 180);
  g.lineTo(330, 100);
  g.lineTo(480, 170);
  g.lineTo(480, 270);
  g.fill();
  g.fillStyle = '#f4e3b2';
  g.beginPath();
  g.arc(390, 60, 22, 0, Math.PI * 2);
  g.fill();
  return canvas.toDataURL('image/png');
}
let photo = '';

/** A data: URI that isn't an image: the browser fails it without a console error. */
const NOT_AN_IMAGE = 'data:image/png;base64,bm90IGFuIGltYWdl';

export const gallery: GalleryEntry[] = [
  {
    id: 'ui/button',
    title: 'Button',
    covers: ['Button'],
    notes: 'The one button: four variants in three sizes. The large ones are disabled here, as in the golden cases.',
    frame: 'block',
    states: [
      {
        id: 'variants',
        title: 'every variant × size (lg disabled)',
        golden: 'Button primary md',
        render: () => (
          <div class="flex flex-col gap-3">
            <For each={VARIANTS}>
              {(variant) => (
                <div class="flex flex-wrap items-center gap-2">
                  <For each={SIZES}>
                    {(size) => (
                      <Button variant={variant} size={size} disabled={size === 'lg'} type="button" title="Save it">
                        Save
                      </Button>
                    )}
                  </For>
                </div>
              )}
            </For>
          </div>
        ),
      },
      {
        id: 'full-width',
        title: 'full width',
        golden: 'Button primary md full',
        render: () => (
          <div class="max-w-sm">
            <Button fullWidth type="button" title="Save it">
              Save
            </Button>
          </div>
        ),
      },
    ],
  },
  {
    id: 'ui/badge',
    title: 'Badge',
    covers: ['Badge'],
    notes: 'A small label in five variants (no variant is the default one).',
    frame: 'inline',
    states: [
      {
        id: 'variants',
        title: 'every variant',
        golden: 'Badge success',
        render: () => (
          <div class="flex flex-wrap items-center gap-2">
            <For each={['default', 'success', 'warning', 'danger', 'info'] as const}>{(variant) => <Badge variant={variant}>{variant}</Badge>}</For>
            <Badge class="ml-1">beta</Badge>
          </div>
        ),
      },
    ],
  },
  {
    id: 'ui/input',
    title: 'Input',
    covers: ['Input'],
    notes: 'A text input with an optional label above and an error below; anything else goes to the <input>.',
    frame: 'block',
    states: [
      {
        id: 'plain-and-error',
        title: 'plain and error, labelled and bare',
        golden: 'Input error labelled',
        render: () => (
          <div class="grid max-w-xl gap-4 sm:grid-cols-2">
            <Input label="Name" placeholder="player-a" />
            <Input placeholder="player-a" />
            <Input label="Name" error="Required" placeholder="player-a" />
            <Input error="Required" value="player-b" class="font-mono" />
          </div>
        ),
      },
    ],
  },
  {
    id: 'ui/score-as-icon',
    title: 'ScoreAsIcon',
    covers: ['ScoreAsIcon'],
    notes: 'The “score as” mark: a submission scored from somewhere other than where it sits. Bare it is hidden from screen readers; with a title it is named.',
    frame: 'inline',
    states: [
      {
        id: 'bare-and-titled',
        title: 'bare and titled',
        golden: 'ScoreAsIcon titled',
        render: () => (
          <div class="flex flex-col gap-2 text-sm text-text-secondary">
            <span class="flex items-center gap-1.5">
              <ScoreAsIcon /> Place 1 <Caption>bare</Caption>
            </span>
            <span class="flex items-center gap-1.5">
              <ScoreAsIcon title="Scored as the spot" class="w-4 h-4 text-accent-orange" /> Place 2 <Caption>titled, its own class</Caption>
            </span>
          </div>
        ),
      },
    ],
  },
  {
    id: 'ui/tabs',
    title: 'Tabs',
    covers: ['Tabs'],
    notes: 'A row of tabs, in two sizes (md is the default); a tab can carry an icon.',
    frame: 'block',
    states: [
      {
        id: 'sizes',
        title: 'sm, md and the default',
        golden: 'Tabs md',
        render: () => (
          <div class="flex flex-col gap-4">
            <For each={['sm', 'md', undefined] as const}>
              {(size) => {
                const [active, setActive] = createSignal('a');
                return (
                  <div class="flex flex-col gap-1">
                    <Caption>{size ?? 'default'}</Caption>
                    <Tabs
                      tabs={[
                        { id: 'a', label: 'One' },
                        { id: 'b', label: 'Two', icon: <Glyph class="w-3 h-3" /> },
                        { id: 'c', label: 'Three' },
                      ]}
                      activeTab={active()}
                      size={size}
                      onTabChange={setActive}
                    />
                  </div>
                );
              }}
            </For>
          </div>
        ),
      },
    ],
  },
  {
    id: 'ui/view-mode-toggle',
    title: 'ViewModeToggle',
    covers: ['ViewModeToggle'],
    notes: 'A compact toggle between view modes, in four accent colours (blue is the default) and two sizes.',
    frame: 'inline',
    states: [
      {
        id: 'colours-and-sizes',
        title: 'every colour × size',
        golden: 'ViewModeToggle blue sm',
        render: () => (
          <div class="flex flex-col gap-3">
            <For each={['sm', 'md'] as const}>
              {(size) => (
                <div class="flex flex-wrap items-center gap-3">
                  <For each={['blue', 'green', 'purple', 'orange'] as const}>
                    {(color) => {
                      const [mode, setMode] = createSignal(size === 'sm' ? 'list' : 'map');
                      return (
                        <ViewModeToggle
                          modes={[
                            { id: 'list', label: 'List' },
                            { id: 'map', label: 'Map' },
                          ]}
                          activeMode={mode()}
                          color={color}
                          size={size}
                          onModeChange={setMode}
                        />
                      );
                    }}
                  </For>
                </div>
              )}
            </For>
          </div>
        ),
      },
    ],
  },
  {
    id: 'ui/switch',
    title: 'Switch',
    covers: ['Switch'],
    notes: 'An on/off switch with an optional label and description, in two sizes (sm is the default).',
    frame: 'block',
    states: [
      {
        id: 'sizes-and-states',
        title: 'every size, on and off, disabled, bare',
        golden: 'Switch md',
        render: () => (
          <div class="grid max-w-xl gap-4 sm:grid-cols-2">
            <For each={['sm', 'md'] as const}>
              {(size) => (
                <For each={[false, true]}>
                  {(start) => {
                    const [on, setOn] = createSignal(start);
                    return <Switch checked={on()} onChange={setOn} size={size} label="Show rounds" description="Every round on the map" />;
                  }}
                </For>
              )}
            </For>
            <Switch checked onChange={() => {}} disabled label="Show rounds" description="Disabled" />
            {(() => {
              const [on, setOn] = createSignal(false);
              return <Switch checked={on()} onChange={setOn} size="md" />;
            })()}
          </div>
        ),
      },
    ],
  },
  {
    id: 'ui/card',
    title: 'Card',
    covers: ['Card'],
    notes:
      'A panel with a header that folds it. The default look is a sidebar’s, full-bleed in a px-4 column; standalone is a rounded panel of its own. A storageKey remembers whether it is folded.',
    frame: 'block',
    states: [
      {
        id: 'sidebar',
        title: 'plain, with a level 2 card inside',
        golden: 'Card plain',
        render: () => (
          <div class="max-w-[23rem] bg-bg-secondary px-4 border border-white/10">
            <Card
              title="Targets"
              collapsible
              storageKey="targets"
              headerRight={<span class="text-xs text-text-muted">3</span>}
              collapsedContent={<p class="px-4 py-2 text-xs text-text-muted">3 targets</p>}
            >
              <p class="text-sm text-text-secondary">Place 1, Place 2 and Place 3.</p>
              <div class="mt-3">
                <Card title="Rounds" level={2} icon={<Glyph class="w-4 h-4 text-accent-purple" />} collapsible>
                  <p class="text-sm text-text-secondary">Round 1 · Round 2</p>
                </Card>
              </div>
            </Card>
          </div>
        ),
      },
      {
        id: 'collapsed',
        title: 'defaultCollapsed, its summary showing',
        golden: 'Card defaultCollapsed',
        render: () => (
          <div class="max-w-[23rem] bg-bg-secondary px-4 border border-white/10">
            <Card
              title="Targets"
              collapsible
              defaultCollapsed
              storageKey="targets"
              headerRight={<span class="text-xs text-text-muted">3</span>}
              collapsedContent={<p class="px-4 py-2 text-xs text-text-muted">3 targets</p>}
            >
              <p class="text-sm text-text-secondary">Place 1, Place 2 and Place 3.</p>
            </Card>
          </div>
        ),
      },
      {
        id: 'standalone',
        title: 'standalone',
        golden: 'Card standalone',
        render: () => (
          <div class="max-w-xl">
            <Card title="Targets" collapsible storageKey="targets" standalone class="mt-2" headerRight={<span class="text-xs text-text-muted">3</span>}>
              <p class="text-sm text-text-secondary">A panel of its own on a full page: rounded, with its own border.</p>
            </Card>
          </div>
        ),
      },
    ],
  },
  {
    id: 'ui/collapsible-sidebar',
    title: 'CollapsibleSidebar',
    covers: ['CollapsibleSidebar'],
    notes:
      'The page’s control column: a rail that folds on a desktop, a bottom sheet with three snap points (peek, half, full) on a phone. A storageKey remembers the desktop rail.',
    frame: 'fill',
    states: [
      {
        id: 'desktop-open',
        title: 'desktop, remembered open',
        golden: 'CollapsibleSidebar desktop remembered open',
        widths: ['desktop'],
        setup: () => uiStorage.setItem('tpg_sidebar_proximity', 'false'),
        render: () => (
          <div class="flex h-full">
            <CollapsibleSidebar storageKey="proximity">
              <SidebarPanels />
            </CollapsibleSidebar>
            <Workspace />
          </div>
        ),
      },
      {
        id: 'desktop-collapsed',
        title: 'desktop, remembered collapsed',
        golden: 'CollapsibleSidebar desktop remembered collapsed',
        widths: ['desktop'],
        setup: () => uiStorage.setItem('tpg_sidebar_proximity', 'true'),
        render: () => (
          <div class="flex h-full">
            <CollapsibleSidebar storageKey="proximity">
              <SidebarPanels />
            </CollapsibleSidebar>
            <Workspace />
          </div>
        ),
      },
      {
        id: 'phone-half',
        title: 'phone, opened to half by a tap',
        golden: 'CollapsibleSidebar phone taps',
        widths: ['phone'],
        render: () => (
          <div class="flex h-full">
            <CollapsibleSidebar storageKey="proximity">
              <SidebarPanels />
            </CollapsibleSidebar>
            <Workspace />
          </div>
        ),
        play: async () => {
          find('[data-sheet-handle]').click();
          await wait(400); // the sheet's 0.3 s height transition
        },
      },
    ],
  },
  {
    id: 'ui/modal',
    title: 'Modal',
    covers: ['Modal'],
    notes:
      'A dialog over a blurred backdrop, through a Portal: centred in four widths on a desktop, a bottom sheet on a phone. Escape, the backdrop and the × close it.',
    frame: 'overlay',
    states: [
      {
        id: 'sm-titled',
        title: 'sm, titled',
        golden: 'Modal sm titled desktop',
        render: () => <ModalState size="sm" title="Share" />,
      },
      {
        id: 'full-titled',
        title: 'full, titled',
        golden: 'Modal full titled desktop',
        render: () => <ModalState size="full" title="Share" />,
      },
      {
        id: 'untitled',
        title: 'md, untitled (a drag handle on a phone)',
        golden: 'Modal md untitled desktop',
        render: () => <ModalState />,
      },
    ],
  },
  {
    id: 'ui/mobile-search-overlay',
    title: 'MobileSearchOverlay',
    covers: ['MobileSearchOverlay'],
    notes:
      'The full-screen search a smart input opens on a phone: the input pinned to the top, the parent’s rows below. The parent keeps the query and the rows.',
    frame: 'overlay',
    states: [
      {
        id: 'default-ring',
        title: 'the default ring, a query and its rows',
        golden: 'MobileSearchOverlay default ring',
        widths: ['phone'],
        render: () => <OverlayState query="player" />,
        play: () => find<HTMLInputElement>('input').focus(),
      },
      {
        id: 'own-ring',
        title: 'a ring of its own and an action; nothing matches',
        golden: 'MobileSearchOverlay own ring',
        widths: ['phone'],
        render: () => (
          <OverlayState
            query="player-z"
            ringClass="focus:ring-accent-purple/40"
            action={
              <Button variant="ghost" size="sm" type="button">
                Upload
              </Button>
            }
          />
        ),
        play: () => find<HTMLInputElement>('input').focus(),
      },
    ],
  },
  {
    id: 'ui/smart-input',
    title: 'SmartInput',
    covers: ['SmartInput'],
    notes:
      'One input, many sources: the parent maps the text to rows, grouped by section. A dropdown under the input on a desktop (arrows and Enter pick a row), the full-screen overlay on a phone.',
    frame: 'block',
    states: [
      {
        id: 'open',
        title: 'open: rows in sections, a flagged one, a highlight',
        golden: 'SmartInput blue: focus, type, arrows, Enter',
        widths: ['desktop'],
        render: () => (
          <div class="max-w-sm">
            <SmartInput placeholder="Add player" accent="blue" rows={smartRows} hint={(raw) => (raw ? 'Paste a list to add them all, or pick one.' : null)} />
          </div>
        ),
        play: async () => {
          const input = find<HTMLInputElement>('input');
          input.focus();
          typeInto(input, 'pl');
          pressKey(input, 'ArrowDown');
          pressKey(input, 'ArrowDown');
        },
      },
      {
        id: 'hint-only',
        title: 'no rows, a hint only',
        golden: 'SmartInput: no rows, a hint only',
        widths: ['desktop'],
        render: () => (
          <div class="max-w-sm">
            <SmartInput placeholder="Search a player" rows={() => []} hint={(raw) => (raw.trim() ? `No player matches "${raw.trim()}".` : null)} />
          </div>
        ),
        play: () => {
          const input = find<HTMLInputElement>('input');
          input.focus();
          typeInto(input, 'player-z');
        },
      },
      {
        id: 'phone-overlay',
        title: 'phone: the tap target opens the overlay',
        golden: 'SmartInput phone: tap target, overlay, Enter rules',
        widths: ['phone'],
        render: () => <SmartInput placeholder="Add player" accent="green" rows={smartRows} />,
        play: async () => {
          find('[role=button]').click();
          const input = find<HTMLInputElement>('.fixed input');
          typeInto(input, 'pl');
          pressKey(input, 'ArrowDown');
        },
      },
    ],
  },
  {
    id: 'ui/export-buttons',
    title: 'ExportButtons',
    covers: ['ExportButtons'],
    notes: 'Copy and download, as two small icon buttons. A copy that worked shows a green tick for two seconds; one that failed shows nothing.',
    frame: 'inline',
    states: [
      {
        id: 'idle',
        title: 'idle, beside a heading',
        golden: 'ExportButtons copy succeeds',
        render: () => (
          <div class="flex items-center gap-3">
            <span class="text-sm font-semibold text-text-primary">Leaderboard</span>
            <ExportButtons onCopy={async () => true} onDownload={() => {}} />
          </div>
        ),
      },
      {
        id: 'copied',
        title: 'just copied: the tick',
        golden: 'ExportButtons copy succeeds',
        render: () => (
          <div class="flex items-center gap-3">
            <span class="text-sm font-semibold text-text-primary">Leaderboard</span>
            <ExportButtons onCopy={async () => true} onDownload={() => {}} />
          </div>
        ),
        play: async (root) => {
          find('button[title="Copy to clipboard"]', root).click();
          await until(() => !!root.querySelector('svg.text-accent-green'), 'the tick');
        },
      },
    ],
  },
  {
    id: 'ui/image-preview',
    title: 'ImagePreview',
    covers: ['ImagePreview'],
    notes:
      'An image from a URL that opens the original in a new tab. One that can’t load (a dead link, not an image) renders nothing, so it doubles as the “is it an image?” test.',
    frame: 'block',
    states: [
      {
        id: 'loaded',
        title: 'loaded',
        golden: 'ImagePreview loads, opens',
        setup: () => {
          photo = syntheticPhoto();
        },
        render: () => (
          <div class="max-w-xs">
            <ImagePreview url={photo} alt="Round 1" />
          </div>
        ),
        play: async (root) => {
          await until(() => {
            const img = root.querySelector('img');
            return !!img && img.complete && !img.className.includes('opacity-0');
          }, 'the image loading');
        },
      },
      {
        id: 'failed',
        title: 'failed: nothing at all',
        golden: 'ImagePreview fails, and a new url resets it',
        render: () => (
          <div class="max-w-xs space-y-2">
            <Caption>An image that failed renders nothing below this line.</Caption>
            <ImagePreview url={NOT_AN_IMAGE} />
          </div>
        ),
        play: async (root) => {
          await until(() => !root.querySelector('img'), 'the image failing');
        },
      },
    ],
  },
  {
    id: 'ui/virtual-list',
    title: 'VirtualList',
    covers: ['VirtualList'],
    notes: 'A fixed-row-height list that renders only the rows in view (plus a little overscan), so 1,000 rows cost what 30 do.',
    frame: 'fill',
    height: 360,
    states: [
      {
        id: 'rows-in-view',
        title: 'the rows in view',
        golden: 'VirtualList: the rows in view, scrolling, scrollToIndex',
        render: () => (
          <VirtualList count={1000} rowHeight={32} overscan={2} class="h-full border border-white/10 bg-bg-secondary">
            {(i) => <div class="flex h-full items-center px-4 text-sm text-text-secondary border-b border-white/5">row {i}</div>}
          </VirtualList>
        ),
      },
      {
        id: 'scrolled-to-an-index',
        title: 'scrolled to row 500',
        golden: 'VirtualList: the rows in view, scrolling, scrollToIndex',
        render: () => (
          <VirtualList count={1000} rowHeight={32} overscan={2} scrollToIndex={500} class="h-full border border-white/10 bg-bg-secondary">
            {(i) => (
              <div
                class={`flex h-full items-center px-4 text-sm border-b border-white/5 ${i === 500 ? 'bg-accent-blue/15 text-text-primary' : 'text-text-secondary'}`}
              >
                row {i}
              </div>
            )}
          </VirtualList>
        ),
      },
    ],
  },
  {
    id: 'ui/flag-text',
    title: 'Flags',
    covers: ['FlagText', 'FlagName', 'CountryFlag'],
    notes:
      'Text with flag emoji: FlagText for a leading flag, FlagName for flags anywhere in a name, CountryFlag for a two-letter code. On Windows, which draws no flag emoji, the flags are Twemoji images.',
    frame: 'block',
    states: [
      {
        id: 'flag-text',
        title: 'FlagText: a flag and text, a run, none',
        golden: 'FlagText a flag and text',
        render: () => (
          <div class="grid max-w-md grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm text-text-primary">
            <Caption>a flag and text</Caption>
            <FlagText text="🇳🇴 Place 1" class="truncate" />
            <Caption>a run of flags</Caption>
            <FlagText text="🇮🇱🇸🇾 Place 2" />
            <Caption>no flag</Caption>
            <FlagText text="🌍 Place 3" />
          </div>
        ),
      },
      {
        id: 'flag-name',
        title: 'FlagName: trailing, in the middle, none',
        golden: 'FlagName a trailing flag',
        render: () => (
          <div class="grid max-w-md grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm text-text-primary">
            <Caption>a trailing flag</Caption>
            <FlagName text="player-a 🇷🇺" class="font-medium" style={{ color: 'inherit' }} />
            <Caption>in the middle</Caption>
            <FlagName text="A 🇬🇧 B 🇫🇷" />
            <Caption>no flag</Caption>
            <FlagName text="player-b" />
          </div>
        ),
      },
      {
        id: 'country-flag',
        title: 'CountryFlag: a code, no code',
        golden: 'CountryFlag a code',
        render: () => (
          <div class="grid max-w-md grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm text-text-primary">
            <Caption>no</Caption>
            <CountryFlag code="no" class="w-4" />
            <Caption>be</Caption>
            <CountryFlag code="be" class="w-4" />
            <Caption>no code</Caption>
            <CountryFlag class="w-4" />
          </div>
        ),
      },
    ],
  },
];
