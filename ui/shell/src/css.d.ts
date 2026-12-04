// A stylesheet imported for its side effect (markdown.ts loads katex's on demand). The site's bundler
// handles the file; TypeScript only needs to know the import is allowed.
declare module '*.css';
