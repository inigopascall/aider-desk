import { useMemo } from 'react';

import type { QuickChat } from '@common/types';

import { parseMessageContent } from '@/components/message/utils';

export const useParsedContent = (
  baseDir: string,
  content: string | null | undefined,
  allFiles: string[] | ReadonlySet<string>,
  renderMarkdown?: boolean,
  renderThinking?: boolean,
  reasoning?: string | null,
  taskId?: string,
  highlightedChats: QuickChat[] = [],
) => {
  const allFilesSet = useMemo(() => (allFiles instanceof Set ? allFiles : new Set(allFiles)), [allFiles]);

  return useMemo(() => {
    if (!content && !reasoning) {
      return null;
    }
    return parseMessageContent(baseDir, content || '', allFilesSet, renderMarkdown, renderThinking, reasoning, taskId, highlightedChats);
  }, [baseDir, content, reasoning, renderMarkdown, renderThinking, allFilesSet, taskId, highlightedChats]);
};
