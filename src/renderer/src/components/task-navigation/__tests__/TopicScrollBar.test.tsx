import { fireEvent, render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TASK_NAVIGATION_METADATA_KEYS } from '@common/types';

import { TopicScrollBar } from '../TopicScrollBar';

import type { Message, TaskData, TaskTopic } from '@common/types';

/** Top and bottom of each rendered message, in pixels from the top of the window. */
type Geometry = Record<string, [number, number]>;

const OFF_SCREEN: [number, number] = [-10000, -9900];

const topic = (summary: string, messageIds: string[], sections?: TaskTopic['sections']): TaskTopic => ({
  summary,
  messageIds,
  sections,
});

const makeTask = (topics: TaskTopic[]) =>
  ({
    metadata: {
      [TASK_NAVIGATION_METADATA_KEYS.taskSummary]: {
        title: 'Task summary',
        generatedAt: '2026-11-05T00:00:00.000Z',
        topics,
      },
    },
  }) as unknown as TaskData;

const sectionedTask = () =>
  makeTask([
    topic(
      'Parent title',
      ['first', 'later'],
      [
        { summary: 'First section', startMessageId: 'first' },
        { summary: 'Current section', startMessageId: 'later' },
      ],
    ),
  ]);

const message = (id: string, type = 'user'): Message => ({ id, type, content: '' }) as unknown as Message;

const messages: Message[] = [message('first'), message('tool-1', 'tool'), message('later'), message('tool-2', 'tool')];

/** `later` is at the reading line; `first` has scrolled out of view above it. */
const readingLater = (): Geometry => ({ first: [-40, 90], later: [90, 300] });

/** `first` is at the reading line. */
const readingFirst = (): Geometry => ({ first: [20, 160], later: [160, 400] });

const setGeometry = (geometry: Geometry, next: Geometry) => Object.assign(geometry, next);

const addItem = (container: HTMLElement, geometry: Geometry, id: string) => {
  const element = document.createElement('div');
  element.dataset.messageId = id;
  Object.defineProperty(element, 'getBoundingClientRect', {
    value: () => {
      const [top, bottom] = geometry[id] ?? OFF_SCREEN;
      return { top, bottom };
    },
  });
  container.appendChild(element);
};

/** A message list whose top is at 100px. The anchor measures 0 in jsdom, so the reading line is the list's top. */
const makeContainer = (geometry: Geometry, order: string[] = Object.keys(geometry)) => {
  const container = document.createElement('div');
  Object.defineProperty(container, 'getBoundingClientRect', {
    value: () => ({ top: 100, bottom: 500, left: 0 }),
  });
  Object.defineProperty(container, 'clientWidth', {
    configurable: true,
    value: 392,
  });
  order.forEach((id) => addItem(container, geometry, id));
  document.body.appendChild(container);
  return container;
};

const renderBar = (container: HTMLElement, task = sectionedTask()) => render(<TopicScrollBar task={task} messages={messages} container={container} active />);

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

/** Longer than the time a new title must hold before the bar shows it. */
const settle = () => advance(150);

const userScroll = (container: HTMLElement) => {
  fireEvent.wheel(container, { deltaY: 100 });
  fireEvent.scroll(container);
  advance(20);
};

const barText = () => screen.getByTestId('current-topic-bar').textContent;

describe('TopicScrollBar', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('overlays only the current section from a zero-height anchor while the user scrolls, then fades it out', () => {
    const container = makeContainer(readingLater());
    renderBar(container);
    expect(screen.queryByTestId('current-topic-bar')).toBeNull();

    userScroll(container);

    const anchor = screen.getByTestId('current-topic-anchor');
    expect(anchor).toHaveClass('relative', 'h-0', 'flex-shrink-0', 'pointer-events-none');
    expect(anchor).not.toHaveClass('absolute');

    const bar = screen.getByTestId('current-topic-bar');
    expect(bar.parentElement).toBe(anchor);
    expect(bar).toHaveClass('topic-scroll-bar-motion', 'absolute', 'top-0', 'pointer-events-none', 'transition-opacity', 'duration-500', 'opacity-100');
    expect(bar).not.toHaveClass('px-4');
    expect(bar).toHaveAttribute('aria-hidden', 'false');
    expect(bar).toHaveTextContent('Current section');
    expect(bar).not.toHaveTextContent('Parent title');
    expect(screen.getByText('Current section')).toHaveClass('text-xl');

    advance(4979);
    expect(bar).toHaveClass('opacity-100');
    advance(1);
    expect(screen.getByTestId('current-topic-bar')).toHaveClass('opacity-0', 'duration-[3000ms]');
    expect(screen.getByTestId('current-topic-bar')).toHaveAttribute('aria-hidden', 'true');
  });

  it('spans the message list from its left edge up to its scrollbar', () => {
    const container = makeContainer(readingLater());
    renderBar(container);
    userScroll(container);
    expect(screen.getByTestId('current-topic-bar')).toHaveStyle({
      left: '0px',
      width: '392px',
    });
  });

  it('shows only the parent summary for an unsectioned topic', () => {
    const container = makeContainer(readingLater());
    renderBar(container, makeTask([topic('Unsectioned parent', ['first', 'later'])]));
    userScroll(container);
    expect(barText()).toBe('Unsectioned parent');
  });

  it('places the message being read by its position on screen, not its place in the document', () => {
    const geometry = readingFirst();
    const container = makeContainer(geometry, ['later', 'first']);
    renderBar(container);

    userScroll(container);
    expect(barText()).toBe('First section');

    setGeometry(geometry, { first: [-100, 60], later: [60, 400] });
    userScroll(container);
    settle();
    expect(barText()).toBe('Current section');
  });

  it('gives a message the topic map does not name the topic of the message before it', () => {
    const geometry: Geometry = { 'tool-1': [80, 300] };
    const container = makeContainer(geometry);
    renderBar(container);

    userScroll(container);
    expect(barText()).toBe('First section');

    geometry['tool-1'] = OFF_SCREEN;
    geometry['tool-2#dup1'] = [80, 400];
    addItem(container, geometry, 'tool-2#dup1');
    userScroll(container);
    settle();
    expect(barText()).toBe('Current section');
  });

  it('shows a new title only once it holds, so a passing misread does not flash', () => {
    const geometry = readingLater();
    const container = makeContainer(geometry);
    renderBar(container);
    userScroll(container);
    expect(barText()).toBe('Current section');

    setGeometry(geometry, readingFirst());
    userScroll(container);
    expect(barText()).toBe('Current section');

    setGeometry(geometry, readingLater());
    settle();
    expect(barText()).toBe('Current section');

    setGeometry(geometry, readingFirst());
    userScroll(container);
    expect(barText()).toBe('Current section');
    settle();
    expect(barText()).toBe('First section');
  });

  it('keeps the last title while nothing on screen can be placed', () => {
    const geometry = readingLater();
    const container = makeContainer(geometry);
    renderBar(container);
    userScroll(container);
    expect(barText()).toBe('Current section');

    setGeometry(geometry, { first: OFF_SCREEN, later: OFF_SCREEN });
    userScroll(container);
    settle();
    expect(barText()).toBe('Current section');
    expect(screen.getByTestId('current-topic-bar')).toHaveClass('opacity-100');

    geometry['workflow-run-1'] = [80, 500];
    addItem(container, geometry, 'workflow-run-1');
    userScroll(container);
    settle();
    expect(barText()).toBe('Current section');
    expect(screen.getByTestId('current-topic-bar')).toHaveClass('opacity-100');
  });

  it('stays shown and keeps working when the task data is replaced mid-scroll', () => {
    const geometry = readingLater();
    const container = makeContainer(geometry);
    const { rerender } = renderBar(container);
    userScroll(container);

    rerender(<TopicScrollBar task={sectionedTask()} messages={[...messages]} container={container} active />);
    advance(1000);
    expect(screen.getByTestId('current-topic-bar')).toHaveClass('opacity-100');
    expect(barText()).toBe('Current section');

    setGeometry(geometry, readingFirst());
    userScroll(container);
    settle();
    expect(barText()).toBe('First section');
  });

  it('follows the list while shown even when the user did not move it, and not after it has faded', () => {
    const geometry = readingLater();
    const container = makeContainer(geometry);
    renderBar(container);
    userScroll(container);
    advance(300);

    setGeometry(geometry, readingFirst());
    fireEvent.scroll(container);
    advance(20);
    settle();
    expect(barText()).toBe('First section');
    expect(screen.getByTestId('current-topic-bar')).toHaveClass('opacity-100');

    advance(8100);
    expect(screen.getByTestId('current-topic-bar')).toHaveClass('opacity-0');
    setGeometry(geometry, { first: [-100, 60], later: [60, 400] });
    fireEvent.scroll(container);
    advance(20);
    settle();
    expect(screen.getByTestId('current-topic-bar')).toHaveClass('opacity-0');
    expect(barText()).toBe('First section');
  });

  it('shows the title at once when the user scrolls again after the bar has hidden', () => {
    const geometry = readingLater();
    const container = makeContainer(geometry);
    renderBar(container);
    userScroll(container);
    expect(barText()).toBe('Current section');

    advance(5000);
    expect(screen.getByTestId('current-topic-bar')).toHaveClass('opacity-0');

    setGeometry(geometry, readingFirst());
    userScroll(container);
    expect(barText()).toBe('First section');
    expect(screen.getByTestId('current-topic-bar')).toHaveClass('opacity-100');
  });

  it('ignores scrolling the user did not cause', () => {
    const container = makeContainer(readingLater());
    renderBar(container);

    fireEvent.scroll(container);
    advance(20);
    expect(screen.queryByTestId('current-topic-bar')).toBeNull();

    fireEvent.wheel(container, { deltaY: 100 });
    advance(300);
    fireEvent.scroll(container);
    advance(20);
    expect(screen.queryByTestId('current-topic-bar')).toBeNull();
  });

  it('counts scrolling while the scrollbar is dragged', () => {
    const container = makeContainer(readingLater());
    renderBar(container);

    fireEvent.pointerDown(container);
    fireEvent.scroll(container);
    advance(20);
    expect(barText()).toBe('Current section');
    fireEvent.pointerUp(window);
  });
});
