// The services context (D45): a widget reads site-wide state only through useServices(), which
// finds the nearest <ServicesProvider> and throws without one. Widgets that never call it (the
// pilots) render without a provider.
import { render } from '@solidjs/web';
import { createEffect, createRoot, flush } from 'solid-js';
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
      createEffect(
        () => useServices(),
        (s) => {
          seen = s;
        },
      );
      return null;
    }
    const dispose = mount(() => (
      <ServicesProvider services={services}>
        <Reader />
      </ServicesProvider>
    ));
    flush();
    expect(seen).toBe(services);
    dispose();
  });

  it('throws without a provider, saying where the services come from', () => {
    function Reader() {
      useServices();
      return null;
    }
    // The context has no default (docs/solid.md): the error is Solid's, and carries the context's
    // name, which says what to mount.
    expect(() =>
      createRoot((d) => {
        mount(() => <Reader />);
        d();
      }),
    ).toThrow(/<ServicesProvider> provides them; .*createMockServices\(\) from @tpg-kit\/widgets\/mock.* has no provider above this read/);
  });

  it('throws outside any component (an event handler, a promise callback), so call it at setup', () => {
    // with no owner there's no context to look in at all
    expect(() => useServices()).toThrow('Context can only be accessed under a reactive root.');
    expect(() =>
      createRoot((dispose) => {
        useServices();
        return dispose;
      }),
    ).toThrow(/no provider above this read/);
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
