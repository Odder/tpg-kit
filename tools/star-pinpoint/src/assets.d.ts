// A file imported for its URL (the star Worker's `@tpg-kit/sky/data/stars.bin?url`): the site's
// bundler serves it and hands back where; TypeScript only needs to know the import is a string.
declare module '*?url' {
  const url: string;
  export default url;
}
