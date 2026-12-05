// What a source file refers to, read from the file as written (before any transform), for the
// private-code guard in private-tools.ts. Each reference has a kind, which says how to find it:
//
//   module  an import: `import … from`, `export … from`, `import()`, `require()`,
//           `import x = require()`, an `import('…')` type. Found the way Vite resolves imports.
//   url     a file that's referred to without being imported: `new URL('…', import.meta.url)` in
//           JS/TS; `url()`, `image-set()` and `@import` in CSS; `src`, `href`, `srcset`,
//           `poster`, `data` (and `content` on `<meta>`) in HTML. A path: from the file (`./`,
//           `../`), from the root (`/`), or else (bare) from the file first and then as a package,
//           the way Vite's CSS and asset resolvers try it (preferRelative).
//   glob    an `import.meta.glob` pattern, or the fixed start of a
//           `new URL(\`…${x}…\`, import.meta.url)` template. Only its fixed start counts.
//
// Comments don't count; dead code does. JS/TS is read from TypeScript's syntax tree, CSS by
// postcss and postcss-value-parser, HTML with regular expressions (its inline styles and scripts
// then go through the CSS and JS readers).

import postcss from 'postcss';
import valueParser from 'postcss-value-parser';
import type * as TS from 'typescript-api';

export type ReferenceKind = 'module' | 'url' | 'glob';

export interface Reference {
  kind: ReferenceKind;
  spec: string;
  /** A CSS `@import`: the imported file is read too, because Vite inlines it unseen. */
  pulledIn?: boolean;
}

/** Every reference in a JS or TS source. `kind` picks the syntax when the name can't. */
export function scriptReferences(ts: typeof TS, fileName: string, code: string, kind?: TS.ScriptKind): Reference[] {
  const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, false, kind);
  const literal = (node: TS.Node | undefined) => (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined);
  const isImportMeta = (node: TS.Node): boolean => ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword && node.name.text === 'meta';
  const found: Reference[] = [];
  const add = (kind: ReferenceKind, spec: string | undefined) => {
    if (spec !== undefined) found.push({ kind, spec });
  };
  const visit = (node: TS.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      add('module', literal(node.moduleSpecifier));
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add('module', literal(node.moduleReference.expression));
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add('module', literal(node.argument.literal));
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) {
        add('module', literal(node.arguments[0]));
      } else if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'glob' && isImportMeta(callee.expression)) {
        // import.meta.glob('…') or import.meta.glob(['…', '!…'])
        const first = node.arguments[0];
        const patterns = first && ts.isArrayLiteralExpression(first) ? [...first.elements] : [first];
        for (const p of patterns) {
          const pattern = literal(p);
          if (pattern !== undefined && !pattern.startsWith('!')) add('glob', pattern);
        }
      }
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL' && node.arguments && node.arguments.length >= 2) {
      // new URL('…', import.meta.url), which Vite turns into an asset (or a worker)
      const base = node.arguments[1];
      if (base && ts.isPropertyAccessExpression(base) && base.name.text === 'url' && isImportMeta(base.expression)) {
        const first = node.arguments[0];
        if (first && ts.isTemplateExpression(first)) add('glob', `${first.head.text}*`);
        else add('url', literal(first));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** A CSS string or url() the way the browser reads it: escapes such as `\61` or `\"` undone. */
function unescapeCss(raw: string): string {
  return raw.replace(/\\(?:([0-9a-fA-F]{1,6})[ \t\n\r\f]?|([\s\S]))/g, (_m, hex: string | undefined, ch: string) => {
    if (hex) {
      const code = Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
    }
    return ch === '\n' ? '' : ch;
  });
}

/** A CSS path as written (what Vite resolves) and as the browser reads it, when that differs. */
const specs = (raw: string, pulledIn = false): Reference[] =>
  [...new Set([raw.trim(), unescapeCss(raw).trim()])].filter(Boolean).map((spec) => ({ kind: 'url', spec, pulledIn }));

// The patterns Vite 8.4.0 rewrites CSS urls with (its css plugin's cssUrlRE and cssImageSetRE,
// and parseSrcset's imageCandidateRegex). Vite runs them over each declaration's value as postcss
// gives it, comments gone but strings kept, so a `url(…)` inside a string is a real load for Vite.
const VITE_CSS_URL = /(?<!@import\s+)(?<=^|[^\w\-\u0080-\uffff])url\((\s*('[^']+'|"[^"]+")\s*|(?:\\.|[^'")\\])+)\)/g;
const VITE_IMAGE_SET = /(?<=image-set\()((?:[\w-]{1,256}\([^)]*\)|[^)])*)(?=\))/g;
const VITE_IMAGE_CANDIDATE = /(?:^|\s|(?<=,))(?<url>[\w-]+\([^)]*\)|"[^"]*"|'[^']*'|[^,]\S*[^,])\s*(?:\s(?<descriptor>[\w.][^,]+))?(?:,|$)/g;
const unquote = (s: string) => (/^(["'])[\s\S]*\1$/.test(s) ? s.slice(1, -1) : s);

/** What Vite itself will rewrite in a declaration's value: its url() and image-set() patterns. */
function viteValueReferences(value: string): Reference[] {
  const found: Reference[] = [];
  for (const m of value.matchAll(VITE_CSS_URL)) found.push(...specs(unquote((m[1] ?? '').trim())));
  for (const m of value.matchAll(VITE_IMAGE_SET)) {
    const srcset = (m[1] ?? '').trim().replace(/\s+/g, ' ');
    for (const c of srcset.matchAll(VITE_IMAGE_CANDIDATE)) {
      const url = c.groups?.url?.trim() ?? '';
      // A url() candidate is matched by VITE_CSS_URL above; other functions aren't files.
      if (url && !/^[\w-]+\(/.test(url)) found.push(...specs(unquote(url)));
    }
  }
  return found;
}

/** The file references in a CSS value: url(), and the strings in image-set(). */
function valueReferences(value: string, pulledIn = false): Reference[] {
  const found: Reference[] = [];
  valueParser(value).walk((node) => {
    if (node.type !== 'function') return;
    const name = node.value.toLowerCase();
    if (name === 'url') {
      // url(x) holds one word, url("x") one string (and maybe spaces around it).
      const inner = node.nodes.find((n) => n.type === 'string' || n.type === 'word');
      if (inner) found.push(...specs(inner.value, pulledIn));
      return false;
    }
    if (name === 'image-set' || name.endsWith('-image-set')) {
      for (const n of node.nodes) if (n.type === 'string') found.push(...specs(n.value, pulledIn));
    }
    return undefined;
  });
  return found;
}

/**
 * Every file reference in a CSS source, read by postcss (the same version Vite's CSS pipeline
 * runs), so a comment can't hide one and a string can't fake an @import: `@import` (a string or a
 * url(), and the file it pulls in is read too), url() anywhere else, and the strings in
 * image-set(). Each declaration counts both the way a browser reads it and the way Vite rewrites
 * it (Vite's own patterns, which see a url() inside a string too). Escapes count both ways.
 * Throws when the source isn't CSS postcss can parse.
 *
 * CSS modules' `composes: … from` and `@value … from` aren't read: public code may not use CSS
 * modules (D25, refused in private-tools.ts), and outside a `.module.*` file they're inert.
 */
export function cssReferences(code: string): Reference[] {
  const root = postcss.parse(code);
  const found: Reference[] = [];
  root.walkAtRules((rule) => {
    if (rule.name.toLowerCase() === 'import') {
      const first = valueParser(rule.params).nodes.find((n) => n.type !== 'space' && n.type !== 'comment');
      if (first?.type === 'string') found.push(...specs(first.value, true));
      else if (first?.type === 'function' && first.value.toLowerCase() === 'url') {
        found.push(...valueReferences(valueParser.stringify(first), true));
      }
    } else {
      found.push(...valueReferences(rule.params));
    }
  });
  root.walkDecls((decl) => {
    // How a browser reads the value, and what Vite will rewrite in it: both count.
    found.push(...valueReferences(decl.value), ...viteValueReferences(decl.value));
  });
  return found;
}

/** An HTML source's file references, and its inline scripts and styles (read as JS and CSS). */
export function htmlReferences(code: string): { refs: Reference[]; scripts: string[]; styles: string[] } {
  let html = code.replace(/<!--[\s\S]*?-->/g, ' ');
  const scripts: string[] = [];
  const styles: string[] = [];
  const refs: Reference[] = [];
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (_m, attrs: string, body: string) => {
    if (body.trim()) scripts.push(body);
    return `<script${attrs}>`; // keep the tag, so its src is read below
  });
  html = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_m, body: string) => {
    styles.push(body);
    return ' ';
  });
  for (const tag of html.matchAll(/<([a-z][\w:-]*)\b([^>]*)>/gi)) {
    const name = (tag[1] ?? '').toLowerCase();
    for (const a of (tag[2] ?? '').matchAll(/([^\s"'=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
      const attr = (a[1] ?? '').toLowerCase();
      const value = (a[2] ?? a[3] ?? a[4] ?? '').trim();
      if (!value) continue;
      if (['src', 'href', 'xlink:href', 'poster', 'data'].includes(attr)) {
        refs.push({ kind: 'url', spec: value });
      } else if (attr === 'srcset' || attr === 'imagesrcset') {
        for (const candidate of value.split(',')) {
          const url = candidate.trim().split(/\s+/)[0];
          if (url) refs.push({ kind: 'url', spec: url });
        }
      } else if (attr === 'content' && name === 'meta' && /^(?:\.{1,2})?\//.test(value)) {
        refs.push({ kind: 'url', spec: value });
      } else if (attr === 'style') {
        styles.push(`*{${value}}`); // declarations: read as one rule's
      }
    }
  }
  return { refs, scripts, styles };
}

/** A glob pattern's fixed start, up to its last `/` before the first special character. */
export function globBase(pattern: string): string {
  const special = pattern.search(/[*?[\]{}()!+@]/);
  const fixed = special === -1 ? pattern : pattern.slice(0, special);
  return fixed.slice(0, fixed.lastIndexOf('/') + 1);
}
