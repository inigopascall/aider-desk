import { describe, expect, it } from 'vitest';
import { QUICK_CHAT_ANCHOR_CONTEXT_LENGTH } from '@common/types';

import { captureQuickChatAnchor, reanchorQuickChat } from '../anchors';

describe('quick-chat anchors', () => {
  it('captures trimmed text, normalized context, and offset, then reanchors after whitespace changes', () => {
    const container = document.createElement('div');
    container.innerHTML = 'before <span>  selected   text </span> after';
    const text = container.querySelector('span')?.firstChild;
    expect(text).toBeInstanceOf(Text);
    const range = document.createRange();
    range.setStart(text as Text, 2);
    range.setEnd(text as Text, 17);

    const anchor = captureQuickChatAnchor(container, range);
    expect(anchor).toEqual({ text: 'selected   text', offset: 6, prefix: 'before', suffix: 'after' });

    container.innerHTML = 'before<span>selected text</span>after';
    const restored = reanchorQuickChat(container, anchor!);
    expect(restored?.toString()).toBe('selected text');
  });

  it('selects the repeated passage using prefix and suffix after the captured offset is invalidated', () => {
    const container = document.createElement('div');
    container.textContent = 'first target end; second target final';
    const text = container.firstChild as Text;
    const range = document.createRange();
    const start = text.data.lastIndexOf('target');
    range.setStart(text, start);
    range.setEnd(text, start + 6);
    const anchor = captureQuickChatAnchor(container, range)!;
    container.textContent = 'prefix added; first target end; second target final';
    const restored = reanchorQuickChat(container, { ...anchor, offset: 0 });
    expect(restored?.toString()).toBe('target');
    expect(restored?.startOffset).toBe(container.textContent?.lastIndexOf('target'));
  });

  it('captures and restores a range spanning strong and code nodes', () => {
    const container = document.createElement('div');
    container.innerHTML = '<strong>alpha </strong><code>beta</code><em> gamma</em>';
    const strong = container.querySelector('strong')?.firstChild;
    const em = container.querySelector('em')?.firstChild;
    const range = document.createRange();
    range.setStart(strong as Text, 2);
    range.setEnd(em as Text, 4);
    const anchor = captureQuickChatAnchor(container, range)!;
    const restored = reanchorQuickChat(container, anchor);
    expect(anchor.text).toBe('pha beta gam');
    expect(restored?.toString()).toBe('pha beta gam');
  });

  it('returns null when the passage is not present', () => {
    const container = document.createElement('div');
    container.textContent = 'available text';
    expect(reanchorQuickChat(container, { text: 'missing', prefix: '', suffix: '', offset: 0 })).toBeNull();
  });

  it('prefers an exact offset and caps captured context at 48 characters', () => {
    const container = document.createElement('div');
    container.textContent = `${'p'.repeat(60)} same ${'s'.repeat(60)} same`;
    const text = container.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, 60);
    range.setEnd(text, 65);
    const anchor = captureQuickChatAnchor(container, range)!;
    expect(anchor.offset).toBe(60);
    expect(anchor.prefix).toHaveLength(QUICK_CHAT_ANCHOR_CONTEXT_LENGTH);
    expect(anchor.suffix).toHaveLength(QUICK_CHAT_ANCHOR_CONTEXT_LENGTH);
    expect(reanchorQuickChat(container, anchor)?.toString()).toBe('same');
  });
});
