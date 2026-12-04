import type { SiteConfig, ToolManifest } from './types';

/**
 * Declares a tool. It returns what it's given; it's there so the manifest is checked against
 * the contract where it's written. A tool's `src/tool.ts` default-exports the result: one
 * manifest, or a list of them when one package carries several route groups.
 */
export function defineTool(manifest: ToolManifest): ToolManifest;
export function defineTool(manifests: ToolManifest[]): ToolManifest[];
export function defineTool(m: ToolManifest | ToolManifest[]): ToolManifest | ToolManifest[] {
  return m;
}

/** Declares a site. Like defineTool, it only checks types; createSiteRegistry checks the rest. */
export function defineSite(site: SiteConfig): SiteConfig {
  return site;
}
