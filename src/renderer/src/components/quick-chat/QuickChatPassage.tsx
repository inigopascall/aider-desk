import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { QuickChatMarkdown } from './QuickChatMarkdown';

export const QuickChatPassage = ({ text }: { text: string }) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const paragraphs = text.trim().split(/\n\s*\n/);
  const collapsible = paragraphs.length > 5 || text.length > 2500;
  const content = (expanded || !collapsible ? paragraphs : paragraphs.slice(0, 5)).join('\n\n').slice(0, 2500);
  return (
    <div className="text-sm text-text-secondary">
      <QuickChatMarkdown
        content={content
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n')}
      />
      {collapsible && (
        <button type="button" className="mt-1 text-xs text-text-accent" onClick={() => setExpanded((value) => !value)}>
          {expanded ? t('quickChat.showLess') : t('quickChat.showMore')}
        </button>
      )}
    </div>
  );
};
