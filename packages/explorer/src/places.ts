// Countries for the Explorer: which country every map location and every
// round's target sits in. The boundary lookup is injected (the app passes the
// WASM one), and runs in chunks with a yield between them so a 60k-location
// dataset never freezes the page.
//
// The boundaries are simplified, so a beach, a harbour or an inlet can fall
// just outside every country. Those spots look around themselves at growing
// distances and take the country they find nearest; a spot out at sea stays
// nowhere.

import type { Table } from './table';

/** What tagPlaces reads of an AbortSignal (a DOM AbortSignal is one): core has no DOM types. */
type AbortSignal = { readonly aborted: boolean };
/** The runtime's DOMException (browsers, Workers, Node 17+, Deno), which core's types leave out. */
declare const DOMException: new (message?: string, name?: string) => Error;

export interface Places {
  /** ISO alpha-2 codes; a country's id is its position here. */
  codes: string[];
  /** Country names, parallel to codes. */
  names: string[];
  /** Country per location, -1 for the sea or an unknown spot. */
  loc: Int16Array;
  /** Country per round's target, -1 when there's no target or no country. */
  target: Int16Array;
}

export interface Country {
  code: string;
  name: string;
}

/** The country of each coordinate in a batch, null where there's none. */
export type CountryLookup = (coords: { lat: number; lng: number }[]) => (Country | null)[];

export interface TagOptions {
  chunk?: number;
  signal?: AbortSignal;
  /** Let the page breathe between chunks. */
  pause?: () => Promise<void>;
  /** How far (km) a spot outside every country looks for the nearest one, step by step; [] turns it off. */
  nearKm?: number[];
}

/** Close enough to be the coast the boundaries cut off, not across a sea. */
export const NEAR_KM = [1, 3, 8, 20];
/** Directions looked in at each distance. */
const BEARINGS = 8;
const KM_PER_DEG = 111.32;

const nextTick = () => new Promise<void>((r) => setTimeout(r, 0));

export async function tagPlaces(t: Table, lookup: CountryLookup, opts: TagOptions = {}): Promise<Places> {
  const chunk = opts.chunk ?? 4000;
  const pause = opts.pause ?? nextTick;
  const nearKm = opts.nearKm ?? NEAR_KM;
  const codes: string[] = [];
  const names: string[] = [];
  const idOf = new Map<string, number>();
  const id = (c: Country | null): number => {
    if (!c?.code) return -1;
    let k = idOf.get(c.code);
    if (k === undefined) {
      k = codes.length;
      idOf.set(c.code, k);
      codes.push(c.code);
      names.push(c.name || c.code);
    }
    return k;
  };
  const check = () => {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  };

  /** Countries for a list of coordinates, in chunks. */
  const lookUp = async (coords: { lat: number; lng: number }[]): Promise<Int16Array> => {
    const out = new Int16Array(coords.length).fill(-1);
    for (let a = 0; a < coords.length; a += chunk) {
      check();
      const found = lookup(coords.slice(a, a + chunk));
      for (let k = 0; k < found.length; k++) out[a + k] = id(found[k] ?? null);
      await pause();
    }
    return out;
  };

  /** Fill the -1s in `into` with the nearest country around each of `coords`, where there is one. */
  const nearest = async (coords: { lat: number; lng: number }[], into: Int16Array) => {
    let left = [...into.keys()].filter((i) => into[i] < 0);
    for (const km of nearKm) {
      if (!left.length) break;
      const probes: { lat: number; lng: number }[] = [];
      for (const i of left) {
        const { lat, lng } = coords[i];
        const dLat = km / KM_PER_DEG;
        const dLng = dLat / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
        for (let b = 0; b < BEARINGS; b++) {
          const a = (2 * Math.PI * b) / BEARINGS;
          const la = Math.max(-89.9, Math.min(89.9, lat + dLat * Math.cos(a)));
          const ln = ((((lng + dLng * Math.sin(a) + 180) % 360) + 360) % 360) - 180;
          probes.push({ lat: la, lng: ln });
        }
      }
      const found = await lookUp(probes);
      const still: number[] = [];
      left.forEach((i, k) => {
        // The country most of the directions reach; the first one found on a tie.
        const votes = new Map<number, number>();
        let best = -1,
          most = 0;
        for (let b = 0; b < BEARINGS; b++) {
          const c = found[k * BEARINGS + b];
          if (c < 0) continue;
          const v = (votes.get(c) ?? 0) + 1;
          votes.set(c, v);
          if (v > most) {
            most = v;
            best = c;
          }
        }
        if (best >= 0) into[i] = best;
        else still.push(i);
      });
      left = still;
    }
  };

  const locCoords = Array.from({ length: t.nLoc }, (_, l) => ({ lat: t.locLat[l], lng: t.locLng[l] }));
  const loc = await lookUp(locCoords);
  await nearest(locCoords, loc);

  const target = new Int16Array(t.rounds.length).fill(-1);
  const withTarget = t.rounds.map((r, i) => (r.target ? i : -1)).filter((i) => i >= 0);
  const targetCoords = withTarget.map((r) => t.rounds[r].target!);
  const found = await lookUp(targetCoords);
  await nearest(targetCoords, found);
  withTarget.forEach((r, k) => {
    target[r] = found[k];
  });

  return { codes, names, loc, target };
}
