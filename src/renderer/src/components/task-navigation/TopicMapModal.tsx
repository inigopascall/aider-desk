import { KeyboardEvent, MouseEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CompactionArchiveInfo,
  DefaultTaskState,
  TaskTopicEstimates,
  TASK_NAVIGATION_METADATA_KEYS,
  TaskData,
  TopicCompactionInfo,
  TopicCompactionTarget,
  getCompactionArchives,
  getTaskKey,
  getTaskSummary,
  isResponseMessage,
  isTaskNameLocked,
  isUserMessage,
} from '@common/types';
import { useTranslation } from 'react-i18next';
import { clsx } from 'clsx';
import { MdBookmark, MdCompress, MdDriveFileRenameOutline, MdOutlineArchive, MdOutlineRefresh, MdUndo, MdUnfoldLess, MdUnfoldMore } from 'react-icons/md';
import { FaRegUser } from 'react-icons/fa';
import { RiRobot2Line } from 'react-icons/ri';
import { CgSpinner } from 'react-icons/cg';
import { VscLock } from 'react-icons/vsc';

import {
  getCompactionErrorText,
  getCompactionTargetForRow,
  getTopicCompactionTarget,
  getUndoCompactionIdForRow,
  getPendingTargetState,
  formatTopicTokenCount,
  isCompactableFromClient,
} from './compaction-utils';
import { useTaskNavigationSettings } from './hooks';
import { TopicCompactionPanel } from './TopicCompactionPanel';
import { TaskDescription } from './TaskSummaryPreview';
import { TopicCaret, TopicConnector } from './TopicConnector';
import {
  MessageRow,
  NavigableRow,
  RecapRow,
  buildTopicMapRows,
  getToggledExpandedTopics,
  getTopicConnectorParts,
  isNavigableRow,
  topicRowKey,
} from './topic-map-rows';
import { GENERATING_TASK_NAME, formatRelativeTime } from './utils';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { RelativeTokenBar } from '@/components/common/RelativeTokenBar';
import { CONTEXT_USAGE_COLORS } from '@/components/project/context-usage-layout';
import { extractFirstLine, truncateTitle } from '@/components/message/outline';
import { Tooltip } from '@/components/ui/Tooltip';
import { useApi } from '@/contexts/ApiContext';
import { useTaskMessages } from '@/stores/taskStore';
import { useTaskBookmarks } from '@/stores/bookmarkStore';
import { TopicMapViewState, getTopicMapViewKey, useTaskNavigationStore } from '@/stores/taskNavigationStore';
import { showErrorNotification } from '@/utils/notifications';

const MESSAGE_LABEL_LENGTH = 120;
const EMPTY_VIEW: TopicMapViewState = { selected: null, expanded: [] };

type MessageLabel = {
  role: 'user' | 'assistant';
  text: string;
};

type CompactionTargetState = {
  target: TopicCompactionTarget;
  title: string;
};

type Props = {
  task: TaskData;
  onScrollToMessage: (messageId: string) => void;
};

const formatArchiveDate = (value: string): string => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleString() : value;
};

/**
 * Topic map of a task as a modal, opened from the task bar or the topic map hotkey. Only the active task's view renders
 * it, so the task that hosts it is always the one on screen. It also hosts the confirmation of an archive restore, which
 * is shown after the modal closes.
 */
export const TopicMapModal = ({ task, onScrollToMessage }: Props) => {
  const { t } = useTranslation();
  const api = useApi();
  const viewKey = getTopicMapViewKey(task.baseDir, task.id);
  const isOpen = useTaskNavigationStore((state) => state.topicMapOpen);
  const setTopicMapHost = useTaskNavigationStore((state) => state.setTopicMapHost);
  const releaseTopicMapHost = useTaskNavigationStore((state) => state.releaseTopicMapHost);
  const [restoreArchive, setRestoreArchive] = useState<CompactionArchiveInfo | null>(null);

  useEffect(() => {
    setTopicMapHost(viewKey);
    return () => releaseTopicMapHost(viewKey);
  }, [viewKey, setTopicMapHost, releaseTopicMapHost]);

  const handleRestore = async () => {
    const archive = restoreArchive;
    if (!archive) {
      return;
    }
    setRestoreArchive(null);
    try {
      await api.restoreCompactionArchive(task.baseDir, task.id, archive.id);
    } catch (error) {
      const text = getCompactionErrorText(error, 'taskNavigation.compaction.restoreFailed');
      showErrorNotification(t(text.key, text.values));
    }
  };

  return (
    <>
      {isOpen &&
        createPortal(
          <TopicMapContent task={task} viewKey={viewKey} onScrollToMessage={onScrollToMessage} onRequestRestore={setRestoreArchive} />,
          document.body,
        )}
      {restoreArchive && (
        <ConfirmDialog
          title={t('taskNavigation.compaction.archives.confirmTitle')}
          onConfirm={() => void handleRestore()}
          onCancel={() => setRestoreArchive(null)}
          confirmButtonText={t('taskNavigation.compaction.archives.confirm')}
          closeOnEscape
        >
          <p className="text-sm text-text-primary">
            {t('taskNavigation.compaction.archives.confirmText', { date: formatArchiveDate(restoreArchive.createdAt) })}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};

type ContentProps = Props & {
  viewKey: string;
  onRequestRestore: (archive: CompactionArchiveInfo) => void;
};

const TopicMapContent = ({ task, viewKey, onScrollToMessage, onRequestRestore }: ContentProps) => {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const settings = useTaskNavigationSettings();
  const closeTopicMap = useTaskNavigationStore((state) => state.closeTopicMap);
  const setTopicMapView = useTaskNavigationStore((state) => state.setTopicMapView);
  const storedView = useTaskNavigationStore((state) => state.topicMapViews[viewKey]);
  const view = storedView ?? EMPTY_VIEW;
  const messages = useTaskMessages(task.id);
  const [regenerating, setRegenerating] = useState(false);
  const [regeneratingTitle, setRegeneratingTitle] = useState(false);
  const bookmarks = useTaskBookmarks(task.id);
  const [compactionTarget, setCompactionTarget] = useState<CompactionTargetState | null>(null);
  const [archivesOpen, setArchivesOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [estimates, setEstimates] = useState<TaskTopicEstimates | null>(null);
  const pendingCompactions = useTaskNavigationStore((state) => state.pendingCompactions);
  const hasPendingCompactions = Object.values(pendingCompactions).some((pending) => pending.baseDir === task.baseDir && pending.taskId === task.id);
  const estimateIdentity = useRef<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const summary = getTaskSummary(task);
  const topics = useMemo(() => summary?.topics ?? [], [summary]);
  const taskKey = getTaskKey(task, settings);
  const nameLocked = isTaskNameLocked(task);
  const taskName = task.name === GENERATING_TASK_NAME ? t('taskNavigation.generatingName') : task.name || t('taskNavigation.untitled');
  const running = task.state === DefaultTaskState.InProgress;
  const archives = useMemo(() => [...getCompactionArchives(task)].sort((first, second) => second.createdAt.localeCompare(first.createdAt)), [task]);

  // Each fetch tokenises the whole conversation in the main process, and while the task streams its
  // messages change many times a second. Fetch quickly when the map opens; after that, wait for a
  // one-second pause in message updates before fetching again.
  const estimatesRequestedFor = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const estimatesTaskKey = `${task.baseDir}:${task.id}`;
    const delay = estimatesRequestedFor.current === estimatesTaskKey ? 1000 : 80;
    const timer = window.setTimeout(() => {
      estimatesRequestedFor.current = estimatesTaskKey;
      const identity = `${task.baseDir}:${task.id}:${topics[0]?.messageIds[0] ?? ''}`;
      if (estimateIdentity.current !== identity) {
        estimateIdentity.current = identity;
        setEstimates(null);
      }
      void api
        .getTaskTopicEstimates(task.baseDir, task.id)
        .then((value) => {
          if (!cancelled) {
            setEstimates(value);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setEstimates(null);
          }
        });
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [api, task.baseDir, task.id, messages, topics]);

  const topicEstimate = (topicIndex: number) => {
    const estimate = estimates?.topics[topicIndex];
    const topic = topics[topicIndex];
    return estimate?.firstMessageId === topic?.messageIds[0] ? estimate : undefined;
  };

  const sectionEstimate = (topicIndex: number, sectionIndex: number) => {
    const topic = topics[topicIndex];
    const estimate = topicEstimate(topicIndex);
    const section = topic?.sections?.[sectionIndex];
    return estimate?.sections.find((item) => item.firstMessageId === section?.startMessageId);
  };

  const maxEstimateTokens = useMemo(() => {
    const values: number[] = [];
    topics.forEach((topic, topicIndex) => {
      const estimate = estimates?.topics[topicIndex];
      if (!estimate || estimate.firstMessageId !== topic.messageIds[0]) {
        return;
      }
      if (typeof estimate.tokens === 'number' && Number.isFinite(estimate.tokens) && estimate.tokens > 0) {
        values.push(estimate.tokens);
      }
      for (const section of topic.sections ?? []) {
        const sectionValue = estimate.sections.find((item) => item.firstMessageId === section.startMessageId)?.tokens;
        if (typeof sectionValue === 'number' && Number.isFinite(sectionValue) && sectionValue > 0) {
          values.push(sectionValue);
        }
      }
    });
    return values.length ? Math.max(...values) : 0;
  }, [topics, estimates]);

  // Every topic is expanded until the user changes the view of this task
  const expanded = useMemo(
    () =>
      storedView
        ? new Set(storedView.expanded.filter((index) => index >= 0 && index < topics.length))
        : new Set(Array.from({ length: topics.length }, (_, index) => index)),
    [storedView, topics.length],
  );

  const messageLabels = useMemo(() => {
    const labels = new Map<string, MessageLabel>();
    for (const message of messages) {
      if (isUserMessage(message)) {
        labels.set(message.id, { role: 'user', text: truncateTitle(extractFirstLine(message.content), MESSAGE_LABEL_LENGTH) });
      } else if (isResponseMessage(message) && message.content.trim()) {
        labels.set(message.id, { role: 'assistant', text: truncateTitle(extractFirstLine(message.content), MESSAGE_LABEL_LENGTH) });
      }
    }
    return labels;
  }, [messages]);

  // Section rows and lost recap rows are display-only: selection, the remembered view and keyboard navigation use the navigable rows
  const rows = useMemo(() => buildTopicMapRows(topics, expanded), [topics, expanded]);
  const navigableRows = useMemo(() => rows.filter(isNavigableRow), [rows]);
  const navigableIndexes = useMemo(() => new Map(navigableRows.map((row, index) => [row.key, index])), [navigableRows]);
  const connectorParts = useMemo(() => getTopicConnectorParts(rows), [rows]);

  const selectedIndex = useMemo(() => {
    const exact = navigableRows.findIndex((row) => row.key === view.selected);
    if (exact !== -1) {
      return exact;
    }
    if (view.selected?.startsWith('message:') || view.selected?.startsWith('recap:')) {
      const topicRow = navigableRows.findIndex((row) => row.key === topicRowKey(Number(view.selected?.split(':')[1])));
      if (topicRow !== -1) {
        return topicRow;
      }
    }
    for (let index = navigableRows.length - 1; index >= 0; index--) {
      if (navigableRows[index].kind === 'topic') {
        return index;
      }
    }
    return -1;
  }, [navigableRows, view.selected]);

  // The list has the focus whenever no bottom panel is open
  useEffect(() => {
    if (!compactionTarget && !archivesOpen) {
      panelRef.current?.focus();
    }
  }, [compactionTarget, archivesOpen]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${selectedIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  const saveView = useCallback(
    (selected: string | null, expandedTopics: Set<number>) => {
      setTopicMapView(viewKey, { selected, expanded: [...expandedTopics].sort((first, second) => first - second) });
    },
    [setTopicMapView, viewKey],
  );

  const selectRow = useCallback((row: NavigableRow) => saveView(row.key, expanded), [saveView, expanded]);

  const setTopicExpanded = useCallback(
    (topicIndex: number, open: boolean) => {
      const next = new Set(expanded);
      if (open) {
        next.add(topicIndex);
      } else {
        next.delete(topicIndex);
      }
      saveView(topicRowKey(topicIndex), next);
    },
    [expanded, saveView],
  );

  // Collapses every topic when any is expanded, otherwise expands them all; on collapse, a selected message or recap hands the selection to its topic
  const toggleAllTopics = useCallback(() => {
    const row = navigableRows[selectedIndex];
    const next = getToggledExpandedTopics(expanded, topics.length);
    saveView(next.size === 0 && row ? topicRowKey(row.topicIndex) : (view.selected ?? null), next);
  }, [navigableRows, selectedIndex, expanded, topics.length, saveView, view.selected]);

  const openMessage = useCallback(
    (row: MessageRow) => {
      saveView(row.key, expanded);
      if (!messageLabels.has(row.messageId)) {
        return;
      }
      closeTopicMap();
      onScrollToMessage(row.messageId);
    },
    [saveView, expanded, messageLabels, closeTopicMap, onScrollToMessage],
  );

  const openRecap = useCallback(
    (row: RecapRow) => {
      saveView(row.key, expanded);
      if (row.compaction.lost || !messageLabels.has(row.compaction.summaryMessageId)) {
        return;
      }
      closeTopicMap();
      onScrollToMessage(row.compaction.summaryMessageId);
    },
    [saveView, expanded, messageLabels, closeTopicMap, onScrollToMessage],
  );

  const getTargetTitle = (target: TopicCompactionTarget): string => {
    const topic = topics[target.topicIndex];
    const section = target.sectionIndex === undefined ? undefined : topic?.sections?.[target.sectionIndex];
    return section?.summary ?? topic?.summary ?? '';
  };

  const openCompaction = (target: TopicCompactionTarget | undefined) => {
    if (!target) {
      return;
    }
    setArchivesOpen(false);
    setCompactionTarget({ target, title: getTargetTitle(target) });
  };

  const closeBottomPanel = () => {
    setCompactionTarget(null);
    setArchivesOpen(false);
  };

  const undoCompaction = async (compactionId: string) => {
    if (running) {
      showErrorNotification(t('taskNavigation.compaction.reasons.running'));
      return;
    }
    setUndoing(true);
    try {
      await api.undoTopicCompaction(task.baseDir, task.id, compactionId);
    } catch (error) {
      const text = getCompactionErrorText(error, 'taskNavigation.compaction.undoFailed');
      showErrorNotification(t(text.key, text.values));
    } finally {
      setUndoing(false);
    }
  };

  const requestRestore = (archive: CompactionArchiveInfo) => {
    closeTopicMap();
    onRequestRestore(archive);
  };

  const handleRegenerate = useCallback(async () => {
    setRegenerating(true);
    try {
      await api.regenerateTaskSummary(task.baseDir, task.id);
    } catch (error) {
      showErrorNotification(t('taskNavigation.topicMap.regenerateFailed', { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setRegenerating(false);
    }
  }, [api, task.baseDir, task.id, t]);

  const handleRegenerateTitle = useCallback(async () => {
    setRegeneratingTitle(true);
    try {
      await api.regenerateTaskTitle(task.baseDir, task.id);
    } catch (error) {
      showErrorNotification(t('taskNavigation.topicMap.regenerateTitleFailed', { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setRegeneratingTitle(false);
    }
  }, [api, task.baseDir, task.id, t]);

  const handleUnlockTitle = useCallback(() => {
    void api.updateTask(task.baseDir, task.id, {
      metadata: { ...(task.metadata ?? {}), [TASK_NAVIGATION_METADATA_KEYS.nameLocked]: false },
    });
  }, [api, task.baseDir, task.id, task.metadata]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (compactionTarget || archivesOpen) {
      return;
    }
    if (event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')) {
      return;
    }
    const row = navigableRows[selectedIndex];
    const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        if (navigableRows.length === 0) {
          break;
        }
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const next = selectedIndex === -1 ? 0 : (selectedIndex + step + navigableRows.length) % navigableRows.length;
        selectRow(navigableRows[next]);
        break;
      }
      case 'Home':
      case 'End':
        event.preventDefault();
        if (navigableRows.length > 0) {
          selectRow(navigableRows[event.key === 'Home' ? 0 : navigableRows.length - 1]);
        }
        break;
      case 'Enter':
        event.preventDefault();
        if (event.shiftKey) {
          toggleAllTopics();
        } else if (row?.kind === 'topic') {
          setTopicExpanded(row.topicIndex, !expanded.has(row.topicIndex));
        } else if (row?.kind === 'message') {
          openMessage(row);
        } else if (row?.kind === 'recap') {
          openRecap(row);
        }
        break;
      case 'ArrowRight':
        if (row?.kind === 'topic' && !expanded.has(row.topicIndex)) {
          event.preventDefault();
          setTopicExpanded(row.topicIndex, true);
        }
        break;
      case 'ArrowLeft':
        if (row && (row.kind !== 'topic' || expanded.has(row.topicIndex))) {
          event.preventDefault();
          setTopicExpanded(row.topicIndex, false);
        }
        break;
      case 'c':
        if (row && !hasModifier) {
          event.preventDefault();
          openCompaction(getCompactionTargetForRow(topics, row));
        }
        break;
      case 'u': {
        const compactionId = row && !hasModifier ? getUndoCompactionIdForRow(topics, row) : undefined;
        const pendingState =
          row && row.kind !== 'message'
            ? getPendingTargetState(pendingCompactions, task.baseDir, task.id, topics, row.topicIndex, row.kind === 'recap' ? row.sectionIndex : undefined)
            : undefined;
        if (compactionId) {
          event.preventDefault();
          if (pendingState === 'active' || pendingState === 'overlap') {
            showErrorNotification(t('taskNavigation.compaction.reasons.compacting'));
          } else {
            void undoCompaction(compactionId);
          }
        }
        break;
      }
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        closeTopicMap();
        break;
      default:
        break;
    }
  };

  const stopPropagation = (event: MouseEvent<HTMLElement>) => event.stopPropagation();

  const renderIconButton = (label: string, icon: ReactNode, onClick: () => void, busy = false, disabled = false, tooltip?: string) => (
    <Tooltip content={running ? t('taskNavigation.compaction.taskRunning') : (tooltip ?? label)}>
      <span className="inline-flex shrink-0" onClick={stopPropagation}>
        <button
          type="button"
          aria-label={label}
          disabled={running || busy || disabled}
          onClick={onClick}
          className="p-0.5 rounded text-text-muted hover:text-text-primary hover:bg-bg-tertiary disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
        >
          {icon}
        </button>
      </span>
    </Tooltip>
  );

  const renderCompactionControls = (topicIndex: number, sectionIndex: number | undefined, compaction: TopicCompactionInfo | undefined): ReactNode => {
    const pendingState = getPendingTargetState(pendingCompactions, task.baseDir, task.id, topics, topicIndex, sectionIndex);
    if (pendingState === 'active') {
      return (
        <CgSpinner
          className="w-3.5 h-3.5 shrink-0 animate-spin"
          aria-label={t('taskNavigation.compaction.compacting')}
          data-testid={`compacting-${topicIndex}-${sectionIndex ?? 'topic'}`}
        />
      );
    }
    if (compaction) {
      return renderIconButton(
        t('taskNavigation.compaction.undo'),
        <MdUndo className="w-3.5 h-3.5" />,
        () => void undoCompaction(compaction.id),
        undoing,
        pendingState === 'overlap',
        pendingState === 'overlap' ? t('taskNavigation.compaction.reasons.compacting') : undefined,
      );
    }
    if (!isCompactableFromClient(topics, topicIndex, sectionIndex)) {
      return null;
    }
    return renderIconButton(
      t('taskNavigation.compaction.compact'),
      <MdCompress className="w-3.5 h-3.5" />,
      () => openCompaction(getTopicCompactionTarget(topics, topicIndex, sectionIndex)),
      false,
      pendingState === 'overlap',
      pendingState === 'overlap' ? t('taskNavigation.compaction.reasons.compacting') : undefined,
    );
  };

  const renderTokenControls = (
    tokens: number | null | undefined,
    numericLabel: ReactNode,
    topicIndex: number,
    sectionIndex: number | undefined,
    compaction: TopicCompactionInfo | undefined,
  ) => (
    <div className="shrink-0 flex items-center gap-1">
      <span className="mt-0.5 shrink-0 mr-[calc(1em_-_0.25rem)] text-2xs text-text-muted">
        {compaction && <span className="mr-1 font-normal">{t('taskNavigation.compaction.compactedTag')}</span>}
        {numericLabel}
      </span>
      <RelativeTokenBar
        tokens={tokens}
        maxTokens={maxEstimateTokens}
        color={CONTEXT_USAGE_COLORS.conversation}
        layout="intrinsic"
        data-testid={sectionIndex === undefined ? 'topic-token-bar' : 'section-token-bar'}
      />
      <span className="w-5 shrink-0 flex items-center justify-center" data-testid="topic-token-controls">
        {renderCompactionControls(topicIndex, sectionIndex, compaction)}
      </span>
    </div>
  );

  const renderBottom = () => {
    if (compactionTarget) {
      return (
        <TopicCompactionPanel
          baseDir={task.baseDir}
          taskId={task.id}
          target={compactionTarget.target}
          title={compactionTarget.title}
          onCancel={closeBottomPanel}
          onStarted={closeBottomPanel}
          topicFirstMessageId={topics[compactionTarget.target.topicIndex]?.messageIds[0]}
        />
      );
    }
    if (archivesOpen) {
      return <ArchiveList archives={archives} disabled={running || hasPendingCompactions} onSelect={requestRestore} onClose={closeBottomPanel} />;
    }
    return (
      <div className="px-3 py-1.5 border-t border-bg-tertiary-strong flex items-center gap-3 text-2xs text-text-muted">
        <span className="flex-1 truncate">{t('taskNavigation.topicMap.hint')}</span>
        {summary && (
          <span className="shrink-0 max-w-[45%] truncate">
            {t('taskNavigation.topicMap.updated', { time: formatRelativeTime(summary.generatedAt, i18n.language) })}
            {summary.model ? ` · ${summary.model}` : ''}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-start justify-center z-[100] pt-[10vh]" onClick={closeTopicMap}>
      <div
        ref={panelRef}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onClick={stopPropagation}
        className="bg-bg-secondary-light-strongest shadow-2xl rounded-md border border-bg-tertiary-strong w-[calc(1008px_+_2.2rem)] max-w-[94vw] max-h-[76vh] flex flex-col overflow-hidden focus:outline-none"
      >
        <div className="px-3 py-2 border-b border-bg-tertiary-strong flex items-center gap-2 min-w-0">
          {taskKey && <span className="shrink-0 font-mono text-2xs text-text-muted">{taskKey}</span>}
          <span className="flex-1 min-w-0 truncate text-xs font-medium uppercase text-text-primary">{taskName}</span>
          {nameLocked && (
            <Tooltip content={t('taskNavigation.topicMap.unlockTitle')}>
              <button type="button" className="shrink-0 text-text-muted hover:text-text-primary" onClick={handleUnlockTitle}>
                <VscLock className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          )}
          {archives.length > 0 && (
            <Tooltip content={running ? t('taskNavigation.compaction.taskRunning') : t('taskNavigation.compaction.archives.open')}>
              <span className="inline-flex shrink-0">
                <button
                  type="button"
                  aria-label={t('taskNavigation.compaction.archives.open')}
                  disabled={running || hasPendingCompactions}
                  onClick={() => {
                    setCompactionTarget(null);
                    setArchivesOpen(true);
                  }}
                  className="text-text-muted hover:text-text-primary disabled:opacity-50"
                >
                  <MdOutlineArchive className="w-4 h-4" />
                </button>
              </span>
            </Tooltip>
          )}
          {topics.length > 0 && (
            <Tooltip content={expanded.size > 0 ? t('taskNavigation.topicMap.collapseAll') : t('taskNavigation.topicMap.expandAll')}>
              <button
                type="button"
                aria-label={expanded.size > 0 ? t('taskNavigation.topicMap.collapseAll') : t('taskNavigation.topicMap.expandAll')}
                onClick={toggleAllTopics}
                className="shrink-0 text-text-muted hover:text-text-primary"
              >
                {expanded.size > 0 ? <MdUnfoldLess className="w-4 h-4" /> : <MdUnfoldMore className="w-4 h-4" />}
              </button>
            </Tooltip>
          )}
          <Tooltip content={t('taskNavigation.topicMap.regenerateTitle')}>
            <button
              type="button"
              aria-label={t('taskNavigation.topicMap.regenerateTitle')}
              disabled={regeneratingTitle || hasPendingCompactions}
              onClick={() => void handleRegenerateTitle()}
              className="shrink-0 text-text-muted hover:text-text-primary disabled:opacity-50"
            >
              <MdDriveFileRenameOutline className={clsx('w-4 h-4', regeneratingTitle && 'animate-pulse')} />
            </button>
          </Tooltip>
          <Tooltip content={t('taskNavigation.topicMap.regenerate')}>
            <button
              type="button"
              disabled={regenerating || hasPendingCompactions}
              onClick={() => void handleRegenerate()}
              className="shrink-0 text-text-muted hover:text-text-primary disabled:opacity-50"
            >
              <MdOutlineRefresh className={clsx('w-4 h-4', regenerating && 'animate-spin')} />
            </button>
          </Tooltip>
        </div>

        {nameLocked && (
          <div className="px-3 py-1.5 border-b border-bg-tertiary-strong text-2xs text-text-muted truncate">
            {t('taskNavigation.topicMap.titleLocked')}
            {summary?.title ? ` · ${summary.title}` : ''}
          </div>
        )}

        {summary?.description && (
          <div className="px-3 py-2 border-b border-bg-tertiary-strong">
            <TaskDescription description={summary.description} className="text-xs" />
          </div>
        )}

        <div
          ref={listRef}
          className="flex-1 overflow-y-auto overflow-x-hidden scrollbar-thin scrollbar-thumb-bg-tertiary scrollbar-track-bg-primary-light scrollbar-rounded py-1"
        >
          {topics.length === 0 ? (
            <div className="px-3 py-6 flex flex-col items-center gap-3 text-xs text-text-muted">
              <span>{t('taskNavigation.topicMap.empty')}</span>
              <button
                type="button"
                disabled={regenerating}
                onClick={() => void handleRegenerate()}
                className="px-2 py-1 rounded border border-border-default text-text-primary hover:bg-bg-tertiary disabled:opacity-50"
              >
                {t('taskNavigation.topicMap.generate')}
              </button>
            </div>
          ) : (
            rows.map((row) => {
              const connectorPart = connectorParts.get(row.key);
              if (row.kind === 'section') {
                const section = topics[row.topicIndex]?.sections?.[row.sectionIndex];
                return (
                  <div
                    key={row.key}
                    className="relative pl-[68px] pr-3 pt-1.5 pb-0.5 border-l-2 border-l-transparent flex items-start gap-2 text-2xs font-medium text-text-primary"
                  >
                    {connectorPart && <TopicConnector part={connectorPart} />}
                    <span className="flex-1 min-w-0">{row.summary}</span>
                    {renderTokenControls(
                      sectionEstimate(row.topicIndex, row.sectionIndex)?.tokens,
                      formatTopicTokenCount(sectionEstimate(row.topicIndex, row.sectionIndex)?.tokens),
                      row.topicIndex,
                      row.sectionIndex,
                      section?.compaction,
                    )}
                  </div>
                );
              }

              const index = navigableIndexes.get(row.key) ?? -1;
              const rowClassName = clsx(
                'cursor-pointer border-l-2',
                index === selectedIndex ? 'bg-bg-tertiary border-l-accent-primary' : 'border-l-transparent',
              );

              if (row.kind === 'topic') {
                const topic = topics[row.topicIndex];
                const isExpanded = expanded.has(row.topicIndex);
                return (
                  <div
                    key={row.key}
                    data-index={index}
                    onClick={() => setTopicExpanded(row.topicIndex, !isExpanded)}
                    className={clsx(rowClassName, 'relative px-3 py-1.5 flex items-start gap-1.5', topic.detached && 'opacity-60')}
                  >
                    {connectorPart && <TopicConnector part={connectorPart} />}
                    <TopicCaret expanded={isExpanded} />
                    <span className="mt-0.5 w-6 shrink-0 text-right text-2xs text-text-muted">{`${row.topicIndex + 1}.`}</span>
                    <span className="flex-1 min-w-0 text-xs text-text-primary">{topic.summary}</span>
                    {renderTokenControls(
                      topicEstimate(row.topicIndex)?.tokens,
                      topic.detached
                        ? t('taskNavigation.topicMap.compacted')
                        : t('taskNavigation.topicMap.messageTokens', {
                            count: topicEstimate(row.topicIndex)?.messageCount ?? (topic.compaction ? 1 : topic.messageIds.length),
                            tokens: formatTopicTokenCount(topicEstimate(row.topicIndex)?.tokens),
                          }),
                      row.topicIndex,
                      undefined,
                      topic.compaction,
                    )}
                  </div>
                );
              }

              if (row.kind === 'recap') {
                const lost = !!row.compaction.lost;
                const label = lost ? undefined : messageLabels.get(row.compaction.summaryMessageId);
                return (
                  <div
                    key={row.key}
                    data-index={index}
                    onClick={lost ? undefined : () => openRecap(row)}
                    className={clsx(lost ? 'border-l-2 border-l-transparent' : rowClassName, 'relative pl-[68px] pr-3 py-1 flex items-start gap-2 text-2xs')}
                  >
                    {connectorPart && <TopicConnector part={connectorPart} />}
                    <span className="shrink-0 font-semibold text-text-muted">{t('taskNavigation.compaction.recap')}</span>
                    <span className={clsx('flex-1 min-w-0 truncate text-text-muted', lost && 'italic')}>
                      {lost ? t('taskNavigation.compaction.recapLost') : label?.text || t('taskNavigation.topicMap.messageNotLoaded')}
                    </span>
                  </div>
                );
              }

              const label = messageLabels.get(row.messageId);
              return (
                <div
                  key={row.key}
                  data-index={index}
                  onClick={() => openMessage(row)}
                  className={clsx(rowClassName, 'relative pl-[68px] pr-3 py-1 flex items-center gap-2 text-2xs', !label && 'text-text-muted')}
                >
                  {connectorPart && <TopicConnector part={connectorPart} />}
                  <span
                    className="w-3 shrink-0 flex items-center justify-center text-text-muted"
                    title={label ? (label.role === 'user' ? t('taskNavigation.you') : t('taskNavigation.assistant')) : undefined}
                  >
                    {label && (label.role === 'user' ? <FaRegUser className="w-3 h-3" /> : <RiRobot2Line className="w-3 h-3" />)}
                  </span>
                  <span className="flex-1 min-w-0 truncate text-text-muted">{label?.text || t('taskNavigation.topicMap.messageNotLoaded')}</span>
                  {bookmarks[row.messageId] && <MdBookmark className="w-3.5 h-3.5 shrink-0 text-amber-400" aria-label={t('messages.bookmark')} />}
                </div>
              );
            })
          )}
        </div>

        {renderBottom()}
      </div>
    </div>
  );
};

type ArchiveListProps = {
  archives: CompactionArchiveInfo[];
  disabled: boolean;
  onSelect: (archive: CompactionArchiveInfo) => void;
  onClose: () => void;
};

/** Archived conversations of the task, newest first, docked at the bottom of the topic map. */
const ArchiveList = ({ archives, disabled, onSelect, onClose }: ArchiveListProps) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    containerRef.current?.querySelector<HTMLButtonElement>('[data-archive-id]')?.focus();
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const buttons = Array.from(containerRef.current?.querySelectorAll<HTMLButtonElement>('[data-archive-id]') ?? []);
      if (buttons.length === 0) {
        return;
      }
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      buttons[(current + step + buttons.length) % buttons.length]?.focus();
    }
  };

  return (
    <div ref={containerRef} onKeyDown={handleKeyDown} className="px-3 py-2 border-t border-bg-tertiary-strong flex flex-col gap-1 text-2xs text-text-muted">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-xs text-text-primary">{t('taskNavigation.compaction.archives.title')}</span>
        <button type="button" onClick={onClose} className="hover:text-text-primary">
          {t('taskNavigation.compaction.archives.back')}
        </button>
      </div>
      <div className="max-h-40 overflow-y-auto flex flex-col">
        {archives.map((archive) => (
          <button
            key={archive.id}
            type="button"
            data-archive-id={archive.id}
            disabled={disabled}
            onClick={() => onSelect(archive)}
            className="px-2 py-1 rounded flex items-center gap-3 text-left hover:bg-bg-tertiary focus:bg-bg-tertiary focus:outline-none disabled:opacity-50"
          >
            <span className="text-text-primary">{formatArchiveDate(archive.createdAt)}</span>
            <span>{t(`taskNavigation.compaction.archives.reasons.${archive.reason}`)}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
