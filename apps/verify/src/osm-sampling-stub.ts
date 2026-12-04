// The offline verifier replays Fair Draw draws, which are frozen on Natural
// Earth (contract.ts passes dataset: 'natural-earth'), so the generator's
// OpenStreetMap side is never reached. vite.verify.config.ts swaps it for this
// stub so the single file doesn't bundle the map loaders and their worker.
export function loadOsmSampling(): never {
  throw new Error('OpenStreetMap sampling is not part of the offline verifier.');
}
