// The packages, as astro.config.mjs reads them (src/packages.mjs), for the architecture page's map.
declare module 'virtual:tpg-kit-packages' {
  const packages: Pick<import('./packages.mjs').Package, 'folder' | 'description' | 'dependencies' | 'depth' | 'github' | 'layer'>[];
  export default packages;
}
