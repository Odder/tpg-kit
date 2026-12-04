import tokens from '@tpg-kit/tokens/tailwind';

// The tokens' preset (D38), and every source the verifier renders: this app and the three Fair Draw
// widgets (@tpg-kit/widgets). The paths are relative to this file.
export default {
  presets: [tokens],
  content: {
    relative: true,
    files: ['./src/**/*.{html,ts,tsx}', '../../ui/widgets/src/fairdraw/*.tsx'],
  },
};
