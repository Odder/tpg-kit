import { navSafelist } from '@tpg-kit/shell/tailwind';
import { COLOR_TOKENS } from '@tpg-kit/tokens';
import tokens from '@tpg-kit/tokens/tailwind';

// The nav builds a section's colour classes at run time (`bg-${color}`), where Tailwind's scanner
// can't see them, so the classes it builds for every accent are safelisted
// (@tpg-kit/shell/tailwind): any nav the site has is covered without this file loading it (the
// site's nav comes with its tools). src/site.test.ts checks the site's nav is inside.
const ACCENTS = COLOR_TOKENS.filter((token) => token.startsWith('accent-'));

// The tokens' preset (D38), and every source a gallery page can render: the four ui packages, the
// gallery tool and this app. The paths are relative to this file.
export default {
  presets: [tokens],
  content: {
    relative: true,
    files: ['./index.html', './src/**/*.{ts,tsx}', '../../tools/gallery/src/**/*.{ts,tsx}', '../../ui/*/src/**/*.{ts,tsx}'],
  },
  safelist: navSafelist(ACCENTS.map((color) => ({ color }))),
};
