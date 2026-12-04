// Links between tools (D11, D47): `link('<tool>:<route name>', params)`, and the shell's
// `toolPath`, the `analysisLinks` choke point over @tpg-kit/links' pure one.
//
// A tool never imports another, so it names the page it links to: the other tool's id and the
// route's `name` in its manifest. link() fills the route's `:params` from `params` and puts the rest
// in the query string. It returns null when the site doesn't ship that tool (a site may leave any
// tool out, so the caller decides what to show instead), and throws on a route name the tool doesn't
// have or a parameter the route needs and wasn't given: those are mistakes in the calling code.

import { toolPath as pureToolPath, type ToolLinkOptions, type ToolShape, type URLState } from '@tpg-kit/links';
import { flagEnabled } from './flags/state';
import { installedSite } from './site';

/** What link() fills a route with: its parameters by name, and the rest for the query string. Null and undefined are left out. */
export type LinkParams = Record<string, string | number | boolean | null | undefined>;

const given = (v: LinkParams[string]): v is string | number | boolean => v !== undefined && v !== null && v !== '';

/**
 * The path of a route of another tool: `link('games:player', { id: 'p-1', season: 2 })` is
 * `/games/players/p-1?season=2` for a route `{ path: '/games/players/:id', name: 'player' }`. `'<tool>'`
 * alone is the tool's first route. Each parameter is URI-encoded; an optional one (`:tab?`) not given
 * is left out, and a splat (`*rest`) takes its value's segments. Null when the site doesn't ship the
 * tool; throws on an unknown route name or a missing parameter. Throws before the site is installed.
 */
export function link(target: string, params: LinkParams = {}): string | null {
  const colon = target.indexOf(':');
  const toolId = colon === -1 ? target : target.slice(0, colon);
  const name = colon === -1 ? undefined : target.slice(colon + 1);
  const tool = installedSite().tools.find((t) => t.id === toolId);
  if (!tool) return null;
  const route = name === undefined ? tool.routes[0] : tool.routes.find((r) => r.name === name);
  if (!route) {
    const names = tool.routes.flatMap((r) => (r.name === undefined ? [] : [JSON.stringify(r.name)]));
    throw new Error(
      name === undefined
        ? `link(${JSON.stringify(target)}): tool ${JSON.stringify(toolId)} has no routes`
        : `link(${JSON.stringify(target)}): tool ${JSON.stringify(toolId)} has no route named ${JSON.stringify(name)} (its names: ${names.join(', ') || 'none'})`,
    );
  }

  const used = new Set<string>();
  const segments: string[] = [];
  for (const segment of route.path.split('/').filter(Boolean)) {
    if (segment.startsWith('*')) {
      const key = segment.slice(1);
      used.add(key);
      const value = params[key];
      if (given(value)) segments.push(...String(value).split('/').filter(Boolean).map(encodeURIComponent));
      break;
    }
    if (!segment.startsWith(':')) {
      segments.push(segment);
      continue;
    }
    const optional = segment.endsWith('?');
    const key = segment.slice(1, optional ? -1 : undefined);
    used.add(key);
    const value = params[key];
    if (given(value)) segments.push(encodeURIComponent(String(value)));
    else if (!optional) throw new Error(`link(${JSON.stringify(target)}): the route ${JSON.stringify(route.path)} needs ${JSON.stringify(key)}`);
  }

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (!used.has(key) && value !== undefined && value !== null) query.append(key, String(value));
  const search = query.toString();
  return `/${segments.join('/')}${search ? `?${search}` : ''}`;
}

/** Where generated links open: the `analysisLinks` flag (reactive), for @tpg-kit/links' toolPath and its deep links. */
export function toolLinkOptions(): ToolLinkOptions {
  return { analysisLinks: flagEnabled('analysisLinks') };
}

/**
 * Where a GENERATED "open this in the tool" link points: the
 * classic page while `analysisLinks` is off, /analysis/proximity with it on. Reactive.
 */
export function toolPath(state: URLState, shape: ToolShape): string {
  return pureToolPath(state, shape, toolLinkOptions());
}

export type { ToolLinkOptions, ToolShape };
