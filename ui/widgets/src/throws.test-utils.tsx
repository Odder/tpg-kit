// For a test that mounts something to see it throw. A throw out of a bare render is an error nobody
// caught: Solid 2 reports it and stops every update after it (REACTIVITY_HALTED), for the rest of
// the file. So the view mounts under an <Errored>, which is how a page catches one, and what the
// boundary caught is thrown on to the test.
import { type JSX, render } from '@solidjs/web';
import { Errored } from 'solid-js';

/** A function that mounts `view` under an error boundary, and throws what the boundary caught. */
export const mounting = (view: () => JSX.Element) => () => {
  let caught: { error: unknown } | null = null;
  const dispose = render(
    () => (
      <Errored
        fallback={(error) => {
          caught = { error: error() };
          return null;
        }}
      >
        {view()}
      </Errored>
    ),
    document.createElement('div'),
  );
  dispose();
  if (caught) throw (caught as { error: unknown }).error;
};
