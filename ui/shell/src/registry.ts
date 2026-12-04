// The tool registry: turns the site's manifests into routes, redirects and nav entries, and
// refuses a set of manifests that would route ambiguously. ShellApp builds it at startup, so a
// broken manifest stops the app with a clear message instead of a page that silently loses a
// route. Plain TypeScript (no JSX), so the tests run in vitest's node environment.
//
// Paths are compared the way @solidjs/router (0.15) matches them, not as strings: it compares
// static segments without case, ignores a trailing slash, lets a parameter match any segment
// whatever its name, lets a splat take the rest, and reads an optional parameter (`:id?`) as the
// path both with and without it. So `/a`, `/A` and `/a/` are one path, and so are `/x/:id` and
// `/x/:slug`.
//
// Where two different patterns match one path, the router takes the one with the higher score
// (its scoreRoute: 3 per static segment, 2 per parameter, plus the number of segments, minus one
// for a splat), so `/games/mine` beats `/games/:id`. On an equal score it takes whichever was
// declared first, which would make a page depend on the order of the site's tools: the registry
// refuses that (D47).

import { SHELL_FLAGS } from './flags/shell-flags';
import { type ContributedStorageRule, SHELL_STORAGE_RULES } from './storage-rules';
import type { FlagDefinition, LazyComponent, NavSection, SiteConfig, ToolManifest, ToolRoute, ToolSlots, ToolStatus, UserMenuSlot } from './types';

export interface RegisteredRoute {
  path: string;
  toolId: string;
  /** The route's own title, or else the tool's. */
  title: string;
  component: ToolRoute['component'];
  /** The route's or its tool's: RequireAuth wraps it. */
  requiresAuth: boolean;
  /** A full-bleed page: no nav. */
  standalone: boolean;
  /** Its name for link(), when it has one. */
  name?: string;
  /** The flag that gates its tool, when there is one. */
  flag?: string;
}

export interface RegisteredRedirect {
  from: string;
  to: string;
  toolId: string;
}

export interface NavEntry {
  toolId: string;
  /** The tool's title. */
  title: string;
  description: string;
  /** The listed route (a tool listed as a whole: its first route). */
  path: string;
  status: ToolStatus;
  /** The route's or its tool's: the nav hides the entry when signed out. */
  requiresAuth: boolean;
  /** What the nav shows: the route's `nav.label`, or the tool's title. */
  label: string;
  /** Listed under the section's "Classic" menu. */
  classic: boolean;
  /** The tag beside the label: the route's own, or "Beta" for a beta tool. */
  badge?: string;
  /** The listed route's name, when it has one. */
  routeName?: string;
  /** The flag that gates its tool, when there is one: the nav lists the entry only while it's on. */
  flag?: string;
}

export interface Registry {
  /** Every route of every tool, in tool order. Every status is routed. */
  routes: RegisteredRoute[];
  redirects: RegisteredRedirect[];
  /**
   * Nav entries per section id, in tool order. Only `stable` and `beta` tools with a section
   * (and a route to link to) get them: one per route with a `nav`, or, when no route has one, one
   * for the tool at its first route. `unlisted` and `parked` tools are reachable by URL only.
   */
  nav: Map<string, NavEntry[]>;
}

export interface SiteNavSection extends NavSection {
  entries: NavEntry[];
}

/** A declared flag and who declared it (null: the shell). */
export interface SiteFlag {
  toolId: string | null;
  flag: FlagDefinition;
}

/** The tools' contributions to the shell's surfaces, collected and checked. */
export interface SiteSlots {
  /** At most one per section, shown while that section is active. */
  subNav: { section: string; toolId: string; load: LazyComponent }[];
  userMenu: { toolId: string; slot: UserMenuSlot }[];
  /** At most one per site. */
  shareFallback: { toolId: string; load: NonNullable<ToolSlots['shareFallback']> } | null;
  /** At most one per site: the host's Round page shows it (on localhost). */
  roundAction: { toolId: string; load: NonNullable<ToolSlots['roundAction']> } | null;
}

export interface SiteRegistry extends Omit<Registry, 'nav'> {
  /** The site's nav sections, in the site's order, each with its entries (maybe none). */
  nav: SiteNavSection[];
  /** Every declared flag: the shell's first, then each tool's, in tool order. */
  flags: SiteFlag[];
  /** The tools' Storage tab rules, in tool order (assembleStorageRules adds the shell's and sorts them). */
  storageRules: ContributedStorageRule[];
  slots: SiteSlots;
  /** The tools' start-up hooks, in tool order. */
  starts: { toolId: string; start: () => void | Promise<void> }[];
}

/** Thrown when the manifests conflict. `problems` has one line per conflict. */
export class RegistryError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    const n = problems.length;
    super(`The tool registry has ${n} problem${n === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'RegistryError';
    this.problems = problems;
  }
}

const LISTED: ReadonlySet<ToolStatus> = new Set<ToolStatus>(['stable', 'beta']);

/** The shell's own routes (D47): a tool's route may not take their paths. */
const RESERVED: readonly { path: string; what: string }[] = [
  { path: '/auth/callback', what: "the sign-in's return" },
  { path: '/s/:code', what: 'short links' },
];

const SLOT_KEYS = ['subNav', 'userMenu', 'shareFallback', 'roundAction'] as const;
const USER_MENU_KEYS = ['status', 'links'] as const;
const ROUTE_NAME = /^[a-z][a-z0-9-]*$/;
const FLAG_ID = /^[A-Za-z][A-Za-z0-9]*$/;

const quote = (s: string) => JSON.stringify(s);
const and = (items: string[]) => (items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/**
 * The shapes of the paths the router sends to this pattern: static segments in lower case, `:`
 * for a parameter, `*` for a splat, no trailing slash, and one shape with and one without each
 * optional parameter.
 */
function pathShapes(path: string): string[] {
  let shapes: string[][] = [[]];
  for (const segment of path.split('/').filter(Boolean)) {
    if (segment.startsWith('*')) {
      shapes = shapes.map((s) => [...s, '*']);
      break;
    }
    const param = segment.startsWith(':');
    const shape = param ? ':' : segment.toLowerCase();
    shapes = shapes.flatMap((s) => (param && segment.endsWith('?') ? [s, [...s, shape]] : [[...s, shape]]));
  }
  return [...new Set(shapes.map((s) => `/${s.join('/')}`))];
}

/** Would the router send this concrete path to a route of this shape? */
function matchesShape(shape: string, path: string): boolean {
  const want = shape.split('/').filter(Boolean);
  const have = path
    .split('/')
    .filter(Boolean)
    .map((s) => s.toLowerCase());
  for (let i = 0; i < want.length; i++) {
    if (want[i] === '*') return true;
    if (i >= have.length || (want[i] !== ':' && want[i] !== have[i])) return false;
  }
  return want.length === have.length;
}

/** Is there a path the router would send to both shapes? A splat takes the rest, nothing included. */
function shapesOverlap(a: string, b: string): boolean {
  const x = a.split('/').filter(Boolean);
  const y = b.split('/').filter(Boolean);
  for (let i = 0; ; i++) {
    if (x[i] === '*' || y[i] === '*') return true;
    if (x[i] === undefined || y[i] === undefined) return x[i] === y[i];
    if (x[i] !== ':' && y[i] !== ':' && x[i] !== y[i]) return false;
  }
}

/** One path both overlapping shapes match (a parameter is written `x`). */
function sharedPath(a: string, b: string): string {
  const x = a.split('/').filter(Boolean);
  const y = b.split('/').filter(Boolean);
  const concrete = (segs: string[]) => segs.filter((s) => s !== '*').map((s) => (s === ':' ? 'x' : s));
  const out: string[] = [];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === '*') return `/${[...out, ...concrete(y.slice(i))].join('/')}`;
    if (y[i] === '*') return `/${[...out, ...concrete(x.slice(i))].join('/')}`;
    out.push(x[i] !== ':' ? x[i] : y[i] !== ':' ? y[i] : 'x');
  }
  return `/${out.join('/')}`;
}

/** The router's score for a shape (@solidjs/router 0.15's scoreRoute, on the shape's segments). */
function shapeScore(shape: string): number {
  const segments = shape.split('/').filter(Boolean);
  const splat = segments.at(-1) === '*';
  const fixed = splat ? segments.slice(0, -1) : segments;
  return fixed.reduce((score, segment) => score + (segment === ':' ? 2 : 3), fixed.length - (splat ? 1 : 0));
}

/** Does this path have a parameter (`:id`, `:id?`) or a splat (`*rest`)? */
const hasParams = (path: string) => path.split('/').some((s) => s.startsWith(':') || s.startsWith('*'));

/** A route, or a redirect's source: each claims the paths of its shapes. */
interface Claim {
  kind: 'route' | 'redirect';
  path: string;
  toolId: string;
  shapes: string[];
}
const claimText = (c: { kind: string; path: string; toolId: string }) => `${c.kind} ${quote(c.path)} of tool ${quote(c.toolId)}`;

/** What's wrong with a route's nav entry, or null. */
function navProblem(nav: unknown): string | null {
  if (!isObject(nav)) return 'it must be an object with a label';
  if (!isText(nav.label)) return 'its label must be a non-empty string';
  if (nav.badge !== undefined && typeof nav.badge !== 'string') return 'its badge must be a string';
  if (nav.classic !== undefined && typeof nav.classic !== 'boolean') return 'classic must be true or false';
  return null;
}

/** What's wrong with a flag declaration, or null. */
function flagProblem(flag: unknown): string | null {
  if (!isObject(flag)) return 'it must be an object with an id, a default and a note';
  if (typeof flag.id !== 'string' || !FLAG_ID.test(flag.id)) return `its id ${JSON.stringify(flag.id)} must be letters and digits, starting with a letter`;
  if (typeof flag.default !== 'boolean') return `flag ${quote(flag.id)}'s default must be true or false`;
  if (!isText(flag.note)) return `flag ${quote(flag.id)} needs a note (what it gates, why it's off, what turning it on brings back)`;
  return null;
}

/** What's wrong with a storage rule, or null. */
function storageRuleProblem(rule: unknown): string | null {
  if (!isObject(rule)) return 'it must be an object';
  const id = isText(rule.id) ? rule.id : null;
  const name = id ? `rule ${quote(id)}` : 'a rule';
  if (!id) return 'a rule needs an id';
  if (typeof rule.label !== 'string' || typeof rule.description !== 'string') return `${name} needs a label and a description`;
  if (typeof rule.reclaimable !== 'boolean') return `${name}'s reclaimable must be true or false`;
  if (typeof rule.test !== 'function') return `${name}'s test must be a function`;
  if (typeof rule.order !== 'number' || !Number.isFinite(rule.order)) return `${name}'s order must be a finite number`;
  return null;
}

/** Builds the registry and lists the conflicts, without throwing. */
function build(tools: readonly ToolManifest[]) {
  const problems: string[] = [];

  // Tool ids: each one once.
  const idCount = new Map<string, number>();
  for (const tool of tools) idCount.set(tool.id, (idCount.get(tool.id) ?? 0) + 1);
  for (const [id, n] of idCount) {
    if (n > 1) problems.push(`tool id ${quote(id)} is declared by ${n} tools; ids must be unique`);
  }

  // Every path starts with "/". One that doesn't is reported here and takes no further part.
  const routes: RegisteredRoute[] = [];
  const redirects: RegisteredRedirect[] = [];
  const claims: Claim[] = [];
  const claim = (kind: Claim['kind'], path: string, toolId: string) => {
    if (path.startsWith('/')) claims.push({ kind, path, toolId, shapes: pathShapes(path) });
    else problems.push(`${claimText({ kind, path, toolId })} must start with "/"`);
  };
  for (const tool of tools) {
    for (const route of tool.routes) {
      routes.push({
        path: route.path,
        toolId: tool.id,
        title: route.title ?? tool.title,
        component: route.component,
        requiresAuth: (tool.requiresAuth ?? false) || (route.requiresAuth ?? false),
        standalone: route.standalone ?? false,
        name: route.name,
        flag: tool.flag,
      });
      claim('route', route.path, tool.id);
    }
  }
  // A redirect sends its target as written, so parameters in it would be taken literally: one
  // with a parameter or a splat on either side is refused, and takes no further part.
  const checked: RegisteredRedirect[] = [];
  for (const tool of tools) {
    for (const [from, to] of Object.entries(tool.redirects ?? {})) {
      const redirect = { from, to, toolId: tool.id };
      redirects.push(redirect);
      if (hasParams(from) || hasParams(to)) {
        problems.push(`redirect ${quote(from)} → ${quote(to)} of tool ${quote(tool.id)} has a parameter: param redirects aren't supported yet`);
        continue;
      }
      // The router matches a path, never a query string or a hash, so a source with one would
      // never fire.
      if (/[?#]/.test(from)) {
        problems.push(
          `redirect ${quote(from)} → ${quote(to)} of tool ${quote(tool.id)}: a redirect source can't carry a query or hash (the router matches the path only)`,
        );
        continue;
      }
      // The shell adds the current query string and hash to the target (redirectHref), so a target
      // with its own would come out mangled.
      if (/[?#]/.test(to)) {
        problems.push(`redirect ${quote(from)} → ${quote(to)} of tool ${quote(tool.id)}: redirect targets can't carry a query or hash yet`);
        continue;
      }
      checked.push(redirect);
      claim('redirect', from, tool.id);
      if (!to.startsWith('/')) {
        problems.push(`${claimText({ kind: 'redirect', path: from, toolId: tool.id })} goes to ${quote(to)}, which must start with "/"`);
      }
    }
  }

  // "/" is the shell's own: it goes to the site's home.
  for (const c of claims) {
    if (c.shapes.some((s) => matchesShape(s, '/'))) {
      problems.push(`${claimText(c)} takes "/", which is the shell's own (it goes to the site's home)`);
    }
  }

  // So are /auth/callback and /s/:code (D47): no claim may take their paths, which it would with
  // an overlapping shape whose score is at least theirs.
  for (const reserved of RESERVED) {
    const [own] = pathShapes(reserved.path);
    for (const c of claims) {
      if (c.shapes.some((s) => shapesOverlap(s, own) && shapeScore(s) >= shapeScore(own))) {
        problems.push(`${claimText(c)} would take paths of ${quote(reserved.path)}, which is the shell's own (${reserved.what})`);
      }
    }
  }

  // No path claimed twice, as the router sees paths: two routes, two redirects, or one of each.
  const byShape = new Map<string, Claim[]>();
  for (const c of claims) for (const s of c.shapes) byShape.set(s, [...(byShape.get(s) ?? []), c]);
  const reported = new Set<string>();
  for (const group of byShape.values()) {
    const key = group.map((c) => claims.indexOf(c)).join(',');
    if (group.length < 2 || reported.has(key)) continue;
    reported.add(key);
    const samePath = group.every((c) => c.path === group[0]?.path);
    problems.push(
      `${and(group.map(claimText))} claim the same path` +
        (samePath ? '' : " to the router, which ignores case and a trailing slash and doesn't mind what a parameter is called"),
    );
  }

  // No two claims of different shapes that match one path with the same score (D47): the router
  // would take whichever is declared first. A pair already claiming the same path is reported above.
  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      const a = claims[i];
      const b = claims[j];
      if (!a || !b || a.shapes.some((s) => b.shapes.includes(s))) continue;
      const tie = a.shapes.flatMap((s) => b.shapes.filter((t) => shapesOverlap(s, t) && shapeScore(s) === shapeScore(t)).map((t) => [s, t]))[0];
      if (tie) {
        problems.push(
          `${claimText(a)} and ${claimText(b)} both match ${quote(sharedPath(tie[0] as string, tie[1] as string))} with the same score, so the router would take whichever is declared first`,
        );
      }
    }
  }

  // Every redirect lands on a route, or on "/" (which the shell sends to the site's home).
  const routeShapes = claims.filter((c) => c.kind === 'route').flatMap((c) => c.shapes);
  const isRoute = (path: string) => routeShapes.some((s) => matchesShape(s, path));
  for (const r of checked) {
    if (r.from.startsWith('/') && r.to.startsWith('/') && !isRoute(r.to) && !matchesShape('/', r.to)) {
      problems.push(`redirect ${quote(r.from)} → ${quote(r.to)} of tool ${quote(r.toolId)} lands on no route`);
    }
  }

  // Route names: well formed, and each once within its tool (link('tool:name') addresses them).
  for (const tool of tools) {
    const seen = new Map<string, string>();
    for (const route of tool.routes) {
      if (route.name === undefined) continue;
      if (typeof route.name !== 'string' || !ROUTE_NAME.test(route.name)) {
        problems.push(
          `route ${quote(route.path)} of tool ${quote(tool.id)} is named ${JSON.stringify(route.name)}; a route name is lower-case letters, digits and dashes`,
        );
        continue;
      }
      const first = seen.get(route.name);
      if (first !== undefined) {
        problems.push(
          `tool ${quote(tool.id)} names two routes ${quote(route.name)} (${quote(first)} and ${quote(route.path)}); route names must be unique within a tool`,
        );
      } else seen.set(route.name, route.path);
    }
  }

  // Nav entries, per section: a route's malformed `nav` is reported and not listed.
  const nav = new Map<string, NavEntry[]>();
  for (const tool of tools) {
    const withNav = tool.routes.filter((r) => r.nav !== undefined);
    for (const route of withNav) {
      const why = navProblem(route.nav);
      if (why) problems.push(`route ${quote(route.path)} of tool ${quote(tool.id)} has a malformed nav entry: ${why}`);
      else if (tool.section === undefined) {
        problems.push(`route ${quote(route.path)} of tool ${quote(tool.id)} is listed in the nav, but the tool has no section`);
      }
    }
    if (tool.section === undefined || !LISTED.has(tool.status)) continue;
    const listed = withNav.length
      ? withNav.filter((r) => navProblem(r.nav) === null).map((route) => ({ route, label: route.nav?.label ?? tool.title }))
      : tool.routes.slice(0, 1).map((route) => ({ route, label: tool.title }));
    for (const { route, label } of listed) {
      const badge = route.nav?.badge ?? (tool.status === 'beta' ? 'Beta' : undefined);
      const entry: NavEntry = {
        toolId: tool.id,
        title: tool.title,
        description: tool.description,
        path: route.path,
        status: tool.status,
        requiresAuth: (tool.requiresAuth ?? false) || (route.requiresAuth ?? false),
        label,
        classic: route.nav?.classic ?? tool.classic ?? false,
        ...(badge === undefined ? {} : { badge }),
        ...(route.name === undefined ? {} : { routeName: route.name }),
        ...(tool.flag === undefined ? {} : { flag: tool.flag }),
      };
      nav.set(tool.section, [...(nav.get(tool.section) ?? []), entry]);
    }
  }

  // Flags: the shell's and the tools' declarations, each well formed and each id once; a tool's
  // `flag` names one of them.
  const flags: SiteFlag[] = SHELL_FLAGS.map((flag) => ({ toolId: null, flag }));
  for (const tool of tools) {
    for (const flag of tool.flags ?? []) {
      const why = flagProblem(flag);
      if (why) problems.push(`tool ${quote(tool.id)} declares a malformed flag: ${why}`);
      else flags.push({ toolId: tool.id, flag });
    }
  }
  const declaredBy = new Map<string, string[]>();
  for (const { toolId, flag } of flags) {
    declaredBy.set(flag.id, [...(declaredBy.get(flag.id) ?? []), toolId === null ? 'the shell' : `tool ${quote(toolId)}`]);
  }
  for (const [id, by] of declaredBy) {
    if (by.length > 1) problems.push(`flag ${quote(id)} is declared by ${and(by)}; flag ids must be unique`);
  }
  for (const tool of tools) {
    if (tool.flag !== undefined && !declaredBy.has(tool.flag)) {
      problems.push(
        `tool ${quote(tool.id)} is gated by flag ${quote(tool.flag)}, which nothing declares (declared: ${[...declaredBy.keys()].map(quote).join(', ') || 'none'})`,
      );
    }
  }

  // Storage rules: well formed, and each id once among the shell's and the tools' ("other" is the
  // Storage tab's own: the keys no rule takes).
  const storageRules: ContributedStorageRule[] = [];
  for (const tool of tools) {
    for (const rule of tool.storage ?? []) {
      const why = storageRuleProblem(rule);
      if (why) problems.push(`tool ${quote(tool.id)} has a malformed storage rule: ${why}`);
      else storageRules.push({ toolId: tool.id, rule });
    }
  }
  const ruleOwners = new Map<string, string[]>([['other', ['the Storage tab']]]);
  for (const rule of SHELL_STORAGE_RULES) ruleOwners.set(rule.id, [...(ruleOwners.get(rule.id) ?? []), 'the shell']);
  for (const { toolId, rule } of storageRules) ruleOwners.set(rule.id, [...(ruleOwners.get(rule.id) ?? []), `tool ${quote(toolId)}`]);
  for (const [id, owners] of ruleOwners) {
    if (owners.length > 1) problems.push(`storage rule ${quote(id)} is declared by ${and(owners)}; rule ids must be unique`);
  }

  // Slots: only the four, each the right shape; a userMenu link lands on a route.
  const slots: SiteSlots = { subNav: [], userMenu: [], shareFallback: null, roundAction: null };
  const shareFrom: string[] = [];
  const roundActionFrom: string[] = [];
  const subNavFrom = new Map<string, string[]>();
  for (const tool of tools) {
    if (tool.slots === undefined) continue;
    const bad = (why: string) => problems.push(`tool ${quote(tool.id)} has a malformed slot: ${why}`);
    const s: unknown = tool.slots;
    if (!isObject(s)) {
      bad('slots must be an object');
      continue;
    }
    for (const key of Object.keys(s)) {
      if (!(SLOT_KEYS as readonly string[]).includes(key)) bad(`${quote(key)} is not a slot (the slots are ${and(SLOT_KEYS.map(quote))})`);
    }
    if (s.subNav !== undefined) {
      if (typeof s.subNav !== 'function') bad('subNav must be a function that loads a component');
      else if (tool.section === undefined) bad('subNav needs the tool to have a section (it shows while that section is active)');
      else {
        slots.subNav.push({ section: tool.section, toolId: tool.id, load: s.subNav as LazyComponent });
        subNavFrom.set(tool.section, [...(subNavFrom.get(tool.section) ?? []), tool.id]);
      }
    }
    if (s.shareFallback !== undefined) {
      if (typeof s.shareFallback !== 'function') bad('shareFallback must be a function that loads a component');
      else {
        shareFrom.push(tool.id);
        slots.shareFallback ??= { toolId: tool.id, load: s.shareFallback as NonNullable<ToolSlots['shareFallback']> };
      }
    }
    if (s.roundAction !== undefined) {
      if (typeof s.roundAction !== 'function') bad('roundAction must be a function that loads a component');
      else {
        roundActionFrom.push(tool.id);
        slots.roundAction ??= { toolId: tool.id, load: s.roundAction as NonNullable<ToolSlots['roundAction']> };
      }
    }
    if (s.userMenu !== undefined) {
      const menu: unknown = s.userMenu;
      if (!isObject(menu)) {
        bad('userMenu must be an object');
        continue;
      }
      let ok = true;
      for (const key of Object.keys(menu)) {
        if (!(USER_MENU_KEYS as readonly string[]).includes(key)) {
          bad(`userMenu.${key} isn't part of it (it has ${and(USER_MENU_KEYS.map(quote))})`);
          ok = false;
        }
      }
      if (menu.status !== undefined && typeof menu.status !== 'function') {
        bad('userMenu.status must be a component (a function)');
        ok = false;
      }
      if (menu.links !== undefined) {
        if (!Array.isArray(menu.links)) {
          bad('userMenu.links must be a list');
          ok = false;
        } else {
          menu.links.forEach((link: unknown, i: number) => {
            const at = `userMenu.links[${i}]`;
            if (!isObject(link) || !isText(link.label)) {
              bad(`${at} needs a label`);
              ok = false;
            } else if (typeof link.path !== 'string' || !link.path.startsWith('/')) {
              bad(`${at} goes to ${JSON.stringify(link.path)}, which must start with "/"`);
              ok = false;
            } else if (!isRoute(link.path)) {
              bad(`${at} goes to ${quote(link.path)}, which is no route`);
              ok = false;
            }
          });
        }
      }
      if (ok) slots.userMenu.push({ toolId: tool.id, slot: menu as UserMenuSlot });
    }
  }
  if (shareFrom.length > 1) {
    problems.push(`${and(shareFrom.map((id) => `tool ${quote(id)}`))} each give a shareFallback slot; a site has at most one`);
  }
  if (roundActionFrom.length > 1) {
    problems.push(`${and(roundActionFrom.map((id) => `tool ${quote(id)}`))} each give a roundAction slot; a site has at most one`);
  }
  for (const [section, ids] of subNavFrom) {
    if (ids.length > 1) {
      problems.push(`${and(ids.map((id) => `tool ${quote(id)}`))} each give a subNav slot for section ${quote(section)}; a section has at most one`);
    }
  }

  // Start-up hooks.
  const starts: SiteRegistry['starts'] = [];
  for (const tool of tools) {
    if (tool.start === undefined) continue;
    if (typeof tool.start !== 'function') problems.push(`tool ${quote(tool.id)}'s start must be a function`);
    else starts.push({ toolId: tool.id, start: tool.start });
  }

  const registry: Registry = { routes, redirects, nav };
  return { registry, problems, isRoute, flags, storageRules, slots, starts };
}

/**
 * The routes, redirects and nav entries of these tools. Throws a RegistryError, naming the tool
 * ids involved, on: a duplicate tool id; a path that doesn't start with "/"; a route or redirect
 * that takes "/" (the shell's own) or the paths of /auth/callback or /s/:code; a path claimed twice
 * (two routes, two redirects, or a route and a redirect, compared the way the router matches); two
 * patterns that match one path with the same score; a redirect with a parameter (param redirects
 * aren't supported yet); a redirect source or target with a query or hash; a redirect that lands on
 * no route ("/", the home, is fine); a malformed or duplicate route name; a malformed nav entry, or
 * one on a tool without a section; a malformed or duplicate flag, or a tool gated by an undeclared
 * one; a malformed or duplicate storage rule; a malformed slot, a userMenu link to no route, more
 * than one shareFallback, or more than one subNav in a section; and a start that isn't a function.
 */
export function createRegistry(tools: readonly ToolManifest[]): Registry {
  const { registry, problems } = build(tools);
  if (problems.length) throw new RegistryError(problems);
  return registry;
}

/** What's wrong with the site's backend, or null. */
function backendProblem(backend: unknown): string | null {
  if (!isObject(backend)) return 'it must be an object';
  if (backend.kind === 'mock') return null;
  if (backend.kind !== 'worker') return `its kind must be "worker" or "mock", not ${JSON.stringify(backend.kind)}`;
  if (typeof backend.url !== 'string' || !/^https?:\/\//.test(backend.url) || !URL.canParse(backend.url)) {
    return `its url ${JSON.stringify(backend.url)} must be an absolute http(s) URL`;
  }
  if (!isText(backend.discordClientId)) return 'a worker backend needs a discordClientId';
  return null;
}

/** Is it an http(s) origin as `URL` writes one: a scheme and a host, no path, query, hash or "/" at the end? */
const isOrigin = (value: unknown): boolean => typeof value === 'string' && /^https?:\/\//.test(value) && URL.canParse(value) && new URL(value).origin === value;

/**
 * createRegistry for a site's tools, with the nav in the site's section order. Also throws on a
 * nav section id defined twice, a tool in a section the nav doesn't define, a home that isn't a
 * route, a section's defaultPath or the auth home that isn't a route, a malformed backend, an
 * origin or short-link origin that isn't an http(s) origin (no path, no "/" at the end), and a
 * platform dataUrl that isn't an absolute URL ending in "/". Every problem is reported at once.
 */
export function createSiteRegistry(site: SiteConfig): SiteRegistry {
  const { registry, problems, isRoute, flags, storageRules, slots, starts } = build(site.tools);

  const sectionCount = new Map<string, number>();
  for (const s of site.nav) sectionCount.set(s.id, (sectionCount.get(s.id) ?? 0) + 1);
  for (const [id, n] of sectionCount) {
    if (n > 1) problems.push(`nav section id ${quote(id)} is defined ${n} times; ids must be unique`);
  }

  const defined = sectionCount.size ? [...sectionCount.keys()].map(quote).join(', ') : 'none';
  for (const tool of site.tools) {
    if (tool.section !== undefined && !sectionCount.has(tool.section)) {
      problems.push(`tool ${quote(tool.id)} is in section ${quote(tool.section)}, which the site's nav doesn't define (it has ${defined})`);
    }
  }

  if (!site.home.startsWith('/')) problems.push(`the site's home ${quote(site.home)} must start with "/"`);
  else if (!isRoute(site.home)) problems.push(`the site's home ${quote(site.home)} is no route`);

  // The new fields (D47), each where it's set.
  const mustBeRoute = (what: string, path: unknown) => {
    if (typeof path !== 'string' || !path.startsWith('/')) problems.push(`${what} ${JSON.stringify(path)} must start with "/"`);
    else if (!isRoute(path)) problems.push(`${what} ${quote(path)} is no route`);
  };
  for (const section of site.nav) {
    if (section.defaultPath !== undefined) mustBeRoute(`nav section ${quote(section.id)}'s defaultPath`, section.defaultPath);
  }
  if (site.auth?.home !== undefined) mustBeRoute("the site's auth.home", site.auth.home);
  if (site.backend !== undefined) {
    const why = backendProblem(site.backend);
    if (why) problems.push(`the site's backend is malformed: ${why}`);
  }
  if (site.origin !== undefined && !isOrigin(site.origin)) {
    problems.push(`the site's origin ${JSON.stringify(site.origin)} must be an http(s) origin: a scheme and a host, with no path and no "/" at the end`);
  }
  const shortLinks = site.shortLinks?.origin;
  if (shortLinks !== undefined && !isOrigin(shortLinks)) {
    problems.push(
      `the site's shortLinks.origin ${JSON.stringify(shortLinks)} must be an http(s) origin: a scheme and a host, with no path and no "/" at the end`,
    );
  }
  const dataUrl = site.platform?.dataUrl;
  if (dataUrl !== undefined && (typeof dataUrl !== 'string' || !URL.canParse(dataUrl) || !dataUrl.endsWith('/'))) {
    problems.push(`the site's platform.dataUrl ${JSON.stringify(dataUrl)} must be an absolute URL ending in "/"`);
  }

  if (problems.length) throw new RegistryError(problems);
  return {
    routes: registry.routes,
    redirects: registry.redirects,
    nav: site.nav.map((section) => ({ ...section, entries: registry.nav.get(section.id) ?? [] })),
    flags,
    storageRules,
    slots,
    starts,
  };
}
