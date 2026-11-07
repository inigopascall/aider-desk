import { useEffect, useMemo, useRef, useState } from 'react';
import { getTaskSummary } from '@common/types';

import { buildTopicLookup, findTopicAtReadingLine } from './current-topic';

import type { TopicLookup } from './current-topic';
import type { Message, TaskData, TaskTopic } from '@common/types';

/** Time the bar stays fully opaque after the user stops scrolling. */
const HIDE_DELAY_MS = 5000;
/** Length of the fade-out that follows the hold: the bar's `duration-[3000ms]`. */
const FADE_OUT_MS = 3000;
/** How long after a wheel, touch or key input a scroll event still counts as the user's own scrolling. */
const USER_INTENT_MS = 250;
/** Height of the bar. The message being read is the one at the bar's lower edge. */
const BAR_HEIGHT_PX = 30;
/**
 * How long a newly read title must hold before the bar shows it. While it scrolls, a virtualised list can show a reused
 * item at its new place for a frame or two before it renders that item's content, and such a frame reads as the wrong topic.
 */
const SETTLE_MS = 120;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
const EMPTY_TOPICS: TaskTopic[] = [];

type Props = {
  task: TaskData;
  /** The task's messages in conversation order. */
  messages: Message[];
  container: HTMLElement | null;
  active: boolean;
};

/** Horizontal extent of the message list's visible area, scrollbar excluded, relative to the anchor. */
type Span = {
  left: number;
  width: number;
};

type LookupCache = {
  topics: TaskTopic[];
  messages: Message[];
  lookup: TopicLookup;
};

/**
 * Title of the topic section being read, shown under the context usage bar while the user scrolls the message list. It
 * hangs from a strip of no height and lies over the top of the list, so showing or hiding it never moves the list, and
 * nothing in it takes the mouse. It spans the list from its left edge up to its scrollbar. Only scrolling the user causes
 * brings it up; until it has faded out it also follows the list when the list moves by itself, as when it follows a
 * streaming reply. While the bar is up, a new title shows only once it has held for a moment; when the user starts
 * scrolling with the bar hidden, the first title read shows at once. The last title stays while nothing on screen can be
 * placed.
 */
export const TopicScrollBar = ({ task, messages, container, active }: Props) => {
  const topics = useMemo(() => getTaskSummary(task)?.topics ?? EMPTY_TOPICS, [task]);
  const hasTopics = topics.length > 0;
  const anchorRef = useRef<HTMLDivElement>(null);
  // The scroll handlers read the topics and messages from here, so that task and message updates reach them without
  // restarting them: a restart would hide the bar and forget that the user is scrolling.
  const sourceRef = useRef({ topics, messages });
  /** The title on the bar, for the scroll handlers. */
  const shownTitleRef = useRef<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [span, setSpan] = useState<Span | null>(null);

  useEffect(() => {
    sourceRef.current = { topics, messages };
  }, [topics, messages]);

  useEffect(() => {
    if (!active || !container || !hasTopics) {
      return undefined;
    }

    let frame: number | null = null;
    let hideTimer: number | null = null;
    let settleTimer: number | null = null;
    let candidate: string | null = null;
    let intentUntil = 0;
    let followUntil = 0;
    let dragging = false;
    /** The bar is up and holding: the user has scrolled within the last HIDE_DELAY_MS. */
    let holding = false;
    /** The user started scrolling with the bar hidden: the next title read shows at once. */
    let acceptNext = false;
    let cache: LookupCache | null = null;

    const getLookup = (): TopicLookup => {
      const source = sourceRef.current;
      if (cache && cache.topics === source.topics && cache.messages === source.messages) {
        return cache.lookup;
      }
      const lookup = buildTopicLookup(source.topics, source.messages);
      cache = { topics: source.topics, messages: source.messages, lookup };
      return lookup;
    };

    const markIntent = () => {
      intentUntil = Date.now() + USER_INTENT_MS;
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) {
        markIntent();
      }
    };
    const handlePointerDown = () => {
      dragging = true;
    };
    const handlePointerUp = () => {
      dragging = false;
    };

    /** Title of the message at the bar's lower edge; null when nothing on screen can be placed, as when a fast scroll outruns the list. */
    const readTitle = (): string | null => {
      const containerTop = container.getBoundingClientRect().top;
      const anchorTop = anchorRef.current?.getBoundingClientRect().top ?? containerTop;
      return findTopicAtReadingLine(container, getLookup(), Math.max(containerTop, anchorTop + BAR_HEIGHT_PX))?.title ?? null;
    };

    const clearSettle = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    /**
     * Takes a title read from the screen. Nothing read keeps the title on the bar. The first title, and the first one read
     * after the user starts scrolling with the bar hidden, shows at once; any other new title shows once it has held for
     * SETTLE_MS, and one that does not hold is dropped.
     */
    const consider = (next: string | null, settled: boolean) => {
      if (next === null) {
        return;
      }
      if (next === shownTitleRef.current) {
        acceptNext = false;
        candidate = null;
        clearSettle();
        return;
      }
      if (shownTitleRef.current === null || acceptNext || (settled && next === candidate)) {
        acceptNext = false;
        candidate = null;
        clearSettle();
        shownTitleRef.current = next;
        setTitle(next);
        return;
      }
      if (next !== candidate || settleTimer === null) {
        candidate = next;
        clearSettle();
        settleTimer = window.setTimeout(() => {
          settleTimer = null;
          consider(readTitle(), true);
        }, SETTLE_MS);
      }
    };

    const update = () => {
      frame = null;
      consider(readTitle(), false);
      const anchorRect = anchorRef.current?.getBoundingClientRect();
      if (anchorRect) {
        const left = container.getBoundingClientRect().left - anchorRect.left + container.clientLeft;
        const width = container.clientWidth;
        setSpan((previous) => (previous?.left === left && previous.width === width ? previous : { left, width }));
      }
    };

    const handleScroll = () => {
      const now = Date.now();
      const byUser = dragging || now <= intentUntil;
      if (!byUser && now > followUntil) {
        return;
      }
      if (byUser && !holding) {
        holding = true;
        acceptNext = true;
      }
      if (frame === null) {
        frame = requestAnimationFrame(update);
      }
      if (!byUser) {
        return;
      }
      followUntil = now + HIDE_DELAY_MS + FADE_OUT_MS;
      setVisible(true);
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
      }
      hideTimer = window.setTimeout(() => {
        hideTimer = null;
        holding = false;
        setVisible(false);
      }, HIDE_DELAY_MS);
    };

    container.addEventListener('wheel', markIntent, { passive: true });
    container.addEventListener('touchmove', markIntent, { passive: true });
    container.addEventListener('keydown', handleKeyDown);
    container.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    container.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      container.removeEventListener('wheel', markIntent);
      container.removeEventListener('touchmove', markIntent);
      container.removeEventListener('keydown', handleKeyDown);
      container.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      container.removeEventListener('scroll', handleScroll);
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
      }
      clearSettle();
      setVisible(false);
    };
  }, [container, active, hasTopics]);

  return (
    <div ref={anchorRef} className="pointer-events-none relative z-20 h-0 flex-shrink-0 select-none" data-testid="current-topic-anchor">
      {title && (
        <div
          className={`topic-scroll-bar-motion pointer-events-none absolute top-0 transition-opacity ${visible ? 'opacity-100 duration-500' : 'opacity-0 duration-[3000ms]'}`}
          style={span ? { left: span.left, width: span.width } : { left: 0, right: 0 }}
          aria-hidden={!visible}
          data-testid="current-topic-bar"
        >
          <div
            className="flex h-[30px] w-full items-center justify-center overflow-hidden px-3"
            style={{ backgroundColor: 'color-mix(in srgb, var(--color-bg-primary) 90%, transparent)' }}
          >
            <span className="truncate text-center text-xl leading-tight text-white">{title}</span>
          </div>
        </div>
      )}
    </div>
  );
};
