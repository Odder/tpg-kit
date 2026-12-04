// What virtual:tpg-private-tools is in the site's tests (vitest.config.ts): no private tools, as in
// a public build, whatever private/ holds where the tests run.
import type { ToolManifest } from '@tpg-kit/shell';

const tools: ToolManifest[] = [];
export default tools;
