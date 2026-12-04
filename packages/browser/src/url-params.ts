// clearURLParams. The rest of the URL state is @tpg-kit/links'.

/** Strip query params from current URL without reload */
export function clearURLParams(): void {
  const url = new URL(window.location.href);
  url.search = '';
  history.replaceState(null, '', url.toString());
}
