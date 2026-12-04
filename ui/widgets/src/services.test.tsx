// The services context (D45): a widget reads site-wide state only through useServices(), which
// finds the nearest <ServicesProvider> and throws without one. Widgets that never call it (the
// pilots) render without a provider.
import { createEffect, createRoot } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it } from 'vitest';
import { AddPointModal, AirgapBadge, BackendSuggestionModal, EntropyProgress, ManualBeacon, VoronoiWarningModal } from './index';
import { createMockServices } from './mock';
import { type Services, ServicesProvider, useServices } from './services';

afterEach(() => {
  document.body.innerHTML = '';
});

const mount = (view: () => unknown) => {
  const root = document.createElement('div');
  document.body.append(root);
  // biome-ignore lint/suspicious/noExplicitAny: a test view returns whatever JSX it builds.
  return render(view as any, root);
};

describe('useServices()', () => {
  it('gives the nearest provider’s object, itself', () => {
    const { services } = createMockServices();
    let seen: Services | undefined;
    function Reader() {
      seen = useServices();
      return null;
    }
    const dispose = mount(() => (
      <ServicesProvider services={services}>
        <Reader />
      </ServicesProvider>
    ));
    expect(seen).toBe(services);
    dispose();
  });

  it('the inner of two providers wins', () => {
    const outer = createMockServices().services;
    const inner = createMockServices().services;
    const seen: Services[] = [];
    function Reader() {
      seen.push(useServices());
      return null;
    }
    const dispose = mount(() => (
      <ServicesProvider services={outer}>
        <Reader />
        <ServicesProvider services={inner}>
          <Reader />
        </ServicesProvider>
      </ServicesProvider>
    ));
    expect(seen[0]).toBe(outer);
    expect(seen[1]).toBe(inner);
    dispose();
  });

  it('works inside a computation made under the component (its owner chain reaches the provider)', () => {
    const { services } = createMockServices();
    let seen: Services | undefined;
    function Reader() {
      createEffect(() => {
        seen = useServices();
      });
      return null;
    }
    const dispose = mount(() => (
      <ServicesProvider services={services}>
        <Reader />
      </ServicesProvider>
    ));
    expect(seen).toBe(services);
    dispose();
  });

  it('throws without a provider, saying where the services come from', () => {
    function Reader() {
      useServices();
      return null;
    }
    expect(() => mount(() => <Reader />)).toThrow(/useServices\(\) found no <ServicesProvider>.*createMockServices\(\)/);
  });

  it('throws outside any component (an event handler, a promise callback), so call it at setup', () => {
    expect(() => useServices()).toThrow(/no <ServicesProvider>/);
    expect(() =>
      createRoot((dispose) => {
        useServices();
        return dispose;
      }),
    ).toThrow(/no <ServicesProvider>/);
  });
});

describe('widgets that never call it render without a provider', () => {
  const gate = { active: () => false, request: () => {}, warningOpen: () => true, acceptWarning: () => {}, dismissWarning: () => {}, pointCount: () => 1 };
  const views: [string, () => unknown][] = [
    ['AirgapBadge', () => <AirgapBadge />],
    ['EntropyProgress', () => <EntropyProgress rounds={[1, 2]} nowMs={0} />],
    ['ManualBeacon', () => <ManualBeacon rounds={[1]} chainHash="00" onVerify={() => {}} />],
    ['BackendSuggestionModal', () => <BackendSuggestionModal isOpen combinations={2} onSwitchDelusional={() => {}} onDismiss={() => {}} />],
    ['VoronoiWarningModal', () => <VoronoiWarningModal gate={gate} />],
    ['AddPointModal', () => <AddPointModal coordinate={{ lat: 1, lng: 2 }} onSave={() => {}} onCancel={() => {}} />],
  ];
  for (const [name, view] of views)
    it(name, () => {
      const dispose = mount(view);
      expect(document.body.textContent?.length).toBeGreaterThan(0);
      dispose();
    });
});
