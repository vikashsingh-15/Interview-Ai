// Browser-side allowlist sanitizer for rich-text notes. The same HTML is
// sanitized again on the server before it is stored.

const ALLOWED_TAGS = new Set([
  'p', 'br', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'mark', 'sub', 'sup',
  'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr', 'a',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
]);

const DROP_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template',
  'noscript', 'textarea', 'title', 'head', 'meta', 'link', 'form', 'input',
  'button', 'select', 'option', 'video', 'audio', 'canvas', 'frame', 'frameset',
]);

const ALLOWED_ATTRS: Record<string, string[]> = {
  a: ['href', 'title'],
  code: ['class'],
  pre: ['class'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan', 'scope'],
  ol: ['start'],
};

/** Remove unsafe tags and attributes from rich-text HTML. */
export function sanitizeHtml(html: string): string {
  if (!html) return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return html.replace(/<[^>]*>/g, '');
  }

  const doc = new DOMParser().parseFromString(`<div id="note-sanitize-root">${html}</div>`, 'text/html');
  const root = doc.getElementById('note-sanitize-root');
  if (!root) return '';

  const unwrap = (el: Element) => {
    const fragment = doc.createDocumentFragment();
    while (el.firstChild) fragment.appendChild(el.firstChild);
    el.replaceWith(fragment);
  };

  const walk = (parent: Node) => {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === 8) { child.remove(); continue; }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const tag = el.tagName.toLowerCase();

      if (DROP_TAGS.has(tag)) { el.remove(); continue; }
      if (!ALLOWED_TAGS.has(tag)) { walk(el); unwrap(el); continue; }

      if (tag === 'span') {
        const style = (el.getAttribute('style') || '').toLowerCase();
        const bold = /font-weight\s*:\s*(bold|[6-9]00)/.test(style);
        const italic = /font-style\s*:\s*italic/.test(style);
        walk(el);
        if (bold || italic) {
          const wrapper = doc.createElement(bold ? 'strong' : 'em');
          while (el.firstChild) wrapper.appendChild(el.firstChild);
          el.replaceWith(wrapper);
        } else {
          unwrap(el);
        }
        continue;
      }

      const allowed = ALLOWED_ATTRS[tag] || [];
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value.trim();
        if (!allowed.includes(name)) { el.removeAttribute(attr.name); continue; }
        if (name === 'href' && !/^(https?:|mailto:)/i.test(value)) el.removeAttribute(attr.name);
        else if (name === 'class' && !/^language-[a-z0-9-]+$/i.test(value)) el.removeAttribute(attr.name);
        else if ((name === 'colspan' || name === 'rowspan') && (!/^\d{1,2}$/.test(value) || Number(value) < 1)) el.removeAttribute(attr.name);
        else if (name === 'scope' && !['row', 'col', 'rowgroup', 'colgroup'].includes(value.toLowerCase())) el.removeAttribute(attr.name);
        else if (name === 'start' && !/^\d{1,5}$/.test(value)) el.removeAttribute(attr.name);
      }
      if (tag === 'a' && el.getAttribute('href')) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      }
      walk(el);
    }
  };

  walk(root);
  return root.innerHTML;
}

export function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inlineMarkdown(line: string): string {
  let out = escapeHtml(line);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return out;
}

/**
 * Convert plain clipboard text to HTML. Markdown-style headings, lists, code
 * fences, quotes and tables are kept; other text becomes paragraphs.
 */
export function textToHtml(text: string): string {
  if (!text) return '';
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const html: string[] = [];
  let paragraph: string[] = [];
  let i = 0;

  const flush = () => {
    if (paragraph.length) {
      html.push(`<p>${paragraph.map(inlineMarkdown).join('<br>')}</p>`);
      paragraph = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*```/.test(line)) {
      flush();
      const info = line.match(/^\s*```\s*([a-zA-Z0-9-]+)?/);
      const lang = info?.[1]?.toLowerCase();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i += 1; }
      if (i < lines.length) i += 1;
      html.push(`<pre>${lang ? `<code class="language-${lang}">` : '<code>'}${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      flush();
      const splitRow = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => inlineMarkdown(cell.trim()));
      const headers = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(splitRow(lines[i])); i += 1; }
      html.push(
        `<table><thead><tr>${headers.map((cell) => `<th>${cell}</th>`).join('')}</tr></thead>` +
        `<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`
      );
      continue;
    }

    const heading = line.match(/^\s*(#{1,4})\s+(.+)$/);
    if (heading) {
      flush();
      const level = heading[1].length;
      html.push(`<h${level}>${inlineMarkdown(heading[2].trim())}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      flush();
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(inlineMarkdown(lines[i].replace(/^\s*[-*+]\s+/, '')));
        i += 1;
      }
      html.push(`<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>`);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      flush();
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(inlineMarkdown(lines[i].replace(/^\s*\d+[.)]\s+/, '')));
        i += 1;
      }
      html.push(`<ol>${items.map((item) => `<li>${item}</li>`).join('')}</ol>`);
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      flush();
      const quoted: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoted.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      html.push(`<blockquote><p>${quoted.map(inlineMarkdown).join('<br>')}</p></blockquote>`);
      continue;
    }

    if (!line.trim()) { flush(); i += 1; continue; }
    paragraph.push(line);
    i += 1;
  }

  flush();
  return sanitizeHtml(html.join(''));
}
