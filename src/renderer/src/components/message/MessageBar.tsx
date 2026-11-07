import { Fragment, useRef, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { toPng } from 'html-to-image';
import { UsageReportData, Message, isAssistantGroupMessage, isGroupMessage, isResponseMessage } from '@common/types';
import { MdBookmark, MdBookmarkBorder, MdCallSplit, MdDeleteForever, MdDeleteSweep, MdEdit, MdImage, MdRedo } from 'react-icons/md';
import { FaEllipsisVertical } from 'react-icons/fa6';
import { twMerge } from 'tailwind-merge';
import { clsx } from 'clsx';
import { extractProviderModel } from '@common/utils';

import { IconButton } from '../common/IconButton';
import { QuickChatButton } from '../quick-chat/QuickChatButton';
import { useQuickChat } from '../quick-chat/context';

import { CopyMessageButton } from './CopyMessageButton';
import { UsageInfo } from './UsageInfo';
import { extractFirstLine, truncateTitle } from './outline';

import { TaskActivityIndicator } from '@/components/common/TaskActivityIndicator';
import { useApi } from '@/contexts/ApiContext';
import { useClickOutside } from '@/hooks/useClickOutside';
import { ExtensionComponentWrapper } from '@/components/extensions/ExtensionComponentWrapper';
import { useExtensionComponentsWrapper } from '@/components/extensions/useExtensionComponentsWrapper';
import { includeMessageProperty } from '@/components/message/utils';
import { useMessagesTaskId } from '@/contexts/MessagesTaskContext';
import { toggleBookmark, useIsBookmarked } from '@/stores/bookmarkStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useOptionalModelProviders } from '@/contexts/ModelProviderContext';

const MESSAGE_DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const formatMessageTimestamp = (timestamp: number | undefined): { iso: string; formatted: string } | null => {
  if (timestamp === undefined) {
    return null;
  }
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return {
    iso: date.toISOString(),
    formatted: MESSAGE_DATE_FORMATTER.format(date),
  };
};

type MenuPosition = {
  top?: number;
  bottom?: number;
  right?: number;
  left?: number;
};

type Props = {
  className?: string;
  content?: string;
  usageReport?: UsageReportData;
  message: Message;
  remove?: () => void;
  redo?: () => void;
  edit?: () => void;
  onFork?: () => void;
  onRemoveUpTo?: () => void;
  showActivityIndicator?: boolean;
};

export const MessageBar = ({
  className,
  content,
  usageReport,
  message,
  remove,
  redo,
  edit,
  onFork,
  onRemoveUpTo,
  showActivityIndicator = false,
}: Props) => {
  const { t } = useTranslation();
  const api = useApi();
  const quickChat = useQuickChat();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<MenuPosition | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLDivElement>(null);
  const disableCssStreamingAnimations = useSettingsStore((state) => state.settings?.disableCssStreamingAnimations ?? true);
  const taskId = useMessagesTaskId();
  const modelProviders = useOptionalModelProviders();
  const metadata = useMemo(() => {
    const resolveModels = (reports: (UsageReportData | undefined)[]): string[] => {
      const recordedModels = reports.flatMap((report) => (report?.model ? [report.model] : []));
      return [...new Set(recordedModels)].map((model) => {
        const [providerId, modelId] = extractProviderModel(model);
        const profile = modelProviders?.providers.find((provider) => provider.id === providerId);
        return profile?.name && modelId ? `${profile.name}/${modelId}` : model;
      });
    };

    if (isGroupMessage(message)) {
      // Sub-agent run: stamp the run's footer from its final response only, once the
      // whole run has finished. Responses inside the run stay unstamped (see below).
      if (message.group.finished !== true) {
        return null;
      }
      const responses = message.children.filter(isResponseMessage);
      const finalResponse = responses[responses.length - 1];
      if (!finalResponse || finalResponse.finished !== true) {
        return null;
      }
      return {
        timestamp: formatMessageTimestamp(finalResponse.timestamp),
        models: resolveModels([finalResponse.usageReport ?? usageReport]),
      };
    }

    if (message.type !== 'user' && !isResponseMessage(message) && !isAssistantGroupMessage(message)) {
      return null;
    }
    const assistantGroup = isAssistantGroupMessage(message) ? message : undefined;
    const response = isResponseMessage(message) ? message : assistantGroup?.responseMessage;
    // Inside a sub-agent run only the run's final response is stamped, on the group footer.
    if (response?.promptContext?.group) {
      return null;
    }
    // The timestamp is a placeholder while a message streams and is replaced by the
    // authoritative value at completion, so only stamp fully finished messages.
    const finalized =
      message.type === 'user' ? true : response?.finished === true && (!assistantGroup || assistantGroup.toolMessages.every((tool) => tool.finished === true));
    if (!finalized) {
      return null;
    }
    const timestamp = formatMessageTimestamp(
      response?.timestamp ?? assistantGroup?.toolMessages.find((tool) => tool.timestamp !== undefined)?.timestamp ?? message.timestamp,
    );
    const reports = assistantGroup
      ? [assistantGroup.responseMessage.usageReport, ...assistantGroup.toolMessages.map((tool) => tool.usageReport)]
      : response
        ? [usageReport ?? response.usageReport]
        : [];
    return { timestamp, models: resolveModels(reports) };
  }, [message, modelProviders, usageReport]);
  const bookmarkable = !isGroupMessage(message) && !message.promptContext?.group;
  const quickChatResponse = isResponseMessage(message) ? message : isAssistantGroupMessage(message) ? message.responseMessage : null;
  const bookmarkTaskId = bookmarkable ? taskId : undefined;
  const bookmarked = useIsBookmarked(bookmarkTaskId, message.id);
  const bookmarkLabel = useMemo(() => truncateTitle(extractFirstLine(content ?? message.content ?? '')), [content, message.content]);
  const additionalProps = {
    message: message && includeMessageProperty(message) ? message : null,
  };
  const { isEmpty: isExtensionMenuEmpty, renderComponents: renderExtensionMenuItems } = useExtensionComponentsWrapper({
    placement: 'task-message-bar-menu',
    additionalProps,
  });
  const hasMenuItems = remove || redo || edit || onFork || onRemoveUpTo || !isExtensionMenuEmpty;

  useClickOutside(
    [menuRef, buttonRef],
    () => {
      setIsMenuOpen(false);
      setMenuPosition(null);
    },
    isMenuOpen,
  );

  const handleToggleMenu = useCallback(() => {
    if (!isMenuOpen && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      // Position menu above the button, aligned to the right edge
      setMenuPosition({
        bottom: window.innerHeight - rect.top + window.scrollY + 8,
        right: window.innerWidth - rect.right + window.scrollX,
      });
    } else {
      setMenuPosition(null);
    }
    setIsMenuOpen(!isMenuOpen);
  }, [isMenuOpen]);

  const handleRemoveClick = () => {
    remove?.();
    setIsMenuOpen(false);
    setMenuPosition(null);
  };

  const handleRedoClick = () => {
    redo?.();
    setIsMenuOpen(false);
    setMenuPosition(null);
  };

  const handleEditClick = () => {
    edit?.();
    setIsMenuOpen(false);
    setMenuPosition(null);
  };

  const handleForkClick = () => {
    onFork?.();
    setIsMenuOpen(false);
    setMenuPosition(null);
  };

  const handleRemoveUpToClick = () => {
    onRemoveUpTo?.();
    setIsMenuOpen(false);
    setMenuPosition(null);
  };

  const handleCopyAsImageClick = async () => {
    setIsMenuOpen(false);
    setMenuPosition(null);
    const messageElement = buttonRef.current?.closest('[data-message-block]');
    if (!messageElement) {
      return;
    }
    try {
      const dataUrl = await toPng(messageElement as HTMLElement, { cacheBust: true, pixelRatio: 2 });
      await api.writeImageToClipboard(dataUrl);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('Failed to copy message as image', err);
    }
  };

  return (
    <div className={twMerge('mt-3 pt-3 h-[30px] flex items-center gap-3 border-t border-border-dark-light px-1 relative', className)}>
      <div className="flex min-w-0 flex-1 items-center justify-start gap-2">
        {metadata && (metadata.timestamp || metadata.models.length > 0) && (
          <div data-testid="message-metadata" className="min-w-0 truncate text-3xs text-text-muted-light">
            {metadata.timestamp && (
              <time data-testid="message-timestamp" dateTime={metadata.timestamp.iso}>
                {metadata.timestamp.formatted}
              </time>
            )}
            {metadata.timestamp && metadata.models.length > 0 && ' · '}
            {metadata.models.map((model, index) => (
              <Fragment key={model}>
                {index > 0 && ' · '}
                <span data-testid="message-model" title={model} className="truncate">
                  {model}
                </span>
              </Fragment>
            ))}
          </div>
        )}
        {showActivityIndicator && disableCssStreamingAnimations && (
          <span className="flex items-center gap-0.5">
            <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center">
              <TaskActivityIndicator active className="relative" />
            </span>
            <span className="whitespace-nowrap text-2xs text-text-muted-light">Streaming...</span>
          </span>
        )}
      </div>
      <div className="flex flex-shrink-0 items-center gap-3">
        <ExtensionComponentWrapper placement="task-message-bar" additionalProps={additionalProps} />
        {usageReport && <UsageInfo usageReport={usageReport} className="mt-[4px]" />}
        {bookmarkTaskId && (

          <IconButton
            icon={bookmarked ? <MdBookmark className="w-4 h-4" /> : <MdBookmarkBorder className="w-4 h-4" />}
            onClick={() => toggleBookmark(bookmarkTaskId, message.id, bookmarkLabel)}
            className={clsx('transition-colors', bookmarked ? 'text-amber-400 hover:text-amber-300' : 'text-text-dark hover:text-text-primary')}
            tooltip={t(bookmarked ? 'messages.removeBookmark' : 'messages.bookmark')}
            aria-label={t(bookmarked ? 'messages.removeBookmark' : 'messages.bookmark')}
          />
        )}
        {content && <CopyMessageButton content={content} className="transition-colors text-text-dark hover:text-text-primary" alwaysShow={true} />}

        {hasMenuItems && (
          <div ref={buttonRef}>
            <IconButton
              icon={<FaEllipsisVertical className="w-4 h-4" />}
              onClick={handleToggleMenu}
              className="transition-colors text-text-dark hover:text-text-primary"
            />
          </div>
        )}
        {quickChat && quickChatResponse?.finished === true && <QuickChatButton messageId={quickChatResponse.id} />}
      </div>
      {isMenuOpen &&
        menuPosition &&
        hasMenuItems &&
        createPortal(
          <div
            ref={menuRef}
            className="fixed min-w-[120px] bg-bg-secondary-light border border-border-default-dark rounded shadow-lg z-50"
            style={{
              top: menuPosition.top !== undefined ? `${menuPosition.top}px` : undefined,
              bottom: menuPosition.bottom !== undefined ? `${menuPosition.bottom}px` : undefined,
              right: menuPosition.right !== undefined ? `${menuPosition.right}px` : undefined,
              left: menuPosition.left !== undefined ? `${menuPosition.left}px` : undefined,
            }}
          >
            <ul>
              {edit && (
                <li
                  className="flex items-center gap-1 px-2 py-1 text-2xs text-text-primary hover:bg-bg-tertiary cursor-pointer transition-colors"
                  onClick={handleEditClick}
                >
                  <MdEdit className="w-4 h-4" />
                  <span className="whitespace-nowrap">{t('messages.edit')}</span>
                </li>
              )}
              {redo && (
                <li
                  className="flex items-center gap-1 px-2 py-1 text-2xs text-text-primary hover:bg-bg-tertiary cursor-pointer transition-colors"
                  onClick={handleRedoClick}
                >
                  <MdRedo className="w-4 h-4" />
                  <span className="whitespace-nowrap">{t('messages.redo')}</span>
                </li>
              )}
              {onFork && (
                <li
                  className="flex items-center gap-1 px-2 py-1 text-2xs text-text-primary hover:bg-bg-tertiary cursor-pointer transition-colors"
                  onClick={handleForkClick}
                >
                  <MdCallSplit className="w-4 h-4 flex-shrink-0" />
                  <span className="whitespace-nowrap">{t('messages.forkFromHere')}</span>
                </li>
              )}
              <li
                className="flex items-center gap-1 px-2 py-1 text-2xs text-text-primary hover:bg-bg-tertiary cursor-pointer transition-colors"
                onClick={handleCopyAsImageClick}
              >
                <MdImage className="w-4 h-4" />
                <span className="whitespace-nowrap">{t('messages.copyAsImage')}</span>
              </li>
              {onRemoveUpTo && (
                <li
                  className="flex items-center gap-1 px-2 py-1 text-2xs text-text-primary hover:bg-bg-tertiary cursor-pointer transition-colors"
                  onClick={handleRemoveUpToClick}
                >
                  <MdDeleteSweep className="w-4 h-4 flex-shrink-0" />
                  <span className="whitespace-nowrap">{t('messages.deleteUpToHere')}</span>
                </li>
              )}
              {remove && (
                <li
                  className="flex items-center gap-1 px-2 py-1 text-2xs text-text-primary transition-colors hover:bg-bg-tertiary cursor-pointer"
                  onClick={handleRemoveClick}
                  title={t('messages.remove')}
                >
                  <MdDeleteForever className="w-4 h-4" />
                  <span className="whitespace-nowrap">{t('messages.delete')}</span>
                </li>
              )}
            </ul>
            {!isExtensionMenuEmpty && <div className="border-t border-border-dark-light flex flex-col">{renderExtensionMenuItems()}</div>}
          </div>,
          document.body,
        )}
    </div>
  );
};
