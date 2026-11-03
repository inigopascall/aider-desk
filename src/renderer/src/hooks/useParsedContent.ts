import { useMemo } from 'react';

import type { QuickChat } from '@common/types';

import { parseMessageContent } from '@/components/message/utils';

export const useParsedContent = (
  baseDir: string,
  content: string | null | undefined,
  allFiles: string[],
  renderMarkdown?: boolean,
  renderThinking?: boolean,
  reasoning?: string | null,
  highlightedChats?: QuickChat[],
) => {
  return useMemo(() => {
    if (!content && !reasoning) {
      return null;
    }
    return parseMessageContent(baseDir, content || '', allFiles, renderMarkdown, renderThinking, reasoning, highlightedChats);
  }, [baseDir, content, reasoning, renderMarkdown, renderThinking, allFiles, highlightedChats]);
};
