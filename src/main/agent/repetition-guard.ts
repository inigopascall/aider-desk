import type { ContextMessage } from '@common/types';
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import type { LanguageModelMiddleware } from 'ai';

import { translate } from '@/utils/i18n';

/** Longest repeating period (in normalized characters) that is searched for. */
export const MAX_PERIOD = 1000;
/** Minimum number of normalized characters the repeating suffix must span. */
export const MIN_SPAN = 3000;
/** Minimum number of complete repetitions of the unit. */
export const MIN_REPETITIONS = 3;
/** Number of normalized characters kept for analysis. */
export const TAIL_WINDOW = 6000;
/** Number of normalized characters between checks (after the first one). */
export const CHECK_INTERVAL = 256;

const PREVIEW_MAX_LENGTH = 60;
const WHITESPACE = /\s/;

export type RepetitionMatch = {
  /** The repeating unit (the last `period` normalized characters). */
  unit: string;
  /** Number of complete repetitions of the unit at the end of the text. */
  count: number;
  /** UTF-16 offset in the delta passed to `append`, exclusive, up to and including the character that triggered the match. */
  consumed: number;
};

/**
 * Streaming detector for a model reply that ends in a repeating loop.
 *
 * Whitespace runs (JS `\s`) are collapsed into a single space, also across delta boundaries.
 * Every raw character is processed once. The normalized text is kept in a bounded tail and is
 * checked for a repeating suffix with a linear Z algorithm over the reversed tail.
 */
export class RepetitionGuard {
  private tail = '';
  private total = 0;
  private nextCheckAt = MIN_SPAN;
  private lastCheckedTotal = -1;
  private previousWasSpace = false;
  private matched: Omit<RepetitionMatch, 'consumed'> | undefined;
  private readonly reversed = new Uint16Array(TAIL_WINDOW);
  private readonly z = new Uint16Array(TAIL_WINDOW);

  /**
   * Feeds a streamed text delta. Reading stops at the character that completes a match.
   * Once a match has been found, every further call returns the same unit and count with `consumed` 0
   * (the reported offset belongs to the first match only).
   */
  append(delta: string): RepetitionMatch | undefined {
    if (this.matched) {
      return { ...this.matched, consumed: 0 };
    }

    for (let i = 0; i < delta.length; i++) {
      const char = delta[i];

      if (WHITESPACE.test(char)) {
        if (this.previousWasSpace) {
          continue;
        }
        this.previousWasSpace = true;
        this.tail += ' ';
      } else {
        this.previousWasSpace = false;
        this.tail += char;
      }
      this.total++;

      if (this.total >= this.nextCheckAt) {
        this.nextCheckAt = this.total + CHECK_INTERVAL;
        const match = this.check();
        if (match) {
          this.matched = match;
          return { ...match, consumed: i + 1 };
        }
      }
    }

    return undefined;
  }

  /**
   * Performs a last check at the normal end of the stream, if enough text has been seen
   * and the text changed since the last check.
   */
  finish(): Omit<RepetitionMatch, 'consumed'> | undefined {
    if (this.matched) {
      return this.matched;
    }
    if (this.total < MIN_SPAN || this.total === this.lastCheckedTotal) {
      return undefined;
    }
    const match = this.check();
    if (match) {
      this.matched = match;
    }
    return match;
  }

  /** Looks for the smallest period whose repeating suffix spans enough text with enough repetitions. */
  private check(): Omit<RepetitionMatch, 'consumed'> | undefined {
    this.lastCheckedTotal = this.total;

    if (this.tail.length > TAIL_WINDOW) {
      this.tail = this.tail.slice(this.tail.length - TAIL_WINDOW);
    }

    const tail = this.tail;
    const n = tail.length;
    if (n < MIN_SPAN) {
      return undefined;
    }

    const r = this.reversed;
    const z = this.z;
    for (let i = 0; i < n; i++) {
      r[i] = tail.charCodeAt(n - 1 - i);
    }

    // Z algorithm over the reversed tail: z[p] is the longest common prefix of r and r[p..].
    z[0] = n;
    let l = 0;
    let rt = 0;
    for (let i = 1; i < n; i++) {
      let k = 0;
      if (i < rt) {
        k = Math.min(rt - i, z[i - l]);
      }
      while (i + k < n && r[k] === r[i + k]) {
        k++;
      }
      z[i] = k;
      if (i + k > rt) {
        l = i;
        rt = i + k;
      }
    }

    const maxPeriod = Math.min(MAX_PERIOD, n - 1);
    for (let p = 1; p <= maxPeriod; p++) {
      const span = p + z[p];
      const count = Math.floor(span / p);
      if (count >= MIN_REPETITIONS && count * p >= MIN_SPAN) {
        return { unit: tail.slice(n - p), count };
      }
    }

    return undefined;
  }
}

/** Error raised when a model reply is stopped because it kept repeating. */
export class ModelRepetitionError extends Error {
  readonly unit: string;
  readonly count: number;
  /** Messages produced before the reply was stopped; populated by the agent after durability finalization. */
  partialMessages?: ContextMessage[];

  constructor(match: Pick<RepetitionMatch, 'unit' | 'count'>, language?: string) {
    super(ModelRepetitionError.buildMessage(match.unit, match.count, language));
    this.name = 'ModelRepetitionError';
    this.unit = match.unit;
    this.count = match.count;
  }

  private static buildMessage(unit: string, count: number, language?: string): string {
    let preview = unit.trim();
    if (preview.length > PREVIEW_MAX_LENGTH) {
      preview = `${preview.slice(0, PREVIEW_MAX_LENGTH).trimEnd()}…`;
    }
    return translate(language, 'errors.modelRepetition', { unit: JSON.stringify(preview), count: String(count) });
  }
}

export type ModelRepetitionContentPart = { type: 'text'; text: string } | { type: 'reasoning'; text: string };

export type ModelRepetitionFailure = {
  error: ModelRepetitionError;
  content: ModelRepetitionContentPart[];
};

type RawPart = { type: 'text' | 'reasoning'; id: string; text: string };

/**
 * Creates a model middleware that watches streamed text and reasoning deltas for a repeating loop.
 * The middleware is meant to wrap the model outside the reasoning-extraction middleware.
 * On detection it records the raw accepted reply parts, latches the failure, aborts the returned
 * signal and terminates the stream. Tool inputs are neither recorded nor checked.
 */
export const createModelRepetitionGuard = (
  parentSignal: AbortSignal | undefined,
  language: string | undefined,
): {
  signal: AbortSignal;
  middleware: LanguageModelMiddleware;
  getFailure: () => ModelRepetitionFailure | undefined;
} => {
  const localController = new AbortController();
  const signal = parentSignal ? AbortSignal.any([parentSignal, localController.signal]) : localController.signal;
  let failure: ModelRepetitionFailure | undefined;

  const middleware: LanguageModelMiddleware = {
    wrapStream: async ({ doStream }) => {
      const { stream, ...rest } = await doStream();

      // State is scoped to this physical model call.
      const guards = { text: new RepetitionGuard(), reasoning: new RepetitionGuard() };
      const parts: RawPart[] = [];
      let stopped = false;

      const record = (type: 'text' | 'reasoning', id: string, text: string) => {
        const last = parts[parts.length - 1];
        if (last && last.type === type && last.id === id) {
          last.text += text;
        } else {
          parts.push({ type, id, text });
        }
      };

      const fail = (match: Pick<RepetitionMatch, 'unit' | 'count'>, terminate: () => void) => {
        stopped = true;
        if (!failure) {
          failure = {
            error: new ModelRepetitionError(match, language),
            content: parts.map(({ type, text }) => ({ type, text })),
          };
        }
        localController.abort();
        terminate();
      };

      const transform = new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
        transform(chunk, ts) {
          if (stopped) {
            return;
          }

          if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
            const kind = chunk.type === 'text-delta' ? 'text' : 'reasoning';
            const match = guards[kind].append(chunk.delta);
            if (match) {
              record(kind, chunk.id, chunk.delta.slice(0, match.consumed));
              fail(match, () => ts.terminate());
              return;
            }
            record(kind, chunk.id, chunk.delta);
          } else if (chunk.type === 'finish') {
            const match = guards.text.finish() ?? guards.reasoning.finish();
            if (match) {
              fail(match, () => ts.terminate());
              return;
            }
          }

          ts.enqueue(chunk);
        },
      });

      return { stream: stream.pipeThrough(transform), ...rest };
    },
  };

  return { signal, middleware, getFailure: () => failure };
};
