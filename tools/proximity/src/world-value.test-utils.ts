// A value of a test world (the fake settings a case's page reads): plain, so it is current as soon
// as it's set, with a counter that tells Solid it changed, as @tpg-kit/widgets' mock keeps its world.
// A case installs its world while its view is being set up, under Solid's owner, so the counter takes
// a write from anywhere (`ownedWrite`): it is this fake's own state over values outside Solid.
import { createSignal } from 'solid-js';

export function worldValue<T>(initial: T): [get: () => T, set: (next: T | ((prev: T) => T)) => void] {
  let now = initial;
  const [changes, setChanges] = createSignal(0, { ownedWrite: true });
  return [
    () => {
      changes();
      return now;
    },
    (next) => {
      now = typeof next === 'function' ? (next as (prev: T) => T)(now) : next;
      setChanges((n) => n + 1);
    },
  ];
}
