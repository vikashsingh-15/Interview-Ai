'use client';

import { ClipboardEvent, useEffect, useRef } from 'react';
import { sanitizeHtml, textToHtml } from '@/lib/sanitize-html';
import { cn } from '@/lib/utils';

/**
 * Rich-text answer field. Pasted HTML keeps headings, lists, bold text,
 * tables and code blocks; pasted plain text with markdown is converted. The
 * pasted content is sanitized before it is inserted and again before saving.
 */
export function RichTextEditor({
  id,
  value,
  onChange,
  placeholder,
  className,
}: {
  id?: string;
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el && el.innerHTML !== value) {
      el.innerHTML = sanitizeHtml(value || '');
    }
  }, [value]);

  const insertHtml = (html: string) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || !el.contains(selection.anchorNode)) {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    let inserted = false;
    try {
      inserted = document.execCommand('insertHTML', false, html);
    } catch {
      inserted = false;
    }
    if (!inserted) {
      const currentSelection = window.getSelection();
      if (currentSelection && currentSelection.rangeCount > 0 && el.contains(currentSelection.anchorNode)) {
        const range = currentSelection.getRangeAt(0);
        range.deleteContents();
        const template = document.createElement('template');
        template.innerHTML = html;
        const fragment = template.content;
        const last = fragment.lastChild;
        range.insertNode(fragment);
        if (last) {
          range.setStartAfter(last);
          range.collapse(true);
          currentSelection.removeAllRanges();
          currentSelection.addRange(range);
        }
      }
    }
    onChange(el.innerHTML);
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const html = event.clipboardData.getData('text/html');
    const text = event.clipboardData.getData('text/plain');
    event.preventDefault();
    insertHtml(html ? sanitizeHtml(html) : textToHtml(text));
  };

  return (
    <div
      id={id}
      ref={ref}
      role="textbox"
      aria-multiline="true"
      contentEditable
      suppressContentEditableWarning
      data-placeholder={placeholder}
      onPaste={handlePaste}
      onInput={(event) => onChange(event.currentTarget.innerHTML)}
      className={cn(
        'note-answer min-h-[180px] w-full rounded-lg border border-brand-border bg-brand-surface px-3 py-2 text-sm leading-7 text-brand-text',
        'focus:outline-none focus:ring-2 focus:ring-brand-secondary focus:ring-offset-2 focus:ring-offset-brand-background',
        className,
      )}
    />
  );
}

export default RichTextEditor;
