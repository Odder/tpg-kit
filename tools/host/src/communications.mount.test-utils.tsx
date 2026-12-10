// Mounting the host's frame for the Communications cases (communications.cases.test-utils.ts): the frame's
// own mount (frame.mount.test-utils.tsx: the gate around the page, inside the test's Frame), or a bench
// in the page's place. Imported in each tab's own registry (the tab's `load`), as the
// frame's mount is, so the bench's JSX and Solid are the pages'.
//
// The bench is the export format editor (ExportFormatModal), which only the Leaderboard page opens: it
// gets what the Leaderboard page hands it, the leaderboard's rows, here the round's
// live outcome (`exportRows`, from the tab's own store) once the case asks for them, none before (the
// editor previews sample rows then), and what it hands back (whether it's open) is written into the DOM.
import type { JSX } from '@solidjs/web';
import { createSignal } from 'solid-js';
import { type FrameParts, type Mounted, mount as mountFrame } from './frame.mount.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the pages' components are taken as they are
type Component = (props: any) => JSX.Element;

/** The frame's parts, the export format editor, and the rows its page would hand it. */
export interface CommunicationsParts extends FrameParts {
  ExportFormatModal: Component;
  exportRows: () => unknown[];
}

function ExportBench(props: { Modal: Component; rows: () => unknown[] }) {
  const [open, setOpen] = createSignal(true);
  const [live, setLive] = createSignal(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        bench: open
      </button>
      <button type="button" onClick={() => setLive((on) => !on)}>
        bench: the leaderboard's rows
      </button>
      <pre data-bench="open">{JSON.stringify(open())}</pre>
      <props.Modal open={open()} onClose={() => setOpen(false)} rows={() => (live() ? props.rows() : [])} />
    </div>
  );
}

export function mount(parts: CommunicationsParts, url: string, opts: { menu?: boolean; signedOut?: boolean; bench?: string } = {}): Mounted {
  if (opts.bench === undefined) return mountFrame(parts, url, opts);
  if (opts.bench !== 'export') throw new Error(`communications.mount: no bench ${opts.bench}`);
  const Bench = () => <ExportBench Modal={parts.ExportFormatModal} rows={parts.exportRows} />;
  return mountFrame({ ...parts, Host: Bench }, url, opts);
}
