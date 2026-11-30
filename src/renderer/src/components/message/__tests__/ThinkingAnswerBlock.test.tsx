import { fireEvent, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { ThinkingAnswerBlock } from '../ThinkingAnswerBlock';

import { render } from '@/__tests__/render';

const { useParsedContentMock } = vi.hoisted(() => ({
  useParsedContentMock: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../CopyMessageButton', () => ({
  CopyMessageButton: ({ content }: { content: string }) => <div data-testid="copy-button" data-content={content} />,
}));

vi.mock('@/hooks/useParsedContent', () => ({
  useParsedContent: useParsedContentMock,
}));

const THINKING = 'Thinking body text';
const ANSWER = 'Answer body text';

const callsWithContent = (content: string) => useParsedContentMock.mock.calls.filter((call) => call[1] === content);

describe('ThinkingAnswerBlock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useParsedContentMock.mockImplementation((_baseDir: string, content?: string | null) =>
      content ? <div data-testid="parsed-content">{content}</div> : null,
    );
  });

  it('does not parse or render thinking Markdown while collapsed with an answer', () => {
    const { container } = render(<ThinkingAnswerBlock thinking={THINKING} answer={ANSWER} renderMarkdown />);

    expect(screen.queryByText(THINKING)).not.toBeInTheDocument();
    expect(callsWithContent(THINKING)).toHaveLength(0);
    expect(container.querySelector('.grid-rows-\\[0fr\\]')).toBeInTheDocument();

    expect(screen.getByText('thinkingAnswer.thinking')).toBeInTheDocument();
    expect(screen.getByTestId('copy-button')).toHaveAttribute('data-content', THINKING);
    expect(screen.getByText(ANSWER)).toBeInTheDocument();
  });

  it('parses and renders thinking after clicking the header to expand', () => {
    const { container } = render(<ThinkingAnswerBlock thinking={THINKING} answer={ANSWER} renderMarkdown />);

    fireEvent.click(screen.getByText('thinkingAnswer.thinking'));

    expect(screen.getByText(THINKING)).toBeInTheDocument();
    expect(callsWithContent(THINKING)).toHaveLength(1);
    expect(container.querySelector('.grid-rows-\\[1fr\\]')).toBeInTheDocument();
    expect(container.querySelector('.rotate-90')).toBeInTheDocument();
  });

  it('keeps thinking mounted after collapsing so the transition stays smooth', () => {
    const { container } = render(<ThinkingAnswerBlock thinking={THINKING} answer={ANSWER} renderMarkdown />);

    fireEvent.click(screen.getByText('thinkingAnswer.thinking'));
    fireEvent.click(screen.getByText('thinkingAnswer.thinking'));

    expect(container.querySelector('.grid-rows-\\[0fr\\]')).toBeInTheDocument();
    expect(container.querySelector('.rotate-90')).not.toBeInTheDocument();
    expect(screen.getByText(THINKING)).toBeInTheDocument();
    expect(useParsedContentMock.mock.calls.at(-1)?.[1]).toBe(THINKING);
  });

  it('starts expanded and parses streaming thinking when there is no answer yet', () => {
    const { container } = render(<ThinkingAnswerBlock thinking={THINKING} renderMarkdown />);

    expect(screen.getByText(THINKING)).toBeInTheDocument();
    expect(callsWithContent(THINKING)).toHaveLength(1);
    expect(container.querySelector('.grid-rows-\\[1fr\\]')).toBeInTheDocument();
    expect(container.querySelector('.rotate-90')).toBeInTheDocument();
  });

  it('keeps thinking mounted when answer arrives and auto-collapses the section', () => {
    const { container, rerender } = render(<ThinkingAnswerBlock thinking={THINKING} renderMarkdown />);

    rerender(<ThinkingAnswerBlock thinking={THINKING} answer={ANSWER} renderMarkdown />);

    expect(container.querySelector('.grid-rows-\\[0fr\\]')).toBeInTheDocument();
    expect(screen.getByText(THINKING)).toBeInTheDocument();
    expect(screen.getByText(ANSWER)).toBeInTheDocument();
  });

  it('renders nothing when thinking is empty', () => {
    const { container } = render(<ThinkingAnswerBlock thinking="" answer={ANSWER} renderMarkdown />);

    expect(container).toBeEmptyDOMElement();
  });
});
