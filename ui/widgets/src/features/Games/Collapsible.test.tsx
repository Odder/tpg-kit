// Collapsible's `defaultOpen` is a default: read once, as the card is made. A caller that computes it
// (the player page opens its first game, `defaultOpen={gi() === 0}`) can't fold or open the card under
// the person who toggled it, as Card's `defaultCollapsed` can't (ui/ui).
import { render } from '@solidjs/web';
import { createSignal, flush } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';
import { createMockServices } from '../../mock';
import { ServicesProvider } from '../../services';
import { Collapsible } from './Collapsible';

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(storageKey?: string, storage?: Record<string, string>) {
  const [first, setFirst] = createSignal(true);
  const { services } = createMockServices({ storage });
  const root = document.body.appendChild(document.createElement('div'));
  const dispose = render(
    () => (
      <ServicesProvider services={services}>
        <Collapsible header="Game" defaultOpen={first()} storageKey={storageKey}>
          <p>rounds</p>
        </Collapsible>
      </ServicesProvider>
    ),
    root,
  );
  const shown = () => root.textContent?.includes('rounds') ?? false;
  const toggle = () => {
    root.querySelector('button')?.click();
    flush();
  };
  return { setFirst, shown, toggle, dispose };
}

describe('Collapsible', () => {
  it('starts from defaultOpen', () => {
    const c = mount();
    expect(c.shown()).toBe(true);
    c.dispose();
  });

  it('keeps what the person chose when the computed default changes', () => {
    const c = mount();
    c.toggle(); // folded by hand
    expect(c.shown()).toBe(false);
    c.setFirst(false);
    flush();
    c.setFirst(true);
    flush();
    expect(c.shown()).toBe(false);
    c.dispose();
  });

  it('does not open or fold by itself when the default changes and nothing was chosen', () => {
    const c = mount();
    c.setFirst(false);
    flush();
    expect(c.shown()).toBe(true);
    c.dispose();
  });

  it('what is remembered under its key wins over the default', () => {
    const c = mount('games.collapsible.test', { 'games.collapsible.test': '0' });
    expect(c.shown()).toBe(false);
    c.dispose();
  });
});
