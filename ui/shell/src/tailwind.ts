// @tpg-kit/shell/tailwind: the classes the nav builds from a section's colour, for the site's
// Tailwind. The nav writes them at run time (`bg-${color}`), where Tailwind's scanner can't see
// them, so the site's stylesheet names them (Tailwind 4 reads no safelist from a config):
//
//   @source inline('bg-accent-purple bg-accent-purple/20 …');
//
// navSourceInline(site.nav) writes that line, and a site's test holds its stylesheet to it. It
// imports nothing, so anything can load it without the shell's components. The nav builds its
// classes with navColorClasses, so the two can't drift apart.

/** A section's colour when it gives none: a tokens colour name. */
export const DEFAULT_NAV_COLOR = 'accent-blue';

/** The five classes the nav builds from a section's colour (a tokens colour name such as `accent-purple`). */
export function navColorClasses(color: string = DEFAULT_NAV_COLOR) {
  return {
    /** The active section's link. */
    solid: `bg-${color}`,
    /** The active tab, and the "Classic" button while one of its pages is open. */
    tint: `bg-${color}/20`,
    /** The active page in the phone's drawer. */
    wash: `bg-${color}/15`,
    text: `text-${color}`,
    border: `border-${color}/30`,
  };
}

/** Every class the nav builds for these sections (the site's `nav`), each once, in order. */
export function navSafelist(sections: readonly { color?: string }[]): string[] {
  const out: string[] = [];
  for (const section of sections) for (const cls of Object.values(navColorClasses(section.color))) if (!out.includes(cls)) out.push(cls);
  return out;
}

/** The line that names those classes in a site's stylesheet, for Tailwind to write them. */
export function navSourceInline(sections: readonly { color?: string }[]): string {
  return `@source inline('${navSafelist(sections).join(' ')}');`;
}
