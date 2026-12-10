// A router around a test's view. The widgets' links are plain <a href>, and it is the router that
// takes their clicks and marks the current one, so a case that links renders inside one: a new
// router each time, on a memory history that starts at "/", with one route that matches every path
// and renders nothing. The view is the router's root layout, as the shell's is.
import { createRouter, memoryHistory } from '@solidjs/router';
import type { JSX } from '@solidjs/web';

const Nothing = () => null;

/** `view`, inside a router of its own at "/". */
export function routed(view: () => JSX.Element): JSX.Element {
  const Router = createRouter({ routes: [{ path: '*', component: Nothing }], history: memoryHistory('/') });
  return <Router>{() => view()}</Router>;
}
