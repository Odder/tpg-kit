// What the hash engine has done, for the page's speed readout: running totals
// per thread (each worker keeps its own). A job reads them before and after
// (`since`). Counting costs an add per search node, nothing next to the node.

export interface Work {
  /** Input cells hashed one by one (forward): the field zoomed in, the fudge, a submission. */
  hashed: number;
  /** Branch-and-bound searches (the reverse hash)… */
  searches: number;
  /** …the nodes they visited… */
  nodes: number;
  /** …and the input cells they answered for: what hashing them one by one would have taken. */
  searched: number;
}

export const work: Work = { hashed: 0, searches: 0, nodes: 0, searched: 0 };

export const noWork = (): Work => ({ hashed: 0, searches: 0, nodes: 0, searched: 0 });

/** The work done since `before` (a copy of `work` taken then). */
export const since = (before: Work): Work => ({
  hashed: work.hashed - before.hashed,
  searches: work.searches - before.searches,
  nodes: work.nodes - before.nodes,
  searched: work.searched - before.searched,
});

/** Adds `w` into `into`. */
export function addWork(into: Work, w: Work): void {
  into.hashed += w.hashed;
  into.searches += w.searches;
  into.nodes += w.nodes;
  into.searched += w.searched;
}
