// MapLibre's worker file, as the URL the site's bundler serves it at (Vite's `?worker&url`: the file is
// bundled as a Worker and the import is its address). TypeScript only needs to know the import is allowed.
declare module 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url' {
  const url: string;
  export default url;
}
