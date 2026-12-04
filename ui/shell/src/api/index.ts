// @tpg-kit/shell/api: the site's API client (@tpg-kit/client), the Worker's or the mock's, built
// once at the site install. The widgets' Services.api is this same object (D45). Beside it, the
// site's fetch for the upstreams a page asks itself (the drand relays): the global one on the
// Worker, the mock's network on a mock site. And two more things the install keeps, for a store that
// reads them outside a component, through an entry with no component in it (the host's store):
// the site's servers registry (siteServers, the registry's lookups) and its origin
// (siteOrigin, the main entry's value: what announcements' links start with, D60).

export { siteApi, siteFetch, siteOrigin, siteServers } from './site-api';
