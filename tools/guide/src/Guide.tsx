import { createSignal, onMount, onCleanup, For } from 'solid-js';
import { QuickStartSection } from './guide/QuickStartSection';
import { FeaturesSection } from './guide/FeaturesSection';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';

interface TocItem {
  id: string;
  label: string;
  indent?: boolean;
}

const tocItems: TocItem[] = [
  { id: 'quick-start', label: 'Quick Start' },
  { id: 'features', label: 'Features' },
  { id: 'closest', label: 'Closest', indent: true },
  { id: 'midpoint', label: 'Midpoint', indent: true },
  { id: 'csv-editor', label: 'CSV Editor', indent: true },
  { id: 'right-click', label: 'Right Click', indent: true },
  { id: 'layers', label: 'Layers', indent: true },
  { id: 'simulator', label: 'Simulator', indent: true },
];

export function Guide() {
  usePageTitle('Guide', installedSite().name);
  const [activeId, setActiveId] = createSignal('quick-start');
  let scrollRef: HTMLDivElement | undefined;

  onMount(() => {
    const container = scrollRef;
    if (!container) return;

    const observer = new IntersectionObserver(
      (entries) => {
        // Find the topmost visible section
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActiveId(visible[0].target.id);
        }
      },
      {
        root: container,
        rootMargin: '-10% 0px -80% 0px',
      },
    );

    container.querySelectorAll('[data-section]').forEach((el) => observer.observe(el));

    onCleanup(() => observer.disconnect());
  });

  const scrollTo = (id: string) => {
    const el = scrollRef?.querySelector(`#${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div ref={scrollRef} class="h-full overflow-y-auto bg-bg-primary">
      <div class="max-w-5xl mx-auto px-6 py-8 flex gap-10">
        {/* Sticky TOC sidebar */}
        <nav class="hidden lg:block w-44 flex-shrink-0">
          <div class="sticky top-8 space-y-1">
            <p class="text-[10px] font-bold uppercase tracking-widest text-text-muted mb-3 px-3">On this page</p>
            <For each={tocItems}>
              {(item) => (
                <button
                  class={`block w-full text-left text-sm px-3 py-1.5 rounded-md transition-all ${item.indent ? 'pl-6' : ''} ${
                    activeId() === item.id
                      ? 'text-text-primary bg-white/5 border-l-2 border-accent-blue'
                      : 'text-text-muted hover:text-text-secondary hover:bg-white/3'
                  }`}
                  onClick={() => scrollTo(item.id)}
                >
                  {item.label}
                </button>
              )}
            </For>
          </div>
        </nav>

        {/* Main content */}
        <div class="flex-1 min-w-0 space-y-16">
          {/* Hero */}
          <div class="space-y-4">
            <h1 class="text-3xl font-bold text-text-primary">{`Welcome to ${installedSite().name}`}</h1>
            <p class="text-text-secondary text-lg leading-relaxed max-w-2xl">
              A set of geospatial tools for the TPG community. Find optimal locations, compare with other players, analyse midpoints, and manage your coordinate
              datasets — all in one place.
            </p>
            <div class="flex items-center gap-3 pt-2">
              <span class="inline-flex items-center gap-1.5 text-xs text-text-muted bg-white/5 border border-white/10 px-3 py-1.5 rounded-full">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Tip: Start with the Quick Start section below to find the right tool for you
              </span>
            </div>
          </div>

          {/* Sections */}
          <QuickStartSection />
          <FeaturesSection />
        </div>
      </div>
    </div>
  );
}

export default Guide;
