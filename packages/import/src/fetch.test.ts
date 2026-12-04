// FetchLike is the slice of fetch the importers use. The runtime's own fetch has to fit it as it is,
// with no wrapper, so the app can hand `fetch` straight in.
import { expect, it } from 'vitest';
import type { FetchLike } from './fetch';

it("the runtime's fetch fits FetchLike", () => {
  const f: FetchLike = fetch;
  expect(f).toBe(fetch);
});
