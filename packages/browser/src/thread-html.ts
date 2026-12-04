// The Discord HTML-paste parser (parseThreadHtml, with attachmentKey and nextSkippingChildren). It
// needs a DOM (DOMParser, TreeWalker). The rest of the thread parser is @tpg-kit/import's, whose
// parseThread takes this as its parseHtml option: parseThread(input, { parseHtml: parseThreadHtml }).

import { cleanUsername, type ThreadMessage } from '@tpg-kit/import';

// ─── HTML parsing (Discord web copy) ─────────────────────────

/**
 * Canonical key for a Discord attachment URL: the /attachments/... path.
 * The same attachment shows up multiple times in copied HTML (the link
 * wrapper and the <img> inside it, often on different hosts — cdn vs media —
 * and with different size/signing params), so exact-URL dedupe isn't enough.
 */
function attachmentKey(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/^(?:cdn|media)\.discordapp\.(?:com|net)$/.test(u.hostname)) return null;
    if (!u.pathname.startsWith('/attachments/')) return null;
    return u.pathname;
  } catch {
    return null;
  }
}

/**
 * Parse HTML copied from Discord in a browser. Walks the DOM in order:
 * a username element starts a new message; message-content and attachment
 * elements accumulate into the current one. Grouped messages (consecutive
 * posts by the same user with no repeated header) merge into one entry,
 * which is what we want for scoring anyway.
 */
export function parseThreadHtml(html: string): ThreadMessage[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');

  // No Discord markup at all → caller should fall back to text parsing.
  const usernameEls = doc.querySelectorAll('[class*="username"]');
  if (usernameEls.length === 0) return [];

  const messages: ThreadMessage[] = [];
  let current: ThreadMessage | null = null;
  const bodyParts: string[] = [];
  /** attachment path → index in current.imageUrls, for cross-host dedupe */
  const imageKeys = new Map<string, number>();
  /** Compact mode puts <time> BEFORE the username — hold it for the next message. */
  let pendingTime: string | null = null;

  const flush = () => {
    if (current) {
      current.body = bodyParts.join('\n').trim();
      current.hasImageIndicator = current.imageUrls.length > 0 || /\bImage\b/.test(current.body);
      messages.push(current);
    }
    bodyParts.length = 0;
    imageKeys.clear();
  };

  /** Prefer the <img> src (it's the renderable, signed variant) over link hrefs. */
  const addImage = (url: string, preferred: boolean) => {
    if (!current) return;
    const key = attachmentKey(url);
    if (!key) return;
    const existing = imageKeys.get(key);
    if (existing === undefined) {
      imageKeys.set(key, current.imageUrls.length);
      current.imageUrls.push(url);
    } else if (preferred) {
      current.imageUrls[existing] = url;
    }
  };

  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode() as Element | null;
  while (node) {
    const cls = typeof node.className === 'string' ? node.className : '';

    if (/(?:^|\s|_)username/i.test(cls) && node.textContent?.trim()) {
      flush();
      current = {
        username: cleanUsername(node.textContent.trim()),
        timestamp: pendingTime ?? '',
        body: '',
        imageUrls: [],
        hasImageIndicator: false,
      };
      pendingTime = null;
      // Don't descend into the username element's children.
      node = nextSkippingChildren(walker, node);
      continue;
    }

    if (node.tagName === 'TIME') {
      const dt = node.getAttribute('datetime') ?? node.textContent?.trim() ?? '';
      // Cozy: the time follows its username. Compact: it precedes the NEXT one.
      if (current && !current.timestamp) current.timestamp = dt;
      else pendingTime = dt;
    } else if (current) {
      if (/messageContent/i.test(cls)) {
        const text = node.textContent?.trim();
        if (text) bodyParts.push(text);
        node = nextSkippingChildren(walker, node);
        continue;
      } else if (node.tagName === 'IMG') {
        addImage(node.getAttribute('src') ?? '', true);
      } else if (node.tagName === 'A') {
        addImage(node.getAttribute('href') ?? '', false);
      }
    }

    node = walker.nextNode() as Element | null;
  }
  flush();

  return messages;
}

/** Advance a TreeWalker past the current element's entire subtree. */
function nextSkippingChildren(walker: TreeWalker, node: Element): Element | null {
  let next: Node | null = node.nextElementSibling;
  let parent: Node | null = node;
  while (!next && parent) {
    parent = (parent as Element).parentElement;
    next = parent ? (parent as Element).nextElementSibling : null;
  }
  if (!next) {
    // Exhaust the walker.
    while (walker.nextNode()) {
      /* skip */
    }
    return null;
  }
  walker.currentNode = next;
  return next as Element;
}
