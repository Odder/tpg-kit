// A stylesheet imported for its side effect: the board's leaderboard.css (@tpg-kit/widgets'), and katex's,
// which @tpg-kit/shell/markdown loads for the Rules tab. The site's bundler handles the files; TypeScript
// only needs to know the import is allowed (as ui/shell's css.d.ts).
declare module '*.css';
