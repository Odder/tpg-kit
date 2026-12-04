// host-db's own db tests (packages/host-db/src/db.test.ts) through the real Solid adapter. In
// host-db they run against solid-double.test-utils.ts, a stand-in for this adapter with no Solid
// in it. Here vi.mock puts ./host-db-tab.test-utils.ts in its place: createHostDbStore over the
// engine, every snapshot frozen. The test file itself is imported as it is, so the assertions
// are host-db's, unchanged, and can't drift from them.
import { describe, expect, it, type RunnerTestSuite, vi } from 'vitest';
import '../../../packages/host-db/src/db.test';
import { openedBy } from './host-db-tab.test-utils';

vi.mock('../../../packages/host-db/src/solid-double.test-utils', () => import('./host-db-tab.test-utils'));

/** The full names of the tests under `suite` ("describe > test", as expect.getState() has them). */
function testNames(suite: Pick<RunnerTestSuite, 'tasks'>, prefix: string[] = []): string[] {
  return suite.tasks.flatMap((task) => (task.type === 'suite' ? testNames(task, [...prefix, task.name]) : [[...prefix, task.name].join(' > ')]));
}

// Registered after db.test.ts's tests (those were registered when it was imported), so it runs
// after them.
describe('the db tests above', () => {
  it('each opened its tabs through the real adapter, not the stand-in', ({ task }) => {
    const dbTests = testNames(task.file).filter((name) => !name.startsWith('the db tests above'));
    expect(dbTests).toHaveLength(20); // db.test.ts's 20 tests
    expect(dbTests.filter((name) => !openedBy.has(name))).toEqual([]);
  });
});
