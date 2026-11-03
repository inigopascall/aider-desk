import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import ReactMarkdown from 'react-markdown';

import { markCodeNodes } from '../mark-code';
import { findPassage, hastText, locatePassages, rehypeQuickChatMarks, type MarkRange, wrapQuickChatRanges } from '../marks';

import type { QuickChat } from '@common/types/quick-chat';
import type { Root } from 'hast';

import { MARKDOWN_COMPONENTS } from '@/components/message/utils';

type Anchor = { text: string; offset: number; prefix: string; suffix: string };
const anchor = (text: string, offset: number, prefix = '', suffix = ''): Anchor => ({ text, offset, prefix, suffix });
const draw = (markdown: string, ranges: MarkRange[]) =>
  render(
    <ReactMarkdown rehypePlugins={[[rehypeQuickChatMarks, { ranges }]]} components={MARKDOWN_COMPONENTS}>
      {markdown}
    </ReactMarkdown>,
  );
const joined = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('mark'))
    .map((mark) => mark.textContent ?? '')
    .join('');

const quickChat: QuickChat = {
  id: 'one',
  messageId: 'm1',
  createdAt: '',
  updatedAt: '',
  turns: [],
};

const passages = (segments: string[]) => locatePassages(segments, [{ ...quickChat, anchor: anchor('chosen code', 6, 'before', 'after') }]);

describe('quick-chat marks', () => {
  it('marks rendered inline content and stops before the following text', () => {
    const { container } = draw('plain **strong** `inline` [link](https://example.com) after', [{ start: 0, end: 21, chatId: 'one' }]);
    expect(joined(container)).toBe('plainstronginlinelink');
    expect(container.querySelector('strong mark')).toBeTruthy();
    expect(container.querySelector('a mark')).toBeTruthy();
    expect(container.querySelector('span mark')).toBeTruthy();
    expect(Array.from(container.querySelectorAll('mark')).some((mark) => mark.textContent?.includes('after'))).toBe(false);
  });

  it('respects exact boundaries and unmatched ranges', () => {
    const boundary = draw('**alpha**beta', [{ start: 0, end: 5, chatId: 'one' }]).container;
    expect(boundary.querySelector('strong mark')?.textContent).toBe('alpha');
    expect(boundary.querySelector('strong')?.nextSibling?.textContent).toBe('beta');
    const single = draw('alpha beta', [{ start: 1, end: 2, chatId: 'one' }]).container;
    expect(joined(single)).toBe('l');
    expect(draw('alpha beta', [{ start: 20, end: 25, chatId: 'none' }]).container.querySelector('mark')).toBeNull();
  });

  it('consumes raw and katex offsets without nesting marks and marks code', () => {
    const tree: Root = {
      type: 'root',
      children: [
        { type: 'raw', value: '<b>raw</b>' },
        {
          type: 'element',
          tagName: 'span',
          properties: { className: ['katex'] },
          children: [{ type: 'text', value: 'math' }],
        },
        { type: 'text', value: 'after' },
        { type: 'element', tagName: 'pre', properties: {}, children: [{ type: 'text', value: 'code' }] },
      ],
    };
    wrapQuickChatRanges(tree, [{ start: 0, end: 13, chatId: 'one' }]);
    const katex = tree.children[1];
    expect(katex.type).toBe('element');
    if (katex.type !== 'element') {
      throw new Error('missing katex');
    }
    expect(katex.children).toEqual([{ type: 'text', value: 'math' }]);
    const after = tree.children[2];
    expect(after.type).toBe('element');
    if (after.type !== 'element') {
      throw new Error('missing after mark');
    }
    expect(hastText(after)).toBe('after');
    const pre = tree.children[3];
    if (pre.type !== 'element') {
      throw new Error('missing pre');
    }
    const codeMark = pre.children[0];
    if (codeMark.type !== 'element') {
      throw new Error('missing code mark');
    }
    expect(hastText(codeMark)).toBe('code');
    expect(codeMark.properties['data-code-mark']).toBe('true');
    expect(hastText(tree)).toBe('mathaftercode');
  });

  it('finds repeated passages with offsets and context', () => {
    expect(findPassage('sameXXsame', anchor('same', 6))).toBe(6);
    expect(findPassage('leftsameAothersameB', anchor('same', 4, 'other', 'B'))).toBe(14);
    expect(findPassage('missing', anchor('', 0))).toBe(-1);
    expect(findPassage('missing', anchor('no', 0))).toBe(-1);
  });

  it('locates passages across segments', () => {
    expect(passages(['before chosen', ' code after'])).toEqual([[{ start: 6, end: 12, chatId: 'one' }], [{ start: 0, end: 4, chatId: 'one' }]]);
  });

  it('marks nested code nodes without flattening them', () => {
    const nodes = (
      <code>
        <span>
          <i>alpha</i>
        </span>
        <span> beta</span>
      </code>
    );
    const { container } = render(<>{markCodeNodes(nodes, [{ start: 2, end: 9, chatId: 'code' }])}</>);
    expect(container.textContent).toBe('alpha beta');
    expect(
      Array.from(container.querySelectorAll('[data-chat-id="code"]'))
        .map((node) => node.textContent ?? '')
        .join('')
        .replace(/\s/g, ''),
    ).toBe('phabeta');
  });

  it('marks indented code while leaving the following text unmarked', () => {
    const { container } = draw('    alpha beta', [{ start: 0, end: 5, chatId: 'one' }]);
    expect(container.querySelector('span.quick-chat-code-mark')?.textContent).toBe('alpha');
    expect(Array.from(container.querySelectorAll('mark')).some((mark) => mark.textContent?.includes('band'))).toBe(false);
  });
});
