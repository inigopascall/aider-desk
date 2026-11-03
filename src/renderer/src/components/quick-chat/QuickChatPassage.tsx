import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export const QuickChatPassage = ({ text }: { text: string }) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const collapsible = text.length > 180 || (text.match(/\n/g)?.length ?? 0) > 3;
  return (
    <div className="border-l-2 border-border-accent pl-3 text-sm text-text-secondary whitespace-pre-wrap">
      <div className={!expanded && collapsible ? 'line-clamp-3' : undefined}>{text}</div>
      {collapsible && (
        <button type="button" className="mt-1 text-xs text-text-accent" onClick={() => setExpanded((value) => !value)}>
          {expanded ? t('quickChat.showLess') : t('quickChat.showMore')}
        </button>
      )}
    </div>
  );
};
