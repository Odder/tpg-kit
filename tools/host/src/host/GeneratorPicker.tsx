import { For } from 'solid-js';
import { generatorList, selectedGenerator, selectGenerator } from '../stores/host';

const selectClass =
  'w-full px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-blue/50';

/**
 * The one dropdown that answers "which generator am I working with". Shared by
 * the Generators page (where the cards below it edit the selected generator) and
 * the Round page (where the selected generator is the one a round will run).
 */
export function GeneratorPicker(props: { class?: string }) {
  return (
    <select class={props.class ?? selectClass} value={selectedGenerator()?.id ?? ''} onChange={(e) => selectGenerator(e.currentTarget.value)}>
      <For each={generatorList()}>{(g) => <option value={g.id}>{g.name}</option>}</For>
    </select>
  );
}
