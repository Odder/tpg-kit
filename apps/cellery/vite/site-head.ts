// Writes the site's head into index.html from its config (src/site.meta.ts): the title, the icon, the
// theme colour, the description, the canonical URL, the Open Graph and Twitter cards, the home-screen
// icons and the installed app's metas, with the site's name, texts and origin (D60), and the theme
// colour from the tokens (D38). A crawler doesn't run JS, so every shared link reads these tags.
// index.html keeps the rest of the head (the viewport, the stale-shell rescue, the fonts).

import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import type { HtmlTagDescriptor, Plugin } from 'vite';
import { SITE_META, type SiteMeta } from '../src/site.meta';

const meta = (attrs: Record<string, string>): HtmlTagDescriptor => ({ tag: 'meta', attrs, injectTo: 'head' });
const link = (attrs: Record<string, string>): HtmlTagDescriptor => ({ tag: 'link', attrs, injectTo: 'head' });

/** The head's tags for a site, in the recorded head's order. */
export function headTags(site: SiteMeta = SITE_META): HtmlTagDescriptor[] {
  const title = `${site.name} — ${site.description}`;
  const home = `${site.origin}/`;
  const image = `${site.origin}${site.shareImage.path}`;
  return [
    link({ rel: 'icon', type: 'image/svg+xml', href: site.logo }),
    { tag: 'title', children: title, injectTo: 'head' },
    meta({ name: 'theme-color', content: THEMES[DEFAULT_THEME]['surface-page'] }),
    meta({ name: 'description', content: site.summary }),
    link({ rel: 'canonical', href: home }),
    meta({ property: 'og:type', content: 'website' }),
    meta({ property: 'og:site_name', content: site.name }),
    meta({ property: 'og:title', content: title }),
    meta({ property: 'og:description', content: site.shareSummary }),
    meta({ property: 'og:url', content: home }),
    meta({ property: 'og:image', content: image }),
    meta({ property: 'og:image:width', content: String(site.shareImage.width) }),
    meta({ property: 'og:image:height', content: String(site.shareImage.height) }),
    meta({ property: 'og:image:alt', content: `${site.name} logo` }),
    meta({ property: 'og:locale', content: 'en_US' }),
    meta({ name: 'twitter:card', content: 'summary' }),
    meta({ name: 'twitter:title', content: title }),
    meta({ name: 'twitter:description', content: site.shareSummary }),
    meta({ name: 'twitter:image', content: image }),
    ...site.touchIcons.map((icon) => link({ rel: 'apple-touch-icon', sizes: icon.sizes, href: icon.path })),
    // apple-mobile-web-app-capable is the deprecated spelling; Safari still reads only that one, so
    // both stay until it catches up.
    meta({ name: 'mobile-web-app-capable', content: 'yes' }),
    meta({ name: 'apple-mobile-web-app-capable', content: 'yes' }),
    meta({ name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' }),
    meta({ name: 'apple-mobile-web-app-title', content: site.shortName }),
  ];
}

/** The Vite plugin: index.html gets the site's head, on the dev server and in every build. */
export function siteHead(site: SiteMeta = SITE_META): Plugin {
  return {
    name: 'cellery-site-head',
    transformIndexHtml: { order: 'pre', handler: (html) => ({ html, tags: headTags(site) }) },
  };
}
