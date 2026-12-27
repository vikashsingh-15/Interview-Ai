// Allowlist sanitizer for rich-text notes. Notes can be pasted from any page,
// so everything stored or returned is reduced to a small set of safe tags and
// attributes. Scripts, event handlers, styles and remote embeds are removed.

const ALLOWED_TAGS = new Set([
  'p', 'br', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'mark', 'sub', 'sup',
  'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr', 'a',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
]);

const VOID_TAGS = new Set(['br', 'hr']);

// Tags whose inner text must not be copied into the note as visible text.
const DROP_CONTENT_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template',
  'noscript', 'textarea', 'title', 'head', 'meta', 'link', 'form', 'input',
  'button', 'select', 'option', 'video', 'audio', 'canvas', 'frame', 'frameset',
]);

const TOKEN_PATTERN = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;

function escapeText(value: string): string {
  return value.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function parseAttributes(source: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) {
    attrs.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function cleanHref(value: string): string | undefined {
  const trimmed = value.trim();
  if (!/^(https?:|mailto:)/i.test(trimmed)) return undefined;
  return trimmed.slice(0, 2000);
}

function cleanTagAttributes(tag: string, rawAttrs: string): string {
  const attrs = parseAttributes(rawAttrs);
  const parts: string[] = [];
  if (tag === 'a') {
    const href = cleanHref(attrs.get('href') || '');
    if (href) {
      parts.push(`href="${escapeAttribute(href)}"`);
      parts.push('target="_blank"');
      parts.push('rel="noopener noreferrer"');
    }
    const title = attrs.get('title');
    if (title) parts.push(`title="${escapeAttribute(title.slice(0, 300))}"`);
  } else if (tag === 'code' || tag === 'pre') {
    const className = (attrs.get('class') || '').trim();
    if (/^language-[a-z0-9-]+$/i.test(className)) parts.push(`class="${escapeAttribute(className)}"`);
  } else if (tag === 'td' || tag === 'th') {
    for (const name of ['colspan', 'rowspan']) {
      const value = (attrs.get(name) || '').trim();
      if (/^\d{1,2}$/.test(value) && Number(value) >= 1) parts.push(`${name}="${value}"`);
    }
    if (tag === 'th') {
      const scope = (attrs.get('scope') || '').trim().toLowerCase();
      if (scope === 'row' || scope === 'col' || scope === 'rowgroup' || scope === 'colgroup') {
        parts.push(`scope="${scope}"`);
      }
    }
  } else if (tag === 'ol') {
    const start = (attrs.get('start') || '').trim();
    if (/^\d{1,5}$/.test(start)) parts.push(`start="${start}"`);
  }
  return parts.length ? ` ${parts.join(' ')}` : '';
}

/** Reduce arbitrary rich-text HTML to the safe subset supported by notes. */
export function sanitizeRichHtml(input: string): string {
  if (!input) return '';
  const html = String(input).slice(0, 500000);
  let output = '';
  let cursor = 0;
  let dropTag = '';
  let dropDepth = 0;
  const openTags: string[] = [];

  const closeOpen = (tag: string) => {
    const index = openTags.lastIndexOf(tag);
    if (index === -1) return;
    while (openTags.length > index) output += `</${openTags.pop()}>`;
  };

  TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_PATTERN.exec(html))) {
    if (dropDepth === 0 && match.index > cursor) {
      output += escapeText(html.slice(cursor, match.index));
    }
    cursor = match.index + match[0].length;
    const token = match[0];
    if (token.startsWith('<!--')) continue;

    const isClosing = token.startsWith('</');
    const tag = (match[1] || '').toLowerCase();
    const rawAttrs = match[2] || '';

    if (dropTag) {
      if (tag === dropTag) {
        if (isClosing) dropDepth -= 1;
        else if (!token.endsWith('/>')) dropDepth += 1;
        if (dropDepth <= 0) { dropTag = ''; dropDepth = 0; }
      }
      continue;
    }

    if (DROP_CONTENT_TAGS.has(tag)) {
      if (!isClosing && !token.endsWith('/>')) {
        dropTag = tag;
        dropDepth = 1;
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) continue;

    if (VOID_TAGS.has(tag)) {
      if (!isClosing) output += `<${tag}>`;
      continue;
    }

    if (isClosing) {
      closeOpen(tag);
      continue;
    }

    if (tag === 'a') closeOpen('a');
    output += `<${tag}${cleanTagAttributes(tag, rawAttrs)}>`;
    openTags.push(tag);
  }

  if (dropDepth === 0 && cursor < html.length) output += escapeText(html.slice(cursor));
  while (openTags.length) output += `</${openTags.pop()}>`;
  return output;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

/** Plain text used for note search and as an accessible fallback. */
export function htmlToText(html: string): string {
  if (!html) return '';
  return decodeEntities(
    html
      .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/\s*(p|div|li|tr|h[1-6]|blockquote|pre)\s*>/gi, '\n')
      .replace(/<\/\s*(td|th)\s*>/gi, ' ')
      .replace(/<[^>]*>/g, '')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 500000);
}

const SECTION_FIELDS = ['direct', 'questionFocus', 'why', 'how', 'example', 'tradeOff', 'summary'];
const DETAIL_TEXT_FIELDS = ['overview', 'algorithmOrApproach', 'complexity', 'codeSketch', 'whyItMatters', 'summary'];
const DETAIL_LIST_FIELDS = ['keyPoints', 'edgeCases', 'commonMistakes', 'followUpQuestions'];
const EXTRA_FIELDS = ['legacyAnswer', 'description', 'starterCode', 'complexityTime', 'complexitySpace', 'solutionCode'];

function cleanString(value: unknown, max = 20000): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.slice(0, max);
}

function cleanStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((item): item is string => typeof item === 'string')
    .slice(0, 60)
    .map((item) => item.slice(0, 4000));
}

/**
 * Keep only the known answer shape when an answer snapshot is attached to a
 * saved question. Unknown keys are dropped instead of storing arbitrary data.
 */
export function sanitizeAnswer(input: unknown): Record<string, unknown> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const raw = input as Record<string, unknown>;
  const output: Record<string, unknown> = {};

  for (const field of EXTRA_FIELDS) {
    const value = cleanString(raw[field], 50000);
    if (value !== undefined) output[field] = value;
  }

  if (raw.sections && typeof raw.sections === 'object' && !Array.isArray(raw.sections)) {
    const source = raw.sections as Record<string, unknown>;
    const sections: Record<string, string> = {};
    for (const field of SECTION_FIELDS) {
      const value = cleanString(source[field]);
      if (value !== undefined) sections[field] = value;
    }
    if (Object.keys(sections).length) output.sections = sections;
  }

  if (raw.detailed && typeof raw.detailed === 'object' && !Array.isArray(raw.detailed)) {
    const source = raw.detailed as Record<string, unknown>;
    const detailed: Record<string, unknown> = {};
    for (const field of DETAIL_TEXT_FIELDS) {
      const value = cleanString(source[field]);
      if (value !== undefined) detailed[field] = value;
    }
    for (const field of DETAIL_LIST_FIELDS) {
      const value = cleanStringList(source[field]);
      if (value !== undefined) detailed[field] = value;
    }
    if (Object.keys(detailed).length) output.detailed = detailed;
  }

  return Object.keys(output).length ? output : undefined;
}
