import { describe, expect, it } from 'vitest';

import { RepetitionGuard } from '../repetition-guard';

type Hit = NonNullable<ReturnType<RepetitionGuard['append']>>;

/** Deterministic pseudo-random generator so fixtures are stable between runs. */
const createRng = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
};

const SYLLABLES = ['ka', 'lo', 'mi', ' re', 'tu', 'vo', 'sa', 'ne', 'pi', 'do', 'xa', 'ye', 'zu', 'bo', 'fi', 'gra'];

/** Builds varied prose of roughly `length` characters with no long contiguous period. */
const makeProse = (length: number, seed: number): string => {
  const rng = createRng(seed);
  let out = '';
  let index = 0;
  while (out.length < length) {
    const syllableCount = 1 + Math.floor(rng() * 4);
    let word = '';
    for (let i = 0; i < syllableCount; i++) {
      word += SYLLABLES[Math.floor(rng() * SYLLABLES.length)].replace(' ', '');
    }
    out += `${word}${Math.floor(rng() * 100000)}`;
    index++;
    out += index % 9 === 0 ? '. ' : ' ';
  }
  return out.slice(0, length);
};

/** Feeds text in fixed-size slices. Stops at the first detection unless `keepFeeding` is set. */
const feed = (guard: RepetitionGuard, text: string, sliceSize: number, keepFeeding = false) => {
  let hit: Hit | undefined;
  let hitAt = -1;
  for (let i = 0; i < text.length; i += sliceSize) {
    const result = guard.append(text.slice(i, i + sliceSize));
    if (result && !hit) {
      hit = result;
      hitAt = i + result.consumed;
      if (!keepFeeding) {
        break;
      }
    }
  }
  return { hit, hitAt };
};

const feedAll = (text: string, sliceSize: number) => {
  const guard = new RepetitionGuard();
  const { hit, hitAt } = feed(guard, text, sliceSize);
  return { guard, hit, hitAt };
};

describe('RepetitionGuard', () => {
  describe('positive detection', () => {
    it('detects "Ok. Emit. Done." repeated with varying separators before 6000 chars', () => {
      const separators = [' ', '  ', '\n', ' \n', '\t', '\n\n', ' '];
      let text = '';
      for (let i = 0; text.length < 20000; i++) {
        text += `Ok. Emit. Done.${separators[i % separators.length]}`;
      }

      const { hit, hitAt } = feedAll(text, 7);

      expect(hit).toBeDefined();
      expect(hit!.count).toBeGreaterThanOrEqual(2);
      expect(hit!.unit.length).toBeGreaterThan(0);
      // The unit may be a rotation of the phrase, so only check it is made of the phrase's words.
      expect(`${hit!.unit} ${hit!.unit}`.replace(/\s+/g, ' ')).toContain('Ok.');
      expect(hitAt).toBeLessThan(6000);
    });

    it('detects "Ok. Emit. Done." when whitespace is split at chunk boundaries', () => {
      const parts: string[] = [];
      for (let i = 0; i < 1500; i++) {
        // Each phrase ends in one chunk and its whitespace arrives alone in the next chunk.
        parts.push('Ok. Emit. Done.', i % 2 === 0 ? ' ' : '\n ');
      }
      parts.unshift('Ok', '.', ' ', 'Emit', '. ', 'Done', '.', '\n');

      const guard = new RepetitionGuard();
      let total = 0;
      let detected = false;
      for (const part of parts) {
        const result = guard.append(part);
        if (result) {
          total += result.consumed;
          detected = true;
          break;
        }
        total += part.length;
      }

      expect(detected).toBe(true);
      expect(total).toBeLessThan(6000);
    });

    it('detects a single character repeated 5000 times before 6000 chars', () => {
      const { hit, hitAt } = feedAll('x'.repeat(5000), 50);

      expect(hit).toBeDefined();
      expect(hit!.count).toBeGreaterThan(1);
      expect(hitAt).toBeLessThan(6000);
    });

    it('detects an approx 400-char paragraph repeated 10 times before 6000 chars', () => {
      const paragraph = `${makeProse(398, 11).trimEnd()}. `;
      const text = paragraph.repeat(10);

      const { hit, hitAt } = feedAll(text, 64);

      expect(hit).toBeDefined();
      expect(hit!.count).toBeGreaterThanOrEqual(2);
      expect(hitAt).toBeLessThan(6000);
    });
  });

  describe('negative cases', () => {
    it('does not flag more than 50KB of varied deterministic prose', () => {
      const text = makeProse(60000, 42);
      expect(text.length).toBeGreaterThan(50 * 1024);

      const guard = new RepetitionGuard();
      const { hit } = feed(guard, text, 100);

      expect(hit).toBeUndefined();
      expect(guard.finish()).toBeUndefined();
    });

    it('does not flag 300 markdown table rows that all differ', () => {
      let text = '| id | name | value |\n|----|------|-------|\n';
      for (let i = 0; i < 300; i++) {
        text += `| ${i} | item-${i * 7 + 3} | ${(i * 31337) % 9973} |\n`;
      }

      const guard = new RepetitionGuard();
      const { hit } = feed(guard, text, 40);

      expect(hit).toBeUndefined();
      expect(guard.finish()).toBeUndefined();
    });

    it('does not flag 500 numbered list items', () => {
      const rng = createRng(7);
      let text = '';
      for (let i = 1; i <= 500; i++) {
        text += `${i}. Step ${Math.floor(rng() * 1e6)} handles ${makeProse(12, i)}\n`;
      }

      const guard = new RepetitionGuard();
      const { hit } = feed(guard, text, 33);

      expect(hit).toBeUndefined();
      expect(guard.finish()).toBeUndefined();
    });

    it('does not flag similar but unique source code lines', () => {
      let text = '';
      for (let i = 0; i < 400; i++) {
        text += `const value${i} = compute(${i}, ${i * i + 1}, "key_${(i * 2654435761) % 100003}");\n`;
      }

      const guard = new RepetitionGuard();
      const { hit } = feed(guard, text, 25);

      expect(hit).toBeUndefined();
      expect(guard.finish()).toBeUndefined();
    });

    it('does not flag an 80-character "=" separator', () => {
      const guard = new RepetitionGuard();
      const result = guard.append('='.repeat(80));

      expect(result).toBeUndefined();
      expect(guard.finish()).toBeUndefined();
    });
  });

  describe('cost', () => {
    it('handles 1 MiB of repeated data quickly, detecting before 6000 chars and staying latched', () => {
      const unit = makeProse(97, 5);
      const text = unit.repeat(Math.ceil((1024 * 1024) / unit.length)).slice(0, 1024 * 1024);
      expect(text.length).toBeGreaterThan(1_000_000);

      const guard = new RepetitionGuard();
      const start = performance.now();
      const { hit, hitAt } = feed(guard, text, 16, true);
      const elapsed = performance.now() - start;

      expect(hit).toBeDefined();
      expect(hitAt).toBeLessThan(6000);
      expect(elapsed).toBeLessThan(750);
    });

    it('stops feeding at detection for 1 MiB of repeated data and stays fast', () => {
      const unit = makeProse(211, 9);
      const text = unit.repeat(Math.ceil((1024 * 1024) / unit.length));
      expect(text.length).toBeGreaterThan(1_000_000);

      const guard = new RepetitionGuard();
      const start = performance.now();
      const { hit, hitAt } = feed(guard, text, 16);
      const elapsed = performance.now() - start;

      expect(hit).toBeDefined();
      expect(hitAt).toBeLessThan(6000);
      expect(elapsed).toBeLessThan(750);
    });
  });

  describe('threshold boundaries and consumed offset', () => {
    it('does not flag a 1000-character primitive unit when just under 3000 normalized chars have been seen', () => {
      const unit = makeProse(1000, 123);
      const text = (unit + unit + unit).slice(0, 2900);

      const guard = new RepetitionGuard();
      const { hit } = feed(guard, text, 100);

      expect(hit).toBeUndefined();
      expect(guard.finish()).toBeUndefined();
    });

    it('detects a 1000-character primitive unit repeated well past the threshold before 6000 chars', () => {
      const unit = makeProse(1000, 123);
      const text = unit.repeat(8);

      const { hit, hitAt } = feedAll(text, 100);

      expect(hit).toBeDefined();
      expect(hit!.count).toBeGreaterThanOrEqual(2);
      expect(hit!.unit.length).toBeGreaterThanOrEqual(1000);
      expect(hitAt).toBeLessThan(6000);
    });

    it('reports a consumed offset inside a large single delta so the distinct suffix is not consumed', () => {
      const unit = makeProse(500, 77);
      const prefix = unit.repeat(20);
      const suffix = ` ${makeProse(2000, 999)} END-OF-DELTA`;
      const delta = prefix + suffix;

      const guard = new RepetitionGuard();
      const result = guard.append(delta);

      expect(result).toBeDefined();
      expect(result!.consumed).toBeGreaterThan(0);
      expect(result!.consumed).toBeLessThan(6000);
      expect(result!.consumed).toBeLessThanOrEqual(prefix.length);
      expect(result!.consumed).toBeLessThan(delta.length);
    });
  });
});
