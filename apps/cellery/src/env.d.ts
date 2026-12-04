/// <reference types="vite/client" />

// Served by vite/private-tools.ts: the private tools' manifests on the dev server and in labs
// builds (empty without a private/ checkout), and [] in a public build.
declare module 'virtual:tpg-private-tools' {
  import type { ToolManifest } from '@tpg-kit/shell';

  const tools: ToolManifest[];
  export default tools;
}

interface ImportMetaEnv {
  /** The Google Maps browser key (Street View in the host's review), from .env; unset, none. */
  readonly VITE_GOOGLE_MAPS_KEY?: string;
}
