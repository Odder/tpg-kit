// The equivalence cases: props and scripts for every primitive. equivalence.test.tsx plays them on
// the components (the Kit, kit.test-utils.ts) and compares with the goldens, or writes the goldens
// from them when it records. A case may only use props and events.
//
// Every name and label here is synthetic (D24).
import type { JSX } from '@solidjs/web';
import { createSignal, flush } from 'solid-js';
import { $, $$, type Case, click, key, mousedown, paste, type Step, touch, typeInto } from './equiv.test-utils';
import { setViewport } from './viewport.test-utils';

/** The components the cases play on (kit.test-utils.ts). */
// biome-ignore lint/suspicious/noExplicitAny: the components are taken as they are.
type C = (props: any) => JSX.Element;
export interface Kit {
  Badge: C;
  Button: C;
  Card: C;
  setCardCollapsed: (storageKey: string, collapsed: boolean) => void;
  CollapsibleSidebar: C;
  CountryFlag: C;
  ExportButtons: C;
  FlagName: C;
  FlagText: C;
  ImagePreview: C;
  Input: C;
  MobileSearchOverlay: C;
  Modal: C;
  ScoreAsIcon: C;
  SmartInput: C;
  Switch: C;
  Tabs: C;
  ViewModeToggle: C;
  VirtualList: C;
}

/** jsDelivr's Twemoji folder: what Cellery passes as `twemojiBaseUrl` (README). */
export const PINNED_SITE_TWEMOJI = 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg';

const focus = (s: string): Step => ({ name: `focus ${s}`, act: () => ($(s) as HTMLElement).focus() });

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (c: Case) => out.push(c);

  // ─── Button: every variant × size × width; a click; disabled ───
  for (const variant of ['primary', 'secondary', 'ghost', 'danger', undefined] as const)
    for (const size of ['sm', 'md', 'lg', undefined] as const)
      for (const fullWidth of [false, true])
        add({
          id: `Button ${variant ?? '-'} ${size ?? '-'}${fullWidth ? ' full' : ''}`,
          view: (log) => (
            <k.Button
              variant={variant}
              size={size}
              fullWidth={fullWidth}
              class="extra"
              disabled={size === 'lg'}
              type="button"
              title="Save it"
              onClick={() => log('click')}
            >
              Save
            </k.Button>
          ),
          steps: [{ name: 'click', act: () => click($('button')) }],
        });

  // ─── Badge, Input, ScoreAsIcon ───
  for (const variant of ['default', 'success', 'warning', 'danger', 'info', undefined] as const)
    add({
      id: `Badge ${variant ?? '-'}`,
      view: () => (
        <k.Badge variant={variant} class="ml-1">
          beta
        </k.Badge>
      ),
    });
  add({ id: 'Badge no class', view: () => <k.Badge>beta</k.Badge> });
  for (const error of [undefined, 'Required'])
    for (const label of ['Name', undefined])
      add({
        id: `Input ${error ? 'error' : 'plain'} ${label ? 'labelled' : 'bare'}`,
        view: (log) => (
          <k.Input
            label={label}
            error={error}
            class="font-mono"
            placeholder="player-a"
            onInput={(e: InputEvent) => log(`input:${(e.target as HTMLInputElement).value}`)}
          />
        ),
        steps: [{ name: 'type', act: () => typeInto($('input'), 'player-b') }],
      });
  add({ id: 'ScoreAsIcon bare', view: () => <k.ScoreAsIcon /> });
  add({ id: 'ScoreAsIcon titled', view: () => <k.ScoreAsIcon title="Scored as the spot" class="w-4 h-4 text-accent-orange" /> });

  // ─── Tabs, ViewModeToggle, Switch: state through the props ───
  for (const size of ['sm', 'md', undefined] as const)
    add({
      id: `Tabs ${size ?? '-'}`,
      view: (log) => {
        const [active, setActive] = createSignal('a');
        return (
          <k.Tabs
            tabs={[
              { id: 'a', label: 'One' },
              { id: 'b', label: 'Two', icon: <i class="w-3 h-3" /> },
              { id: 'c', label: 'Three' },
            ]}
            activeTab={active()}
            size={size}
            onTabChange={(id: string) => {
              log(id);
              setActive(id);
            }}
          />
        );
      },
      steps: [
        { name: 'second', act: () => click($$('button')[1]) },
        { name: 'third', act: () => click($$('button')[2]) },
      ],
    });
  for (const color of ['blue', 'green', 'purple', 'orange', undefined] as const)
    for (const size of ['sm', 'md'] as const)
      add({
        id: `ViewModeToggle ${color ?? '-'} ${size}`,
        view: (log) => {
          const [mode, setMode] = createSignal('list');
          return (
            <k.ViewModeToggle
              modes={[
                { id: 'list', label: 'List' },
                { id: 'map', label: 'Map' },
              ]}
              activeMode={mode()}
              color={color}
              size={size}
              class={size === 'sm' ? 'mt-2' : undefined}
              onModeChange={(m: string) => {
                log(m);
                setMode(m);
              }}
            />
          );
        },
        steps: [{ name: 'map', act: () => click($$('button')[1]) }],
      });
  for (const size of ['sm', 'md', undefined] as const)
    for (const disabled of [false, true])
      for (const text of [true, false])
        add({
          id: `Switch ${size ?? '-'}${disabled ? ' disabled' : ''}${text ? '' : ' bare'}`,
          view: (log) => {
            const [on, setOn] = createSignal(false);
            return (
              <k.Switch
                checked={on()}
                size={size}
                disabled={disabled}
                label={text ? 'Show rounds' : undefined}
                description={text ? 'Every round on the map' : undefined}
                onChange={(v: boolean) => {
                  log(String(v));
                  setOn(v);
                }}
              />
            );
          },
          steps: [
            { name: 'click the track', act: () => click($('button[role=switch]')) },
            { name: 'click the label', act: () => click($('label')) },
          ],
        });

  // ─── Card: collapse, its remembered state (the shell's storage is localStorage) ───
  const header = () => $('h3')?.parentElement?.parentElement ?? null;
  const fold: Step[] = [
    { name: 'fold', act: () => click(header()) },
    { name: 'unfold', act: () => click(header()) },
  ];
  const cardBase = { title: 'Targets', collapsible: true, storageKey: 'targets' };
  const cardOvers: [string, Record<string, unknown>][] = [
    ['plain', {}],
    ['defaultCollapsed', { defaultCollapsed: true }],
    ['keepMounted', { keepMounted: true }],
    ['keepMounted collapsed', { keepMounted: true, defaultCollapsed: true }],
    ['level 2 with an icon', { level: 2, icon: <i class="w-4 h-4" /> }],
    ['icon (level 2 by default)', { icon: <i class="w-4 h-4" /> }],
    ['level 1 with an icon', { level: 1, icon: <i class="w-4 h-4" /> }],
    ['standalone', { standalone: true, class: 'mt-2' }],
    ['not collapsible', { collapsible: false }],
    ['no storageKey', { storageKey: undefined }],
  ];
  for (const [name, over] of cardOvers)
    add({
      id: `Card ${name}`,
      view: () => {
        const p = { ...cardBase, ...over };
        return (
          <k.Card {...p} headerRight={<span>3</span>} collapsedContent={<p>3 targets</p>}>
            <p>body</p>
          </k.Card>
        );
      },
      steps: fold,
    });
  add({
    id: 'Card no title',
    view: () => (
      <k.Card class="mt-1">
        <p>body</p>
      </k.Card>
    ),
  });
  add({
    id: 'Card remembered collapsed',
    seed: { tpg_collapse_targets: 'true' },
    view: () => (
      <k.Card {...cardBase}>
        <p>body</p>
      </k.Card>
    ),
    steps: fold,
  });
  add({
    id: 'Card remembered open over defaultCollapsed',
    seed: { tpg_collapse_targets: 'false' },
    view: () => (
      <k.Card {...cardBase} defaultCollapsed>
        <p>body</p>
      </k.Card>
    ),
  });
  add({
    id: 'Card opened before mounting (setCardCollapsed)',
    before: () => k.setCardCollapsed('targets', false),
    view: () => (
      <k.Card {...cardBase} defaultCollapsed>
        <p>body</p>
      </k.Card>
    ),
  });
  add({
    id: 'Card folded before mounting (setCardCollapsed)',
    before: () => k.setCardCollapsed('targets', true),
    view: () => (
      <k.Card {...cardBase}>
        <p>body</p>
      </k.Card>
    ),
  });

  // ─── CollapsibleSidebar: desktop rail, phone bottom sheet ───
  const railButton = () => $('button[title]');
  add({
    id: 'CollapsibleSidebar desktop remembered open',
    seed: { tpg_sidebar_proximity: 'false' },
    view: () => (
      <k.CollapsibleSidebar storageKey="proximity">
        <p>controls</p>
      </k.CollapsibleSidebar>
    ),
    steps: [
      { name: 'collapse', act: () => click(railButton()) },
      { name: 'expand', act: () => click(railButton()) },
    ],
  });
  add({
    id: 'CollapsibleSidebar desktop remembered collapsed',
    seed: { tpg_sidebar_proximity: 'true' },
    view: () => (
      <k.CollapsibleSidebar storageKey="proximity">
        <p>controls</p>
      </k.CollapsibleSidebar>
    ),
    steps: [{ name: 'expand', act: () => click(railButton()) }],
  });
  add({
    id: 'CollapsibleSidebar desktop defaultCollapsed',
    view: () => (
      <k.CollapsibleSidebar storageKey="proximity" defaultCollapsed>
        <p>controls</p>
      </k.CollapsibleSidebar>
    ),
  });
  add({
    id: 'CollapsibleSidebar desktop no storageKey',
    view: () => (
      <k.CollapsibleSidebar>
        <p>controls</p>
      </k.CollapsibleSidebar>
    ),
    steps: [{ name: 'collapse', act: () => click(railButton()) }],
  });
  const handle = () => $('[data-sheet-handle]');
  add({
    id: 'CollapsibleSidebar phone taps',
    viewport: 'phone',
    view: () => (
      <k.CollapsibleSidebar storageKey="proximity">
        <p>controls</p>
      </k.CollapsibleSidebar>
    ),
    steps: [
      { name: 'tap: half', act: () => click(handle()) },
      { name: 'tap: full', act: () => click(handle()) },
      { name: 'tap: peek', act: () => click(handle()) },
    ],
  });
  add({
    id: 'CollapsibleSidebar phone drag',
    viewport: 'phone',
    view: () => (
      <k.CollapsibleSidebar storageKey="proximity">
        <p>controls</p>
      </k.CollapsibleSidebar>
    ),
    steps: [
      { name: 'touch the handle', act: () => touch(handle() as Element, 'touchstart', 704) },
      { name: 'drag up', act: () => touch(document, 'touchmove', 128) },
      { name: 'let go: snaps', act: () => touch(document, 'touchend', 0) },
      { name: 'touch outside the handle', act: () => touch($('p') as Element, 'touchstart', 600) },
      { name: 'drag (ignored)', act: () => touch(document, 'touchmove', 100) },
    ],
  });

  // ─── Modal: sizes, titles, desktop and phone; Escape, the backdrop, the × ───
  for (const viewport of ['desktop', 'phone'] as const)
    for (const size of ['sm', 'md', 'lg', 'full', undefined] as const)
      for (const title of ['Share', undefined])
        add({
          id: `Modal ${size ?? '-'} ${title ? 'titled' : 'untitled'} ${viewport}`,
          viewport,
          view: (log) => (
            <k.Modal isOpen onClose={() => log('close')} title={title} size={size}>
              <p>body</p>
            </k.Modal>
          ),
          steps: [
            { name: 'Escape', act: () => key(document.body, 'Escape') },
            { name: 'another key', act: () => key(document.body, 'Enter') },
            { name: 'backdrop', act: () => click($('[role=dialog]')?.previousElementSibling ?? null) },
            ...(title ? [{ name: 'close button', act: () => click($('[role=dialog] button')) }] : []),
          ],
        });
  add({
    id: 'Modal opened and closed by its parent',
    view: (log) => {
      const [open, setOpen] = createSignal(false);
      return (
        <>
          <button id="open" type="button" onClick={() => setOpen(true)}>
            open
          </button>
          <k.Modal
            isOpen={open()}
            onClose={() => {
              log('close');
              setOpen(false);
            }}
            title="Share"
            size="sm"
          >
            <p>body</p>
          </k.Modal>
        </>
      );
    },
    steps: [
      { name: 'open', act: () => click($('#open')) },
      { name: 'Escape closes', act: () => key(document.body, 'Escape') },
      { name: 'Escape when closed', act: () => key(document.body, 'Escape') },
      { name: 'open again', act: () => click($('#open')) },
    ],
  });

  // ─── MobileSearchOverlay ───
  for (const variant of ['default ring', 'own ring'] as const)
    add({
      id: `MobileSearchOverlay ${variant}`,
      viewport: 'phone',
      view: (log) => {
        const [q, setQ] = createSignal('');
        return (
          <k.MobileSearchOverlay
            open
            onClose={() => log('close')}
            placeholder="Search players"
            query={q()}
            onInput={(v: string) => {
              log(`input:${v}`);
              setQ(v);
            }}
            onPaste={() => log('paste')}
            onKeyDown={(e: KeyboardEvent) => log(`key:${e.key}`)}
            ringClass={variant === 'own ring' ? 'focus:ring-accent-purple/40' : undefined}
            action={variant === 'own ring' ? <button type="button">act</button> : undefined}
          >
            <p>rows</p>
          </k.MobileSearchOverlay>
        );
      },
      steps: [
        { name: 'type', act: () => typeInto($('input'), 'player-a') },
        { name: 'key', act: () => key($('input'), 'ArrowDown') },
        { name: 'paste', act: () => paste($('input'), 'player-b') },
        { name: 'clear', act: () => click($('[aria-label="Clear search"]')) },
        { name: 'back', act: () => click($('[aria-label=Back]')) },
      ],
    });
  add({
    id: 'MobileSearchOverlay closed',
    view: () => (
      <k.MobileSearchOverlay open={false} onClose={() => {}} placeholder="p" query="" onInput={() => {}}>
        <p>rows</p>
      </k.MobileSearchOverlay>
    ),
  });

  // ─── SmartInput: the dropdown and the overlay, the keyboard model, paste ───
  const smartRows = (log: (e: string) => void) => (raw: string) => [
    { section: 'Recent', label: 'player-a', sub: 'tracker', run: () => log(`run:a:${raw}`), onRemove: () => log('remove:a') },
    { section: 'Recent', label: '🇳🇴 Place 1', flagged: true, run: () => log(`run:b:${raw}`) },
    { section: 'Search', label: `match ${raw}`, run: () => log(`run:c:${raw}`) },
  ];
  const smart = (accent?: string) => (log: (e: string) => void) => (
    <k.SmartInput
      placeholder="Add player"
      accent={accent}
      rows={smartRows(log)}
      hint={(raw: string) => (raw ? `hint ${raw}` : null)}
      onRawText={(t: string) => log(`raw:${t}`)}
      onOpen={() => log('open')}
    />
  );
  const keys = (...ks: string[]): Step[] =>
    ks.map((x) => ({
      name: x,
      act: () => {
        key($('input'), x);
      },
    }));
  for (const accent of ['blue', 'orange', 'green', 'purple', undefined])
    add({
      id: `SmartInput ${accent ?? '-'}: focus, type, arrows, Enter`,
      view: smart(accent),
      steps: [focus('input'), { name: 'type', act: () => typeInto($('input'), 'pl') }, ...keys('ArrowDown', 'ArrowDown', 'ArrowUp', 'Enter')],
    });
  add({
    id: 'SmartInput: arrows stop at both ends, Escape, keys while closed',
    view: smart('orange'),
    steps: [
      focus('input'),
      ...keys('ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'Escape', 'ArrowDown', 'Enter'),
    ],
  });
  add({
    id: 'SmartInput: Enter with no highlight runs the first row only with text',
    view: smart(),
    steps: [
      focus('input'),
      ...keys('Enter'),
      { name: 'type spaces', act: () => typeInto($('input'), '  ') },
      ...keys('Enter'),
      { name: 'type', act: () => typeInto($('input'), 'x') },
      ...keys('Enter'),
    ],
  });
  add({
    id: 'SmartInput: paste keeps the raw text',
    view: smart(),
    steps: [
      focus('input'),
      { name: 'paste', act: () => paste($('input'), 'line 1\nline 2') },
      { name: 'the input after the paste', act: () => typeInto($('input'), 'line 1 line 2') },
      { name: 'typing again', act: () => typeInto($('input'), 'line 1 line 2!') },
      ...keys('Enter'),
    ],
  });
  add({
    id: 'SmartInput: hover, remove, click a row, outside mousedown',
    view: smart(),
    steps: [
      { name: 'click the input', act: () => click($('input')) },
      {
        name: 'hover the third row',
        act: () => {
          $$('.group')[2]?.dispatchEvent(new MouseEvent('mouseenter'));
        },
      },
      { name: 'remove', act: () => click($('button[title=Remove]')) },
      { name: 'click a row', act: () => click($$('.group')[1]) },
      { name: 'reopen', act: () => click($('input')) },
      { name: 'mousedown inside the dropdown', act: () => mousedown($('.group')) },
      { name: 'mousedown outside', act: () => mousedown(document.body) },
    ],
  });
  add({
    id: 'SmartInput: no rows, a hint only',
    view: () => (
      <k.SmartInput placeholder="Search a player" rows={() => []} hint={(raw: string) => (raw.trim() ? `No player matches "${raw.trim()}".` : null)} />
    ),
    steps: [focus('input'), { name: 'type', act: () => typeInto($('input'), 'player-z') }],
  });
  add({
    id: 'SmartInput phone: tap target, overlay, Enter rules',
    viewport: 'phone',
    view: smart('green'),
    steps: [{ name: 'tap', act: () => click($('[role=button]')) }, ...keys('Enter', 'ArrowDown', 'Enter')],
  });
  add({
    id: 'SmartInput phone: keyboard on the tap target, type, back',
    viewport: 'phone',
    view: smart('purple'),
    steps: [
      { name: 'Space on the tap target', act: () => key($('[role=button]'), ' ') },
      { name: 'type', act: () => typeInto($('input'), 'pl') },
      { name: 'remove (always visible on a phone)', act: () => click($('button[title=Remove]')) },
      { name: 'back', act: () => click($('[aria-label=Back]')) },
      { name: 'Enter on the tap target', act: () => key($('[role=button]'), 'Enter') },
    ],
  });

  // ─── ExportButtons, ImagePreview, VirtualList ───
  for (const ok of [true, false])
    add({
      id: `ExportButtons copy ${ok ? 'succeeds' : 'fails'}`,
      view: (log) => (
        <div onClick={() => log('parent click')}>
          <k.ExportButtons onCopy={async () => (log('copy'), ok)} onDownload={() => log('download')} />
        </div>
      ),
      steps: [
        { name: 'copy', act: () => click($('button[title="Copy to clipboard"]')) },
        { name: 'download', act: () => click($('button[title="Download as TSV"]')) },
      ],
    });
  const openWith = (log: (e: string) => void, target: Element | null) => {
    const prev = window.open;
    window.open = ((url: string, name: string, features: string) => {
      log(`open:${url}:${name}:${features}`);
      return null;
    }) as typeof window.open;
    try {
      click(target);
    } finally {
      window.open = prev;
    }
  };
  add({
    id: 'ImagePreview loads, opens',
    view: (log) => (
      <div onClick={() => log('parent click')}>
        <k.ImagePreview url="https://example.invalid/a.png" alt="Round 1" class="max-h-24" />
      </div>
    ),
    steps: [
      {
        name: 'load',
        act: () => {
          $('img')?.dispatchEvent(new Event('load'));
        },
      },
      { name: 'click', act: (log) => openWith(log, $('button')) },
    ],
  });
  add({
    id: 'ImagePreview fails, and a new url resets it',
    view: () => {
      const [url, setUrl] = createSignal('https://example.invalid/a.png');
      return (
        <>
          <button id="next" type="button" onClick={() => setUrl('https://example.invalid/b.png')}>
            next
          </button>
          <k.ImagePreview url={url()} />
        </>
      );
    },
    steps: [
      {
        name: 'error',
        act: () => {
          $('img')?.dispatchEvent(new Event('error'));
        },
      },
      { name: 'new url', act: () => click($('#next')) },
    ],
  });
  add({
    id: 'VirtualList: the rows in view, scrolling, scrollToIndex',
    view: (log) => {
      const [to, setTo] = createSignal<number | null>(null);
      const [count, setCount] = createSignal(1000);
      return (
        <>
          <button id="to" type="button" onClick={() => setTo(500)}>
            to
          </button>
          <button id="fewer" type="button" onClick={() => setCount(10)}>
            fewer
          </button>
          <k.VirtualList
            count={count()}
            rowHeight={20}
            overscan={2}
            class="h-40"
            style={{ 'max-height': '10rem' }}
            scrollToIndex={to()}
            onRange={(s: number, e: number) => log(`${s}-${e}`)}
            ref={() => log('ref')}
          >
            {(i: number) => <span>row {i}</span>}
          </k.VirtualList>
        </>
      );
    },
    steps: [
      {
        name: 'scroll',
        act: () => {
          const v = $('[data-virtual-list]') as HTMLElement;
          v.scrollTop = 4000;
          v.dispatchEvent(new Event('scroll'));
        },
      },
      {
        name: 'scrollToIndex',
        act: (log) => {
          click($('#to'));
          flush(); // the list scrolls at the flush after the click, and this step reads where it got to
          log(`scrollTop:${($('[data-virtual-list]') as HTMLElement).scrollTop}`);
        },
      },
      { name: 'fewer rows', act: () => click($('#fewer')) },
    ],
  });

  add({
    id: 'VirtualList: the defaults (overscan, no class or style)',
    view: (log) => (
      <k.VirtualList count={100} rowHeight={30} onRange={(s: number, e: number) => log(`${s}-${e}`)}>
        {(i: number) => <span>row {i}</span>}
      </k.VirtualList>
    ),
    steps: [
      {
        name: 'scroll',
        act: () => {
          const v = $('[data-virtual-list]') as HTMLElement;
          v.scrollTop = 900;
          v.dispatchEvent(new Event('scroll'));
        },
      },
    ],
  });

  // ─── The flag components (off Windows here; equivalence-windows.test.tsx runs them on Windows) ───
  out.push(...flagCases(k));

  // ─── Two more cases, last so the earlier recordings keep their frames ───
  // A Button with no `type`: the component adds none (every case above passes one).
  add({
    id: 'Button without a type',
    view: (log) => <k.Button onClick={() => log('click')}>Save</k.Button>,
    steps: [{ name: 'click', act: () => click($('button')) }],
  });
  // useIsMobile's breakpoint: 767 px is still a phone, 768 px is a desktop, read when the component
  // mounts (`innerWidth < 768`, then the `(max-width: 767px)` query). The view sets the width (inside
  // render, before the component reads it), not `before`, which marks a stored-state case.
  for (const width of [767, 768])
    add({
      id: `Modal at ${width} px`,
      view: (log) => {
        setViewport(width);
        return (
          <k.Modal isOpen onClose={() => log('close')} title="Share">
            <p>body</p>
          </k.Modal>
        );
      },
    });
  for (const width of [767, 768])
    add({
      id: `CollapsibleSidebar at ${width} px`,
      view: () => {
        setViewport(width);
        return (
          <k.CollapsibleSidebar storageKey="proximity">
            <p>controls</p>
          </k.CollapsibleSidebar>
        );
      },
    });

  // ─── SmartInput's keys (@tpg-kit/base's listKey), last so the earlier recordings keep their
  // frames. Each key logs whether SmartInput took it (preventDefault),
  // which no step above records: closed and open, on an empty list, and on a highlight the rows
  // shrank under without any typing.
  const logged = (...ks: string[]): Step[] => ks.map((x) => ({ name: x, act: (log) => log(`${x}: ${key($('input'), x) ? 'not prevented' : 'prevented'}`) }));
  add({
    id: 'SmartInput: which keys it takes, closed and open',
    view: smart('blue'),
    steps: [
      ...logged('ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'a', 'Escape'),
      focus('input'),
      ...logged('Tab', 'a', 'ArrowDown', 'ArrowUp', 'Escape', 'ArrowDown', 'Enter', 'Escape'),
      { name: 'click the input', act: () => click($('input')) },
      ...logged('ArrowDown', 'Enter', 'Enter'),
    ],
  });
  add({
    id: 'SmartInput: keys on an empty list',
    view: (log) => (
      <k.SmartInput
        placeholder="Search a player"
        rows={() => []}
        hint={(raw: string) => (raw.trim() ? `No player matches "${raw.trim()}".` : null)}
        onRawText={(t: string) => log(`raw:${t}`)}
      />
    ),
    steps: [
      focus('input'),
      ...logged('ArrowUp', 'Enter', 'ArrowDown', 'Enter'),
      { name: 'type', act: () => typeInto($('input'), 'player-z') },
      ...logged('Enter', 'ArrowDown', 'ArrowUp', 'Enter', 'Escape'),
    ],
  });
  {
    let setCount: (n: number) => void = () => {};
    add({
      id: 'SmartInput: the rows shrink under the highlight, then Enter and the arrows',
      view: (log) => {
        const [count, set] = createSignal(3);
        setCount = set;
        return (
          <k.SmartInput
            placeholder="Add player"
            rows={(raw: string) =>
              ['player-a', 'player-b', 'player-c'].slice(0, count()).map((label) => ({ section: 'Players', label, run: () => log(`run:${label}:${raw}`) }))
            }
          />
        );
      },
      steps: [
        focus('input'),
        ...logged('ArrowDown', 'ArrowDown', 'ArrowDown'),
        { name: 'the rows shrink to one', act: () => setCount(1) },
        ...logged('Enter', 'ArrowUp', 'Enter', 'ArrowDown', 'Enter'),
        { name: 'the rows come back', act: () => setCount(3) },
        { name: 'click the input', act: () => click($('input')) },
        ...logged('ArrowDown'),
        { name: 'the rows go', act: () => setCount(0) },
        ...logged('ArrowDown', 'ArrowUp', 'Enter', 'Escape'),
      ],
    });
  }
  add({
    id: 'SmartInput phone: which keys the overlay field takes',
    viewport: 'phone',
    view: smart('green'),
    steps: [
      { name: 'tap', act: () => click($('[role=button]')) },
      ...logged('Tab', 'ArrowUp', 'ArrowDown', 'Escape'),
      { name: 'tap again', act: () => click($('[role=button]')) },
      ...logged('ArrowDown', 'Enter'),
    ],
  });

  // ─── Enter on a highlight below the first row runs that row, which no case above shows (each
  // Enter on a highlight there is on the first). Last, as above.
  add({
    id: 'SmartInput: two arrows down, then Enter runs the second row',
    view: smart('purple'),
    steps: [focus('input'), { name: 'type', act: () => typeInto($('input'), 'pl') }, ...logged('ArrowDown', 'ArrowDown', 'Enter')],
  });
  return out;
}

/** The flag components, and SmartInput's flagged rows. Run off Windows and on Windows. */
export function flagCases(k: Kit): Case[] {
  return [
    { id: 'FlagText a flag and text', view: () => <k.FlagText text="🇳🇴 Place 1" class="truncate" /> },
    { id: 'FlagText a run of flags', view: () => <k.FlagText text="🇮🇱🇸🇾 Place 2" /> },
    { id: 'FlagText no flag', view: () => <k.FlagText text="🌍 Place 3" /> },
    { id: 'FlagText nothing', view: () => <k.FlagText /> },
    { id: 'FlagName a trailing flag', view: () => <k.FlagName text="player-a 🇷🇺" class="font-medium" style={{ color: 'inherit' }} /> },
    { id: 'FlagName flags in the middle', view: () => <k.FlagName text="A 🇬🇧 B 🇫🇷" /> },
    { id: 'FlagName no flag', view: () => <k.FlagName text="player-b" /> },
    { id: 'CountryFlag a code', view: () => <k.CountryFlag code="no" class="w-4" /> },
    { id: 'CountryFlag no code', view: () => <k.CountryFlag class="w-4" /> },
    {
      id: 'SmartInput flagged rows, desktop',
      view: () => (
        <k.SmartInput
          placeholder="Add"
          rows={() => [
            { section: 'Places', label: '🇳🇴 Place 1', flagged: true, run: () => {} },
            { section: 'Places', label: '🇳🇴 Place 2', run: () => {} },
          ]}
        />
      ),
      steps: [focus('input')],
    },
    {
      id: 'SmartInput flagged rows, phone',
      viewport: 'phone',
      view: () => <k.SmartInput placeholder="Add" rows={() => [{ section: 'Places', label: '🇳🇴 Place 1', flagged: true, run: () => {} }]} />,
      steps: [{ name: 'tap', act: () => click($('[role=button]')) }],
    },
  ];
}
