// The mock's network: one fetch that sends each request to the fake that owns its URL (the Worker,
// the bot, the site's Challonge passthrough, the drand relays, a CSV on the web, the trackers sheet
// at the site's trackers sheet URL, the sheets datasets follow and the My Maps maps' KML), after any latency
// and fault the control API has set for its route. A URL nobody owns can't be reached (a TypeError,
// as a browser's fetch rejects). The Worker's own reads (the passthroughs' upstreams, the bot for a
// live round) go through the same faults, so a fault on the bot pauses a board's live round too.

import { DEFAULT_RELAYS } from '@tpg-kit/fairdraw';
import { sheetCsvUrl } from '@tpg-kit/tracker';
import { type BotEnv, matchBot } from './bot';
import { discordApi } from './discord-http';
import type { MockRequest } from './http';
import type { MockState } from './state';
import { challonge, datasetSheet, drandRelay, googleSheets, myMapsKml, officialApi, trackersSheet, webCsv } from './upstreams';
import type { WorkerEnv } from './worker/env';
import { matchWorker, runWorker, withCors } from './worker/index';

/**
 * A fault: any answer (a status, with a body and headers if you like), a network failure, or a
 * 200 whose body isn't JSON.
 */
export type MockFault = { status: number; body?: string | Record<string, unknown> | unknown[]; headers?: Record<string, string> } | 'network' | 'malformed';

/** A request the network saw, and how it ended. */
export interface MockRequestRecord {
  /** Who sent it: the client, or the Worker reading an upstream. */
  from: 'client' | 'worker';
  method: string;
  url: string;
  /** The route it matched (what faults and latency are keyed by), or null when nobody owns the URL. */
  route: string | null;
  /** The status, or what happened instead. */
  outcome: number | 'network' | 'aborted';
  /** A fault answered it. */
  faulted: boolean;
}

export interface NetworkConfig {
  state: () => MockState;
  worker: WorkerEnv;
  bot: BotEnv;
  baseUrl: string;
  botUrl: string;
  challongeBase: string;
  origin: string;
  /** The site's trackers sheet (its link, as the site's config gives it): where Google Sheets serves the mock's. */
  trackersSheet: string;
  /**
   * A real Worker to answer the Worker's routes in the fake's place (the contract subject runs
   * the Worker on this world): the request as a browser sends it, its Origin set. The routes
   * are still named as the fake's are (faults, the record), a fault still answers in its place, and
   * the Worker's own requests come back through `outbound`.
   */
  realWorker?: (request: Request) => Promise<Response>;
}

interface FaultRule {
  route: string;
  fault: MockFault;
  times: number;
}

/** Does a fault or latency rule's key cover a route? Exact, `<service> *`, or `*`. */
function covers(key: string, route: string): boolean {
  if (key === '*' || key === route) return true;
  if (key.endsWith(' *')) {
    const service = key.slice(0, -2);
    if (service === 'worker') return !/^(?:bot|official|sheets|challonge|worldcup|drand|mymaps|discord) /.test(route);
    return route.startsWith(`${service} `);
  }
  return false;
}

const abortError = () => new DOMException('The operation was aborted.', 'AbortError');

/** A base URL as an origin and a path prefix without its trailing slash. */
function prefixOf(base: string): { origin: string; path: string } {
  const url = new URL(base);
  return { origin: url.origin, path: url.pathname.replace(/\/$/, '') };
}

function under(url: URL, base: { origin: string; path: string }): string | null {
  if (url.origin !== base.origin) return null;
  if (base.path && !(url.pathname === base.path || url.pathname.startsWith(`${base.path}/`))) return null;
  return url.pathname.slice(base.path.length) || '/';
}

const RELAY_ORIGINS = new Set(DEFAULT_RELAYS.map((r) => new URL(r).origin));

/** My Maps' KML export, as the tracker import asks it (`?mid=<mid>&forcekml=1`). */
const MY_MAPS_KML = 'https://www.google.com/maps/d/kml';

/** The CSV export the tracker asks for a sheet link (@tpg-kit/tracker's sheetCsvUrl), or null for a link that isn't a sheet's. */
function csvExportOf(sheetUrl: string): URL | null {
  try {
    return new URL(sheetCsvUrl(sheetUrl));
  } catch {
    return null;
  }
}

/** A sheet tab's CSV export (`/spreadsheets/d/<id>/export?format=csv[&gid=<gid>]`) as `<id>/<gid>` (no gid: the first tab, 0), or null. */
function sheetExportKey(url: URL): string | null {
  const id = url.origin === 'https://docs.google.com' ? /^\/spreadsheets\/d\/([^/]+)\/export$/.exec(url.pathname)?.[1] : undefined;
  if (id === undefined || url.searchParams.get('format') !== 'csv') return null;
  return `${id}/${url.searchParams.get('gid') ?? '0'}`;
}

/** Is `url` that export: the same sheet, and the same tab (`gid`, or none)? */
const isExport = (url: URL, of: URL | null): boolean =>
  of !== null && url.origin === of.origin && url.pathname === of.pathname && url.searchParams.get('gid') === of.searchParams.get('gid');

export function createNetwork(config: NetworkConfig) {
  const faults: FaultRule[] = [];
  const latencies: { route: string; ms: number | 'never' }[] = [];
  const log: MockRequestRecord[] = [];
  const worker = prefixOf(config.baseUrl);
  const bot = prefixOf(config.botUrl);
  const challongeBase = new URL(config.challongeBase);
  const challongePrefix = { origin: challongeBase.origin, path: challongeBase.pathname.replace(/\/$/, '') };
  const trackersExport = csvExportOf(config.trackersSheet);

  /** The first fault for a route, used up once. */
  function takeFault(route: string): MockFault | null {
    const i = faults.findIndex((f) => covers(f.route, route));
    if (i < 0) return null;
    const rule = faults[i];
    if (--rule.times <= 0) faults.splice(i, 1);
    return rule.fault;
  }

  function faultAnswer(fault: Exclude<MockFault, 'network'>, method: string): Response {
    if (fault === 'malformed') return new Response(method === 'HEAD' ? null : 'not json{', { status: 200, headers: { 'Content-Type': 'application/json' } });
    const isJson = fault.body !== undefined && typeof fault.body !== 'string';
    const body = fault.body === undefined ? null : typeof fault.body === 'string' ? fault.body : JSON.stringify(fault.body);
    const headers = { ...(isJson ? { 'Content-Type': 'application/json' } : {}), ...fault.headers };
    return new Response(method === 'HEAD' || fault.status === 204 || fault.status === 304 ? null : body, { status: fault.status, headers });
  }

  async function wait(route: string | null, signal: AbortSignal | null | undefined): Promise<void> {
    if (signal?.aborted) throw abortError();
    const rule = route === null ? undefined : [...latencies].reverse().find((l) => covers(l.route, route));
    if (!rule) return;
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        if (timer !== undefined) clearTimeout(timer);
        reject(abortError());
      };
      const timer =
        rule.ms === 'never'
          ? undefined
          : setTimeout(() => {
              signal?.removeEventListener('abort', onAbort);
              resolve();
            }, rule.ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** A fake service's answer for a route, after its latency and fault. */
  async function answer(
    from: MockRequestRecord['from'],
    request: MockRequest,
    route: string,
    run: () => Response | Promise<Response>,
    signal?: AbortSignal | null,
    wrap?: (r: Response) => Response,
  ): Promise<Response> {
    const record: MockRequestRecord = { from, method: request.method, url: request.url.href, route, outcome: 'network', faulted: false };
    log.push(record);
    try {
      await wait(route, signal);
    } catch (error) {
      record.outcome = 'aborted';
      throw error;
    }
    const fault = takeFault(route);
    let response: Response;
    if (fault === 'network') {
      record.faulted = true;
      throw new TypeError('Failed to fetch');
    }
    if (fault) {
      record.faulted = true;
      response = faultAnswer(fault, request.method);
      if (wrap) response = wrap(response);
    } else {
      response = await run();
    }
    if (request.method === 'HEAD' && response.body) response = new Response(null, { status: response.status, headers: response.headers });
    record.outcome = response.status;
    return response;
  }

  /** The Worker's upstream reads: the official API, the sheets, the bot with a game key. */
  const upstreams = {
    official: (path: string) => {
      const url = new URL(`https://travelpicsgame.com/api/v1/${path}`);
      const route = officialApi(config.state(), path);
      return answer('worker', { method: 'GET', url, headers: new Headers({ Accept: 'application/json' }), body: null }, route.id, route.run);
    },
    sheets: (path: string) => {
      const [sheetId, gid] = path.split('/');
      const url = new URL(`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`);
      const route = googleSheets(config.state(), path);
      return answer('worker', { method: 'GET', url, headers: new Headers({ Accept: 'text/csv' }), body: null }, route.id, route.run);
    },
  };
  config.worker.botRead = (path, key) => {
    const url = new URL(`${bot.origin}${bot.path}${path}`);
    const request: MockRequest = { method: 'GET', url, headers: new Headers({ Authorization: `Bearer ${key}`, Accept: 'application/json' }), body: null };
    const route = matchBot(config.bot, request, url.pathname.slice(bot.path.length));
    return answer('worker', request, route.id, route.run);
  };

  /**
   * The requests a real Worker (`realWorker`) makes of its own, answered by this world's fakes
   * through the same faults as the fake Worker's reads: Discord's API (discord-http.ts), the official
   * API and Google Sheets behind the passthroughs, and the bot for a live round. A URL none of them
   * owns can't be reached (a TypeError, as a Worker's fetch rejects).
   */
  async function outbound(input: Request): Promise<Response> {
    const url = new URL(input.url);
    const method = input.method.toUpperCase();
    const body = method === 'GET' || method === 'HEAD' ? null : await input.text();
    const request: MockRequest = { method, url, headers: new Headers(input.headers), body };
    const discord = url.origin === 'https://discord.com' ? discordApi(config.state(), config.worker.random, request) : null;
    if (discord) return answer('worker', request, discord.id, discord.run);
    if (method === 'GET' && url.origin === 'https://travelpicsgame.com' && url.pathname.startsWith('/api/v1/')) {
      return upstreams.official(`${url.pathname.slice('/api/v1/'.length)}${url.search}`);
    }
    const sheet = method === 'GET' ? sheetExportKey(url) : null;
    if (sheet !== null) return upstreams.sheets(sheet);
    const botPath = under(url, bot);
    if (botPath !== null) {
      const route = matchBot(config.bot, request, botPath);
      return answer('worker', request, route.id, route.run);
    }
    log.push({ from: 'worker', method, url: url.href, route: null, outcome: 'network', faulted: false });
    throw new TypeError('Failed to fetch');
  }

  /** The fetch the client gets. */
  async function fetch(input: string, init?: RequestInit): Promise<Response> {
    const url = new URL(input, config.origin);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const body = init?.body === undefined || init.body === null ? null : typeof init.body === 'string' ? init.body : await new Response(init.body).text();
    const request: MockRequest = { method, url, headers, body };
    const signal = init?.signal;

    const workerPath = under(url, worker);
    if (workerPath !== null) {
      // A browser sends the page's origin on a cross-origin request; the Worker reads it.
      if (!headers.has('Origin')) headers.set('Origin', config.origin);
      const routed: MockRequest = { ...request, url: new URL(`${url.origin}${workerPath}${url.search}`) };
      const route = matchWorker(config.worker, routed, upstreams);
      const external = config.realWorker;
      return answer(
        'client',
        request,
        route.id,
        external
          ? () => external(new Request(url.href, { method, headers, body: method === 'GET' || method === 'HEAD' ? null : body }))
          : () => runWorker(config.worker, route, routed),
        signal,
        (r) => withCors(config.worker, r, routed),
      );
    }
    const botPath = under(url, bot);
    if (botPath !== null) {
      const route = matchBot(config.bot, request, botPath);
      return answer('client', request, route.id, route.run, signal);
    }
    const challongePath = under(url, challongePrefix);
    if (challongePath !== null && /^\/[^/]+$/.test(challongePath)) {
      const route = challonge(config.state(), challongePath.slice(1));
      return answer('client', request, route.id, route.run, signal);
    }
    const relay = RELAY_ORIGINS.has(url.origin) ? drandRelay(config.state(), url) : null;
    if (relay) return answer('client', request, relay.id, relay.run, signal);
    const csv = webCsv(config.state(), url);
    if (csv) return answer('client', request, csv.id, csv.run, signal);
    if (isExport(url, trackersExport)) {
      const route = trackersSheet(config.state());
      return answer('client', request, route.id, route.run, signal);
    }
    const sheetKey = sheetExportKey(url);
    if (sheetKey !== null && config.state().datasetSheets.has(sheetKey)) {
      const route = datasetSheet(config.state(), sheetKey);
      return answer('client', request, route.id, route.run, signal);
    }
    if (`${url.origin}${url.pathname}` === MY_MAPS_KML) {
      const route = myMapsKml(config.state(), url.searchParams.get('mid'));
      return answer('client', request, route.id, route.run, signal);
    }

    log.push({ from: 'client', method, url: url.href, route: null, outcome: 'network', faulted: false });
    if (signal?.aborted) throw abortError();
    throw new TypeError('Failed to fetch');
  }

  return {
    fetch,
    outbound,
    fail(route: string, fault: MockFault, times = Number.POSITIVE_INFINITY): void {
      faults.push({ route, fault, times });
    },
    clearFaults(route?: string): void {
      for (let i = faults.length - 1; i >= 0; i--) if (route === undefined || faults[i].route === route) faults.splice(i, 1);
    },
    latency(ms: number | 'never', route = '*'): void {
      latencies.push({ route, ms });
    },
    clearLatency(): void {
      latencies.length = 0;
    },
    requests: (): MockRequestRecord[] => log.map((r) => ({ ...r })),
    clearRequests(): void {
      log.length = 0;
    },
  };
}

export type MockNetwork = ReturnType<typeof createNetwork>;
