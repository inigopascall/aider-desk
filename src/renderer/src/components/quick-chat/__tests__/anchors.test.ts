import { describe, expect, it } from 'vitest';
import { QUICK_CHAT_ANCHOR_CONTEXT_LENGTH } from '@common/types';

import { captureQuickChatAnchor } from '../anchors';

describe('quick-chat anchor capture', () => {
  it('captures trimmed text, normalized context, and offset', () => {
    const container = document.createElement('div');
    container.innerHTML = 'before <span>  selected   text </span> after';
    const text = container.querySelector('span')?.firstChild;
    expect(text).toBeInstanceOf(Text);
    const range = document.createRange();
    range.setStart(text as Text, 2);
    range.setEnd(text as Text, 17);

    expect(captureQuickChatAnchor(container, range)).toEqual({
      text: 'selected   text',
      offset: 6,
      prefix: 'before',
      suffix: 'after',
    });
  });

  it('captures a range spanning nested inline elements', () => {
    const container = document.createElement('div');
    container.innerHTML = '<strong>alpha </strong><code>beta</code><em> gamma</em>';
    const strong = container.querySelector('strong')?.firstChild;
    const em = container.querySelector('em')?.firstChild;
    const range = document.createRange();
    range.setStart(strong as Text, 2);
    range.setEnd(em as Text, 4);

    expect(captureQuickChatAnchor(container, range)?.text).toBe('pha beta gam');
  });

  it('caps context at the configured length', () => {
    const container = document.createElement('div');
    container.textContent = `${'p'.repeat(60)} same ${'s'.repeat(60)}`;
    const text = container.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, 60);
    range.setEnd(text, 65);
    const anchor = captureQuickChatAnchor(container, range);

    expect(anchor?.offset).toBe(60);
    expect(anchor?.prefix).toHaveLength(QUICK_CHAT_ANCHOR_CONTEXT_LENGTH);
    expect(anchor?.suffix).toHaveLength(QUICK_CHAT_ANCHOR_CONTEXT_LENGTH);
  });

  it('returns null for a range outside the container', () => {
    const container = document.createElement('div');
    const outside = document.createTextNode('outside');
    const range = document.createRange();
    range.setStart(outside, 0);
    range.setEnd(outside, outside.length);

    expect(captureQuickChatAnchor(container, range)).toBeNull();
  });

  it('returns null for a whitespace-only range', () => {
    const container = document.createElement('div');
    container.textContent = '   ';
    const range = document.createRange();
    range.selectNodeContents(container);

    expect(captureQuickChatAnchor(container, range)).toBeNull();
  });
});
