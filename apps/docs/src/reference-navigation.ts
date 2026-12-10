// Starlight route middleware: reshapes the Reference sidebar (made from the folders TypeDoc writes) so each package
// reads the same way. Its index page is "Overview", then its functions, classes, types and interfaces (one group),
// enums and constants; a package with more than one entry point has a group for each of the others, labelled by its
// import path (`@tpg-kit/browser/storage`) and shaped the same way.
//
// Only the package the page is in shows its pages: the others are each one link, to their overview. Every page carries
// the whole sidebar, and the whole reference's is some 2,500 links: with every package's pages in it, each page was
// over half a megabyte of HTML, and the site 1.4 GB.

import { defineRouteMiddleware, type StarlightRouteData } from '@astrojs/starlight/route-data';

type Entry = StarlightRouteData['sidebar'][number];
type Group = Extract<Entry, { type: 'group' }>;

// by their labels here: TypeDoc's folders are named `enumerations` and `variables` (relabelled below)
const order = ['overview', 'functions', 'classes', 'types & interfaces', 'enumerations', 'constants & variables'];

/** An entry point's index page: TypeDoc titles it with the import path. */
const isIndex = (entry: Entry) => entry.type === 'link' && entry.label.startsWith('@tpg-kit/');

/** Is this page in the entry, or the group? */
const holdsCurrent = (entry: Entry): boolean => (entry.type === 'link' ? entry.isCurrent : entry.entries.some(holdsCurrent));

function optimisePackage(entries: Entry[]): Entry[] {
  const types: Entry[] = [];
  const result: Entry[] = [];

  for (const entry of entries) {
    const label = entry.label.toLowerCase();

    if (entry.type === 'link') {
      if (isIndex(entry) || label === 'overview') {
        result.push({
          ...entry,
          label: 'Overview',
        });
      } else {
        result.push(entry);
      }

      continue;
    }

    // another entry point of the package: its folder, labelled by its import path
    const index = entry.entries.find(isIndex);
    if (index) {
      result.push({ ...entry, collapsed: true, label: index.label, entries: optimisePackage(entry.entries) });
      continue;
    }

    if (['interfaces', 'type-aliases', 'type aliases'].includes(label)) {
      types.push(...entry.entries);
      continue;
    }

    result.push({
      ...entry,
      collapsed: true,
      label: label === 'variables' ? 'Constants & variables' : entry.label,
    });
  }

  if (types.length) {
    result.push({
      type: 'group',
      label: 'Types & interfaces',
      collapsed: true,
      entries: types.sort((a, b) => a.label.localeCompare(b.label)),
      // a group's badge is required, if empty
      badge: undefined,
    });
  }

  const rank = (entry: Entry) => {
    const index = order.indexOf(entry.label.toLowerCase());

    return index === -1 ? order.length : index;
  };

  return result.sort((a, b) => rank(a) - rank(b));
}

export const onRequest = defineRouteMiddleware(({ locals }) => {
  const reference = locals.starlightRoute.sidebar.find(
    (entry): entry is Group => entry.type === 'group' && ['Reference', 'API Reference'].includes(entry.label),
  );

  if (!reference) return;

  reference.entries = reference.entries.map((pkg) => {
    if (pkg.type !== 'group') return pkg;

    const entries = optimisePackage(pkg.entries);
    const overview = entries.find((entry) => entry.type === 'link' && entry.label === 'Overview');
    if (overview && !holdsCurrent(pkg)) return { ...overview, label: pkg.label };

    return {
      ...pkg,
      collapsed: true,
      entries,
    };
  });
});
