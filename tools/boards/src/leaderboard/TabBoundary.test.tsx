// A tab's boundary on its own: a stand-in tab that works a board out, or throws the way the board says.
import { render } from '@solidjs/web';
import { createMemo, createSignal, flush } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAB_PROBLEM_ADVICE, TAB_PROBLEM_HEADING, TabBoundary } from './TabBoundary';

interface Board {
  rows: number;
  /** What the tab throws on this board, if anything. */
  fails?: string;
}

function Tab(props: { board: Board }) {
  const rows = createMemo(() => {
    if (props.board.fails) throw new TypeError(props.board.fails);
    return props.board.rows;
  });
  return <p>{rows()} rows</p>;
}

let said: unknown[][] = [];
let box: HTMLElement;
let dispose: () => void = () => {};
beforeEach(() => {
  said = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void said.push(args));
  box = document.createElement('div');
});
afterEach(() => {
  dispose();
  vi.restoreAllMocks();
});

/** The tab under its boundary, on a board that changes as the test says. */
function mount(first: Board) {
  const [board, setBoard] = createSignal(first);
  dispose = render(
    () => (
      <TabBoundary tab="overview">
        <Tab board={board()} />
      </TabBoundary>
    ),
    box,
  );
  flush();
  return (next: Board) => {
    setBoard(next);
    flush();
  };
}

describe('a tab under its boundary', () => {
  it('that can read the board shows it', () => {
    mount({ rows: 3 });
    expect(box.textContent).toBe('3 rows');
    expect(said).toEqual([]);
  });

  it('that throws shows the notice in its place, with no button, and says what was thrown on the console', () => {
    mount({ rows: 3, fails: 'no rows here' });
    expect(box.textContent).toBe(`${TAB_PROBLEM_HEADING}${TAB_PROBLEM_ADVICE}`);
    expect(box.querySelector('[role="alert"]')).not.toBeNull();
    expect(box.querySelector('button')).toBeNull();
    expect(said).toHaveLength(1);
    expect(said[0][0]).toBe("[boards] the overview tab couldn't show this board:");
    expect(String(said[0][1])).toBe('TypeError: no rows here');
  });

  it('on a new board that it fails on the same way: the notice still, and nothing more on the console', () => {
    const next = mount({ rows: 3, fails: 'no rows here' });
    next({ rows: 4, fails: 'no rows here' });
    next({ rows: 5, fails: 'no rows here' });
    expect(box.textContent).toBe(`${TAB_PROBLEM_HEADING}${TAB_PROBLEM_ADVICE}`);
    expect(said).toHaveLength(1);
  });

  it('on a new board that it fails on another way: the notice, and that on the console', () => {
    const next = mount({ rows: 3, fails: 'no rows here' });
    next({ rows: 4, fails: 'no target here' });
    expect(box.textContent).toBe(`${TAB_PROBLEM_HEADING}${TAB_PROBLEM_ADVICE}`);
    expect(said.map((s) => String(s[1]))).toEqual(['TypeError: no rows here', 'TypeError: no target here']);
  });

  it('on a new board it can read: the tab again', () => {
    const next = mount({ rows: 3, fails: 'no rows here' });
    next({ rows: 4 });
    expect(box.textContent).toBe('4 rows');
    expect(said).toHaveLength(1);
  });
});
