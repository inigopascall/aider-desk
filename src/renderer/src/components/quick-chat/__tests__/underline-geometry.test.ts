import { describe, expect, it } from 'vitest';

import { computeUnderlines, type Fragment, type Rect } from '../underline-geometry';

const r = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom });
const fragment = (chatId: string, block: object, rect: Rect, backgrounds: Rect[] = [], clips: Rect[] = []): Fragment => ({
  chatId,
  block,
  rect,
  backgrounds,
  clips,
});

describe('computeUnderlines', () => {
  it('groups overlapping fragments in the same block and includes relevant code backgrounds', () => {
    const block = {};
    const fragments = [fragment('a', block, r(10, 0, 30, 10), [r(10, 0, 30, 12)]), fragment('a', block, r(30, 8, 50, 18))];
    const strokes = computeUnderlines(fragments, { left: 0, top: 0 });
    expect(strokes).toEqual([{ chatId: 'a', left: 10, top: 19, width: 40 }]);
  });
  it('separates blocks and chats', () => {
    const fragments = [fragment('a', {}, r(0, 0, 10, 5)), fragment('a', {}, r(0, 6, 10, 11)), fragment('b', {}, r(0, 0, 10, 5))];
    const strokes = computeUnderlines(fragments, { left: 0, top: 0 });
    expect(strokes).toHaveLength(3);
  });
  it('handles wrapped lines and ignores backgrounds on other lines', () => {
    const block = {};
    const fragments = [fragment('a', block, r(5, 0, 15, 5), [r(5, 20, 15, 30)]), fragment('a', block, r(5, 4, 20, 9))];
    const strokes = computeUnderlines(fragments, { left: 0, top: 0 });
    expect(strokes[0].width).toBe(15);
  });
  it('handles wrapped lines in the same block', () => {
    const block = {};
    const fragments = [fragment('a', block, r(0, 0, 20, 10)), fragment('a', block, r(0, 12, 20, 22))];
    const strokes = computeUnderlines(fragments, { left: 0, top: 0 });
    expect(strokes).toHaveLength(2);
  });
  it('handles common overlap between adjacent fragments', () => {
    const block = {};
    const fragments = [fragment('a', block, r(0, 0, 10, 10)), fragment('a', block, r(10, 5, 20, 15)), fragment('a', block, r(20, 10, 30, 20))];
    const strokes = computeUnderlines(fragments, { left: 0, top: 0 });
    expect(strokes).toHaveLength(2);
  });
  it('clips both axes and drops hidden strokes', () => {
    const clip = r(8, 0, 18, 12);
    const fragments = [fragment('a', {}, r(0, 0, 30, 5), [], [clip])];
    const strokes = computeUnderlines(fragments, { left: 0, top: 0 });
    expect(strokes).toEqual([{ chatId: 'a', left: 8, top: 6, width: 10 }]);
    const hidden = computeUnderlines([fragment('a', {}, r(0, 0, 30, 5), [], [r(0, 0, 30, 6)])], { left: 0, top: 0 });
    expect(hidden).toEqual([]);
    const collapsed = computeUnderlines([fragment('a', {}, r(0, 0, 30, 5), [], [r(10, 0, 10, 10)])], { left: 0, top: 0 });
    expect(collapsed).toEqual([]);
  });
  it('does not merge same-line table cells', () => {
    const block = {};
    const fragments = [fragment('a', block, r(0, 0, 10, 5)), fragment('a', {}, r(20, 0, 30, 5))];
    const strokes = computeUnderlines(fragments, { left: 0, top: 0 });
    expect(strokes).toHaveLength(2);
  });
  it('keeps interleaved chats in one stroke', () => {
    const block = {};
    const fragments = [fragment('a', block, r(0, 0, 10, 5)), fragment('b', block, r(20, 0, 30, 5)), fragment('a', block, r(10, 2, 20, 7))];
    const strokes = computeUnderlines(fragments, { left: 0, top: 0 });
    expect(strokes).toEqual([
      { chatId: 'a', left: 0, top: 8, width: 20 },
      { chatId: 'b', left: 20, top: 6, width: 10 },
    ]);
  });
  it('uses the largest relevant code background bottom', () => {
    const block = {};
    const fragments = [fragment('a', block, r(0, 0, 10, 5), [r(0, 0, 10, 20)]), fragment('a', block, r(10, 2, 20, 6), [r(10, 0, 20, 30)])];
    const strokes = computeUnderlines(fragments, { left: 0, top: 0 });
    expect(strokes[0].top).toBe(31);
  });
  it('returns coordinates relative to the origin', () => {
    const fragments = [fragment('a', {}, r(110, 220, 130, 225))];
    const strokes = computeUnderlines(fragments, { left: 100, top: 200 });
    expect(strokes).toEqual([{ chatId: 'a', left: 10, top: 26, width: 20 }]);
  });
});
