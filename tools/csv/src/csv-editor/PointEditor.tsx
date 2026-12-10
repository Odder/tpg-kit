import { createMemo, createSignal, For, Show } from 'solid-js';
import { CountryFlag } from '@tpg-kit/ui';
import { RoundsByServer } from '@tpg-kit/map';
import { formatOccurrence } from '@tpg-kit/import';
import { copyToClipboard } from '@tpg-kit/browser';
import { formatCoordinate, googleMapsUrl, parseCoordinate } from '@tpg-kit/geo';
import { parseCoordCell } from '@tpg-kit/import';
import { fieldColumns, isPlaced, nameAt } from '@tpg-kit/import';
import { KEY_HEADER, ROUNDS_HEADER } from '@tpg-kit/import';
import { roundsFromCells } from '@tpg-kit/import';
import type { DatasetEditor } from './editor';
import { Icon, IconButton } from './ui';

const FIELDS_SHOWN = 6;
const URL_RE = /^https?:\/\//i;

/**
 * Inline editor for the selected point — name, position and every other
 * column. No modals: typing commits on Enter or blur, Esc reverts.
 */
export function PointEditor(props: { ed: DatasetEditor; layout: 'strip' | 'sheet'; onBack?: () => void }) {
  const ed = props.ed;
  const [copied, setCopied] = createSignal(false);
  const [showAllFields, setShowAllFields] = createSignal(false);
  const [coordError, setCoordError] = createSignal(false);

  const point = createMemo(() => {
    ed.version();
    const w = ed.current();
    const r = ed.selectedRow();
    if (!w || r === -1) return null;
    return {
      id: w.ids[r],
      r,
      name: nameAt(w, r),
      placed: isPlaced(w, r),
      lat: w.lat[r],
      lng: w.lng[r],
      fields: fieldColumns(w)
        .map((c) => ({ c, header: w.ds.headers[c], value: w.ds.cols[c][r] }))
        // on a tracker-linked dataset the tracker columns are the tracker's, shown as a status line instead
        .filter((f) => !w.ds.link || (f.header.toLowerCase() !== KEY_HEADER && f.header.toLowerCase() !== ROUNDS_HEADER)),
      tracker: w.ds.link
        ? {
            player: w.ds.link.playerName,
            key: w.ds.cols[w.ds.headers.findIndex((h) => h.toLowerCase() === KEY_HEADER)]?.[r] ?? '',
            rounds: w.ds.cols[w.ds.headers.findIndex((h) => h.toLowerCase() === ROUNDS_HEADER)]?.[r] ?? '',
          }
        : null,
    };
  });

  const rounds = createMemo(() => {
    const t = point()?.tracker;
    return t?.key ? roundsFromCells(t.key, t.rounds, ed.trackerRounds()) : [];
  });
  const [showRounds, setShowRounds] = createSignal(false);

  // What the two boxes hold: the point's name and position as saved, until someone types. Each
  // starts over with the point and with what's saved for it, and with nothing else: the boxes share
  // a template with the rest of the strip, so a box bound to the saved value would be rewritten, and
  // what's being typed lost, whenever anything beside it changed (a sync landing, the red edge of a
  // refused coordinate going away).
  const draftOf = (saved: (p: NonNullable<ReturnType<typeof point>>) => string) => {
    const of = createMemo(
      () => {
        const p = point();
        return { id: p?.id, text: p ? saved(p) : '' };
      },
      { equals: (a, b) => a.id === b.id && a.text === b.text },
    );
    return createSignal(() => of().text);
  };
  const coordsOf = (p: { placed: boolean; lat: number; lng: number }) => (p.placed ? formatCoordinate(p.lat, p.lng, 6) : '');
  const [nameDraft, setNameDraft] = draftOf((p) => p.name);
  const [coordsDraft, setCoordsDraft] = draftOf(coordsOf);

  const fields = () => {
    const all = point()?.fields ?? [];
    const sorted = [...all.filter((f) => f.value), ...all.filter((f) => !f.value)];
    return showAllFields() ? sorted : sorted.slice(0, FIELDS_SHOWN);
  };
  const hiddenFields = () => Math.max(0, (point()?.fields.length ?? 0) - FIELDS_SHOWN);

  function commitCoords(el: HTMLInputElement) {
    const p = point();
    if (!p) return;
    const text = el.value.trim();
    const current = coordsOf(p);
    if (text === current) return;
    const cell = parseCoordCell(text);
    const c = cell ? { lat: cell[0], lng: cell[1] } : parseCoordinate(text);
    if (!c) {
      setCoordError(true);
      // back to the saved position, in the box itself too: a draft set back to what it last showed rewrites nothing
      el.value = current;
      setCoordsDraft(current);
      setTimeout(() => setCoordError(false), 1600);
      return;
    }
    ed.moveTo(p.id, c);
  }

  const inputBase =
    'bg-bg-tertiary border border-white/10 rounded-lg px-2.5 text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-green/60';

  return (
    <Show when={point()}>
      {(p) => (
        <div class={props.layout === 'strip' ? 'px-3 py-2.5 space-y-2' : 'px-4 pb-4 space-y-3'}>
          <div class={`flex items-center gap-2 ${props.layout === 'sheet' ? 'flex-wrap' : ''}`}>
            <Show when={props.onBack}>
              <IconButton icon="back" title="Back to the list" onClick={() => props.onBack?.()} />
            </Show>
            <span class="w-5 flex justify-center text-sm shrink-0">
              <CountryFlag code={p().placed ? ed.placeOf(p().lat, p().lng)?.countryCode : undefined} />
            </span>
            <input
              ref={ed.nameField.ref({ select: true })}
              class={`${inputBase} flex-1 min-w-[10rem] ${props.layout === 'sheet' ? 'py-2.5 text-base' : 'py-1.5 text-sm'}`}
              placeholder="Name this point"
              value={nameDraft()}
              aria-label="Point name"
              onInput={(e) => setNameDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') {
                  e.currentTarget.value = p().name;
                  setNameDraft(p().name);
                  e.currentTarget.blur();
                }
              }}
              onBlur={(e) => ed.setName(p().id, e.currentTarget.value)}
            />
            <input
              class={`${inputBase} font-mono text-xs py-1.5 ${props.layout === 'sheet' ? 'w-full' : 'w-48'} ${coordError() ? 'border-accent-red/70' : ''}`}
              value={coordsDraft()}
              placeholder="lat, lng or a Maps link"
              title="Paste coordinates or a Google Maps link to move this point"
              aria-label="Coordinates"
              onInput={(e) => setCoordsDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') {
                  e.currentTarget.value = coordsOf(p());
                  setCoordsDraft(coordsOf(p()));
                  e.currentTarget.blur();
                }
              }}
              onBlur={(e) => commitCoords(e.currentTarget)}
            />
            <div class="flex items-center">
              <Show when={p().placed}>
                <IconButton
                  icon="copy"
                  title={copied() ? 'Copied!' : 'Copy coordinates'}
                  active={copied()}
                  onClick={async () => {
                    if (await copyToClipboard(formatCoordinate(p().lat, p().lng, 6))) {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1200);
                    }
                  }}
                />
                <IconButton icon="external" title="Open in Google Maps" onClick={() => window.open(googleMapsUrl(p().lat, p().lng), '_blank', 'noopener')} />
              </Show>
              <IconButton icon="trash" title="Delete point (Del)" tone="danger" onClick={() => ed.deletePoints([p().id], `Deleted ${p().name || 'a point'}`)} />
              <Show when={props.layout === 'strip'}>
                <IconButton icon="close" title="Close (Esc)" onClick={() => ed.select(null)} />
              </Show>
            </div>
          </div>

          <Show when={p().tracker}>
            {(t) => (
              <div class={`text-xs ${props.layout === 'strip' ? 'pl-7' : ''}`}>
                <Show when={t().key} fallback={<p class="text-text-muted">Not in {t().player}'s tracker points yet</p>}>
                  <p class="text-accent-cyan">
                    In the tracker
                    <Show when={rounds().length === 1}>
                      {' · '}
                      <span class="text-text-secondary">used in {formatOccurrence(rounds()[0])}</span>
                    </Show>
                    <Show when={rounds().length > 1}>
                      {' · '}
                      <button
                        type="button"
                        class="inline-flex items-center gap-0.5 text-text-secondary hover:text-text-primary transition-colors"
                        aria-expanded={showRounds() ? 'true' : 'false'}
                        onClick={() => setShowRounds((s) => !s)}
                      >
                        used in {rounds().length} rounds
                        <Icon name="chevron" class={`w-3 h-3 transition-transform ${showRounds() ? 'rotate-180' : ''}`} />
                      </button>
                    </Show>
                  </p>
                  <Show when={showRounds() && rounds().length > 1}>
                    <div class="mt-1.5 max-h-40 overflow-y-auto">
                      <RoundsByServer occurrences={rounds()} />
                    </div>
                  </Show>
                </Show>
              </div>
            )}
          </Show>

          <Show when={!p().placed}>
            <p class="text-xs text-accent-orange">No location yet. Type coordinates above, or right-click the map and choose “Move selected point here”.</p>
          </Show>

          <Show when={(p().fields.length ?? 0) > 0}>
            <div class={`flex gap-1.5 ${props.layout === 'strip' ? 'flex-wrap pl-7' : 'flex-col'}`}>
              <For each={fields()}>{(f) => <FieldChip ed={ed} id={p().id} c={f.c} header={f.header} value={f.value} stacked={props.layout === 'sheet'} />}</For>
              <Show when={hiddenFields() > 0}>
                <button
                  type="button"
                  class="text-[11px] px-2 py-1 rounded-full text-text-muted hover:text-text-primary"
                  onClick={() => setShowAllFields((s) => !s)}
                >
                  {showAllFields() ? 'Fewer fields' : `+${hiddenFields()} more`}
                </button>
              </Show>
            </div>
          </Show>
        </div>
      )}
    </Show>
  );
}

function FieldChip(props: { ed: DatasetEditor; id: number; c: number; header: string; value: string; stacked: boolean }) {
  const [editing, setEditing] = createSignal(false);
  const isUrl = () => URL_RE.test(props.value);
  let cancelled = false;

  return (
    <Show
      when={!editing()}
      fallback={
        <label
          class={`flex items-center gap-1.5 text-[11px] rounded-full border border-accent-green/50 bg-bg-tertiary pl-2.5 pr-1 py-0.5 ${props.stacked ? 'rounded-lg py-1.5' : ''}`}
        >
          <span class="text-text-muted shrink-0">{props.header}</span>
          <input
            ref={(el) =>
              queueMicrotask(() => {
                cancelled = false;
                el.focus();
                el.select();
              })
            }
            class="bg-transparent text-text-primary focus:outline-none min-w-[8rem] flex-1"
            value={props.value}
            aria-label={props.header}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                cancelled = true;
                setEditing(false);
              }
            }}
            onBlur={(e) => {
              if (!cancelled) props.ed.editCell(props.id, props.c, e.currentTarget.value);
              setEditing(false);
            }}
          />
        </label>
      }
    >
      <div
        class={`group flex items-center gap-1.5 text-[11px] border border-white/10 bg-white/[0.03] max-w-full ${
          props.stacked ? 'rounded-lg px-3 py-2 text-sm justify-between' : 'rounded-full pl-2.5 pr-2 py-0.5'
        }`}
      >
        <span class="text-text-muted shrink-0">{props.header}</span>
        <button
          type="button"
          class={`truncate text-left hover:underline decoration-white/30 ${props.value ? (isUrl() ? 'text-accent-blue' : 'text-text-primary') : 'text-text-muted'} ${
            props.stacked ? 'max-w-[65%]' : 'max-w-[14rem]'
          }`}
          title={props.value ? `${props.value}\n(click to edit)` : 'Click to add a value'}
          onClick={() => setEditing(true)}
        >
          {props.value ? (isUrl() ? props.value.replace(/^https?:\/\/(www\.)?/, '') : props.value) : '—'}
        </button>
        <Show when={isUrl()}>
          <a href={props.value} target="_blank" rel="noopener" class="text-text-muted hover:text-accent-blue shrink-0" title="Open link">
            <Icon name="external" class="w-3 h-3" />
          </a>
        </Show>
      </div>
    </Show>
  );
}
