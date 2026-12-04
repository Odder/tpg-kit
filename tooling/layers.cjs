// Which workspace folder is in which layer (docs/architecture.md, "Layers and dependency rules").
// The one list that tooling/depcruise.cjs and tooling/scripts/check-core-types.mjs both read,
// so the layer rules and the type check can't disagree about what's core.

// packages/* are core unless they're listed here.
const ADAPTERS = ['maplibre', 'client', 'browser', 'geo-gpu', 'geo-wasm'];

// packages/tokens: design tokens, a layer of their own that imports nothing.
const OWN_LAYER = ['tokens'];

// ui/*, lowest first. A ui package may import the ones before it, and itself.
const UI_ORDER = ['solid', 'ui', 'map', 'widgets', 'shell'];

/** Is packages/<folder> a core package? */
const isCore = (folder) => !ADAPTERS.includes(folder) && !OWN_LAYER.includes(folder);

module.exports = { ADAPTERS, OWN_LAYER, UI_ORDER, isCore };
