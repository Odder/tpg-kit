// What the strategy Worker entry's two test files share: a fresh Worker scope with the entry
// evaluated in it, a case's messages sent as a Worker gets them, and the package's digests, read from
// @tpg-kit/strategy's golden tests' fixtures (the recorded worker's and client's). Each test file
// mocks @tpg-kit/geo-wasm itself (vi.mock is hoisted only in the test file).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WorkerInput, WorkerOutput } from '@tpg-kit/strategy';
import { expect, vi } from 'vitest';
import { configOf, type WorkerCase } from '../../../packages/strategy/src/golden.test-utils';
import { precomputeWorkerInput } from '../../../packages/strategy/src/precompute';

const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '../../../packages/strategy/src');
/** The fixture of one of @tpg-kit/strategy's golden tests (x.golden.test.ts → __fixtures__/x.digests.json). */
export const strategyDigests = (test: string) => JSON.parse(readFileSync(join(PACKAGE, '__fixtures__', `${test}.digests.json`), 'utf8'));

/** The settings precompute sends, as the package's golden tests take them. */
export const DEFAULTS = configOf(
  precomputeWorkerInput({ currentTarget: { lat: 0, lng: 0 }, targetMode: 'point', myGroupId: 'team-a', allGroups: [], seedPool: [], requestId: 1 }),
);

/** A Worker's scope, as the entry uses it. */
export interface Scope {
  onmessage: ((e: { data: WorkerInput }) => void) | null;
  postMessage: (m: WorkerOutput) => void;
  navigator?: { hardwareConcurrency?: number };
}

/** A fresh Worker: the entry evaluated afresh with `self` this scope. */
export async function freshEntry(navigator?: Scope['navigator']): Promise<{ scope: Scope; posts: WorkerOutput[] }> {
  const posts: WorkerOutput[] = [];
  // An EventTarget, as a Worker's scope is: geo-wasm's thread-pool helper listens on `self` as it loads.
  const scope: Scope = Object.assign(
    new EventTarget(),
    { onmessage: null, postMessage: (m: WorkerOutput) => void posts.push(m) },
    navigator ? { navigator } : {},
  );
  vi.stubGlobal('self', scope);
  vi.resetModules();
  await import('./closest/strategy.worker');
  expect(typeof scope.onmessage).toBe('function');
  return { scope, posts };
}

/** Send a case's messages as a Worker gets them: all at once, or each once the last one's reply is out. */
export async function play(scope: Scope, posts: WorkerOutput[], c: WorkerCase): Promise<void> {
  const answered = (id: number) => posts.some((p) => p.requestId === id && (p.type === 'done' || p.type === 'error'));
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 20_000 && !ok(); i++) await new Promise((r) => setTimeout(r, 1));
    expect(ok()).toBe(true);
  };
  if (c.concurrent) {
    for (const m of c.messages) scope.onmessage!({ data: m });
  } else {
    for (const m of c.messages) {
      scope.onmessage!({ data: m });
      await until(() => answered(m.requestId));
    }
  }
  await until(() => c.messages.every((m) => answered(m.requestId)));
}
