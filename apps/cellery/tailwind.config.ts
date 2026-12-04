import { navSafelist } from '@tpg-kit/shell/tailwind';
import { COLOR_TOKENS } from '@tpg-kit/tokens';
import tokens from '@tpg-kit/tokens/tailwind';

// The nav builds a section's colour classes at run time (`bg-${color}`), where Tailwind's scanner
// can't see them, so the classes it builds for every accent are safelisted
// (@tpg-kit/shell/tailwind): any nav the site has is covered without this file loading it (the
// site's nav comes with its tools). src/site.test.ts checks the site's nav is inside.
const ACCENTS = COLOR_TOKENS.filter((token) => token.startsWith('accent-'));

// The tokens' preset (D38), and every source a page of the site can render: this app, the tools and
// the ui packages. The paths are relative to this file. Not private/: a public build must not read
// a file there (vite/private-tools.ts), so a private tool's classes come from the public sources.
export default {
  presets: [tokens],
  content: {
    relative: true,
    files: ['./index.html', './src/**/*.{ts,tsx}', '../../tools/*/src/**/*.{ts,tsx}', '../../ui/*/src/**/*.{ts,tsx}'],
  },
  safelist: navSafelist(ACCENTS.map((color) => ({ color }))),
};
