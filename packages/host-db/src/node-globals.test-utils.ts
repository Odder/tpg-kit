// The test program has Node's types and no DOM (D20). Node declares BroadcastChannel as a value
// only, so db.test.ts's `new BroadcastChannel(…) as unknown as BroadcastChannel` also needs it as
// a type: Node's own class. Types only; nothing imports this file at run time.
export {};

declare global {
  type BroadcastChannel = import('node:worker_threads').BroadcastChannel;
}
