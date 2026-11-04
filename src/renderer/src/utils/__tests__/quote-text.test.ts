import { describe, expect, it } from 'vitest';

import { appendQuoteToDraft } from '../quote-text';

describe('appendQuoteToDraft', () => {
  it('ignores blank selections and preserves an empty draft', () => {
    expect(appendQuoteToDraft('', '   ')).toBe('');
    expect(appendQuoteToDraft('', '')).toBe('');
  });

  it.each([
    ['', '> one\n\n'],
    ['draft', 'draft\n\n> one\n\n'],
    ['draft\n', 'draft\n\n> one\n\n'],
    ['draft\n\n', 'draft\n\n> one\n\n'],
  ])('appends after draft ending %j', (draft, expected) => {
    expect(appendQuoteToDraft(draft, 'one')).toBe(expected);
  });

  it('quotes multiline blank lines and normalizes CRLF', () => {
    expect(appendQuoteToDraft('', ' first\r\n\r\nthird ')).toBe('> first\n>\n> third\n\n');
  });
});
