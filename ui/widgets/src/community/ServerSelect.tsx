// Picker for a known TPG Discord server, shared by every surface that tags
// something with a community (the host Setup page's context card, the My CSV
// server tag). Replaces the free-text fields those used to have, so labels stay
// consistent and resolvable to a real guild id.
//
// Server membership is a permission: the picker only ever offers the servers
// you're in, and nothing else — not the registry's other servers, not a default,
// and not a value someone else set. A stored server you're not in (a context
// imported from another host's YAML, a CSV tagged before you left) reads as
// unset here; it's left untouched in storage, but it's not yours to see.
//
// The stored value differs per caller — host contexts store the short label,
// community CSVs store the guild id — so this component takes either, resolves
// it through the registry, and hands `onChange` the whole server for the caller
// to store its own way.

import { createEffect, For, onSettled, Show } from 'solid-js';
import { type TpgServer, useServices } from '../services';

interface ServerSelectProps {
  /** Current value — a guild id or a known label. */
  value: string | null | undefined;
  /** The chosen server, or null when "no server" is picked. */
  onChange: (server: TpgServer | null) => void;
  /** Text for an explicit "no server" choice. Omit to make a server mandatory
   *  (an unset value then shows a "Choose a server" placeholder). */
  noneLabel?: string;
  class?: string;
  disabled?: boolean;
}

export function ServerSelect(props: ServerSelectProps) {
  const {
    auth: { ensureGuilds, myTpgServers },
    servers: { resolveServer, serverOptionText },
  } = useServices();
  // Membership decides what's offered; ask for it once so a page that only
  // shows this picker still gets it.
  onSettled(() => {
    void ensureGuilds();
  });

  const shown = () => myTpgServers();

  /** The current value, but only when it's one of your servers. */
  const selected = () => {
    const server = resolveServer(props.value);
    return server && shown().some((s) => s.id === server.id) ? server.id : '';
  };

  // Re-assert the selection whenever the option list changes, not just when the
  // value does: the list fills in once guild data lands, and a <select> whose
  // options move underneath it can otherwise fall back to the first entry.
  let el: HTMLSelectElement | undefined;
  createEffect(
    () => {
      shown();
      return selected();
    },
    (want) => {
      if (el && el.value !== want) el.value = want;
    },
  );

  return (
    <select
      ref={el}
      class={props.class}
      disabled={props.disabled}
      value={selected()}
      onChange={(e) => {
        const v = e.currentTarget.value;
        props.onChange(v ? (resolveServer(v) ?? null) : null);
      }}
    >
      <Show
        when={props.noneLabel}
        fallback={
          <Show when={!selected()}>
            <option value="" disabled>
              {shown().length ? 'Choose a server' : 'Not in any TPG server'}
            </option>
          </Show>
        }
      >
        <option value="">{props.noneLabel}</option>
      </Show>
      <For each={shown()}>{(s) => <option value={s.id}>{serverOptionText(s)}</option>}</For>
    </select>
  );
}
