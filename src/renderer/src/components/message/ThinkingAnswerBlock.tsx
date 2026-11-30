import { MouseEvent, useState } from 'react';
import { FaChevronRight } from 'react-icons/fa';
import { TfiThought } from 'react-icons/tfi';
import { useTranslation } from 'react-i18next';
import { clsx } from 'clsx';

import { CopyMessageButton } from './CopyMessageButton';

import type { QuickChat } from '@common/types';

import { useParsedContent } from '@/hooks/useParsedContent';

type Props = {
  thinking: string;
  answer?: string | null;
  baseDir?: string;
  taskId?: string;
  allFiles?: string[] | ReadonlySet<string>;
  renderMarkdown: boolean;
  highlightedChats?: QuickChat[];
};

export const ThinkingAnswerBlock = ({ thinking, answer, baseDir = '', allFiles = [], renderMarkdown, taskId, highlightedChats = [] }: Props) => {
  const { t } = useTranslation();
  const parsedAnswer = useParsedContent(baseDir, answer, allFiles, renderMarkdown, true, undefined, taskId, highlightedChats);
  const hasAnswer = Boolean(answer && parsedAnswer);

  // Internal state for manual toggle control
  const [manualToggleState, setManualToggleState] = useState<boolean | null>(null);

  // Track whether the thinking body has been expanded at least once, so it stays
  // mounted (keeping the collapse transition smooth) after the first expansion
  const [hasBeenExpanded, setHasBeenExpanded] = useState(!hasAnswer);

  // Determine expansion state:
  // - Start expanded (true) when there's no answer
  // - When answer arrives, auto-collapse to false
  // - Manual toggle overrides auto-collapse
  const isThinkingExpanded = manualToggleState !== null ? manualToggleState : !hasAnswer;

  // Defer Markdown parsing and mounting of the thinking body until it is first expanded
  const shouldRenderThinking = isThinkingExpanded || hasBeenExpanded;
  const parsedThinking = useParsedContent(baseDir, shouldRenderThinking ? thinking : undefined, allFiles, renderMarkdown, true, undefined, taskId);

  const handleToggleThinking = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isThinkingExpanded) {
      setHasBeenExpanded(true);
    }
    setManualToggleState(!isThinkingExpanded);
  };

  if (!thinking) {
    return null;
  }

  return (
    <div className="flex flex-col w-full gap-1 pt-0">
      {/* Thinking section */}
      {thinking && (
        <div className="border border-border-dark-light rounded-md overflow-hidden">
          <div
            className="flex items-center justify-between gap-2 px-3 py-1 bg-bg-secondary-light-strongest cursor-pointer hover:bg-bg-tertiary w-full"
            onClick={handleToggleThinking}
          >
            <div className="flex items-center gap-2 w-full">
              <div className="text-text-secondary">
                <TfiThought className="w-4 h-4" />
              </div>
              <div className="font-medium text-text-secondary flex-1">{t('thinkingAnswer.thinking')}</div>
            </div>
            {thinking && <CopyMessageButton content={thinking} className="text-text-muted-dark hover:text-text-tertiary" />}
            <div className={clsx('text-text-secondary transition-transform', isThinkingExpanded ? 'rotate-90' : '')}>
              <FaChevronRight className="w-3 h-3" />
            </div>
          </div>

          <div className={`grid transition-all duration-200 ease-in-out ${isThinkingExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
            <div className="overflow-hidden">
              <div className={clsx('p-3 text-xs text-text-primary bg-bg-secondary', !renderMarkdown && 'whitespace-pre-wrap break-words')}>
                {parsedThinking}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Answer section - only show if we have an answer or we're streaming */}
      {answer && parsedAnswer && (
        <div className="overflow-hidden relative">
          <div
            className={clsx(
              'text-xs text-text-primary bg-bg-secondary',
              !renderMarkdown && 'whitespace-pre-wrap break-words',
              thinking ? 'p-3 pl-1 pb-2' : 'p-0',
            )}
          >
            {parsedAnswer}
          </div>
        </div>
      )}
    </div>
  );
};
