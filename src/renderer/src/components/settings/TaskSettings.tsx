import { useCallback, useState } from 'react';
import {
  Mode,
  SettingsData,
  ContextCompactionType,
  Model,
  WorkingMode,
  RepositoryMappingsSettings,
  getRepositoryMappingsSettings,
  ProjectData,
} from '@common/types';
import { useTranslation } from 'react-i18next';
import { AiFillFolderOpen } from 'react-icons/ai';
import { IoGitBranch } from 'react-icons/io5';
import { getProviderModelId } from '@common/agent';

import { Checkbox } from '../common/Checkbox';
import { Section } from '../common/Section';
import { InfoIcon } from '../common/InfoIcon';
import { Select, Option } from '../common/Select';
import { Slider } from '../common/Slider';
import { ModelSelectorWrapper } from '../common/ModelSelectorWrapper';
import { ItemConfig, ItemSelector } from '../common/ItemSelector';
import { ChipListInput } from '../common/ChipListInput';

import { useModes } from '@/hooks/useModes';
import { Input } from '@/components/common/Input';
import { Tooltip } from '@/components/ui/Tooltip';
import { TaskNavigationSettings } from '@/components/task-navigation/TaskNavigationSettings';
import { QuickChatSettings } from '@/components/quick-chat/QuickChatSettings';
import { getPathBasename } from '@/utils/path-utils';

const WORKING_MODE_ITEMS: ItemConfig<WorkingMode>[] = [
  {
    value: 'local',
    icon: AiFillFolderOpen,
    labelKey: 'workingMode.local',
    tooltipKey: 'workingModeTooltip.local',
  },
  {
    value: 'worktree',
    icon: IoGitBranch,
    labelKey: 'workingMode.worktree',
    tooltipKey: 'workingModeTooltip.worktree',
  },
];

type Props = {
  settings: SettingsData;
  setSettings: (settings: SettingsData) => void;
  openProjects?: ProjectData[];
  outlineRulesByProject?: Record<string, string[]>;
  onOutlineRulesForProjectChange?: (baseDir: string, rules: string[]) => void;
};

export const TaskSettings = ({ settings, setSettings, openProjects = [], outlineRulesByProject = {}, onOutlineRulesForProjectChange }: Props) => {
  const { t } = useTranslation();
  const projectRulesDescription = t('settings.repositoryMappings.outlineRulesProjectsDescription');

  const handleSmartTaskStateChange = (checked: boolean) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        smartTaskState: checked,
      },
    });
  };

  const handleAutoGenerateTaskNameChange = (checked: boolean) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        autoGenerateTaskName: checked,
      },
    });
  };

  const handleShowTaskStateActionsChange = (checked: boolean) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        showTaskStateActions: checked,
      },
    });
  };

  const handleAllowSubSubTasksChange = (checked: boolean) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        allowSubSubTasks: checked,
      },
    });
  };

  const handleAddSymlinkFolder = (folder: string) => {
    const currentFolders = settings.taskSettings.worktreeSymlinkFolders || [];
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        worktreeSymlinkFolders: [...currentFolders, folder],
      },
    });
  };

  const handleRemoveSymlinkFolder = (folder: string) => {
    const currentFolders = settings.taskSettings.worktreeSymlinkFolders || [];
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        worktreeSymlinkFolders: currentFolders.filter((f) => f !== folder),
      },
    });
  };

  const handleWorktreePostCreateCommandChange = (command: string) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        worktreePostCreateCommand: command,
      },
    });
  };

  const handleCompactingThresholdPercentageChange = (value: number) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        contextCompactingThreshold: {
          ...settings.taskSettings.contextCompactingThreshold,
          percentage: Math.round(value),
        },
      },
    });
  };

  const handleCompactingThresholdTokensChange = (value: string) => {
    const numValue = parseInt(value, 10);
    if (isNaN(numValue) || numValue < 0) {
      return;
    }
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        contextCompactingThreshold: {
          ...settings.taskSettings.contextCompactingThreshold,
          tokens: numValue,
        },
      },
    });
  };

  const handleCompactionTypeChange = (value: ContextCompactionType) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        contextCompactionType: value,
      },
    });
  };

  const handleContextModelChange = (model: Model | null) => {
    const modelKey = settings.taskSettings.contextCompactionType === ContextCompactionType.Handoff ? 'handoffModel' : 'compactionModel';
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        [modelKey]: model ? getProviderModelId(model) : null,
      },
    });
  };

  const handleTaskNameModelChange = (model: Model | null) => {
    const modelId = model ? getProviderModelId(model) : null;
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        taskNameModel: modelId,
      },
    });
  };

  const handleTaskStateModelChange = (model: Model | null) => {
    const modelId = model ? getProviderModelId(model) : null;
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        taskStateModel: modelId,
      },
    });
  };

  const handleCommitMessageModelChange = (model: Model | null) => {
    const modelId = model ? getProviderModelId(model) : null;
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        commitMessageModel: modelId,
      },
    });
  };

  const mappings = getRepositoryMappingsSettings(settings);
  const [pathRulesText, setPathRulesText] = useState(() => mappings.laravelPathRules.map((rule) => `${rule.from} => ${rule.to}`).join('\n'));
  const [outlineRulesText, setOutlineRulesText] = useState(() => mappings.outlineRules.join('\n'));

  const updateMappings = (patch: Partial<RepositoryMappingsSettings>) =>
    setSettings({
      ...settings,
      repositoryMappings: { ...settings.repositoryMappings, ...patch },
    });

  const handlePathRulesBlur = () => {
    const laravelPathRules = pathRulesText
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => {
        const separator = line.indexOf('=>');
        if (separator === -1) {
          return null;
        }
        const from = line.slice(0, separator).trim();
        const to = line.slice(separator + 2).trim();
        return from ? { from, to } : null;
      })
      .filter((rule): rule is { from: string; to: string } => rule !== null);
    updateMappings({ laravelPathRules });
  };

  const modes = useModes();
  const taskModeOptions: Option[] = modes.map((mode) => ({ value: mode.value, label: t(mode.labelKey) }));
  const defaultTaskModeOptions: Option[] = [{ label: t('settings.tasks.defaultTaskModeLast'), value: 'last' }, ...taskModeOptions];

  const handleDefaultTaskModeChange = (mode: string) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        defaultTaskMode: mode as Mode | 'last',
      },
    });
  };

  const handleDefaultProjectModeChange = (mode: string) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        defaultProjectMode: mode as Mode,
      },
    });
  };

  const handleDefaultWorkingModeChange = useCallback(
    (mode: WorkingMode) => {
      setSettings({
        ...settings,
        taskSettings: {
          ...settings.taskSettings,
          defaultWorkingMode: mode,
        },
      });
    },
    [settings, setSettings],
  );

  const handleWorktreeBranchPrefixChange = (value: string) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        worktreeBranchPrefix: value,
      },
    });
  };

  const handleRenameBranchOnNameGenerationChange = (checked: boolean) => {
    setSettings({
      ...settings,
      taskSettings: {
        ...settings.taskSettings,
        renameBranchOnNameGeneration: checked,
      },
    });
  };

  return (
    <div className="space-y-6 flex flex-col">
      <Section title={t('settings.tasks.title')} className="px-4 py-5">
        <div className="space-y-3">
          <div className="space-y-2">
            <div className="flex items-start gap-1">
              <Checkbox
                id="smart-task-state"
                checked={settings.taskSettings.smartTaskState}
                onChange={handleSmartTaskStateChange}
                label={t('settings.tasks.smartTaskState')}
              />
              <InfoIcon tooltip={t('settings.tasks.smartTaskStateTooltip')} />
            </div>
            {settings.taskSettings.smartTaskState && (
              <div className="ml-6 flex items-center gap-1">
                <div className="w-64 p-2 bg-bg-secondary-light border-2 border-border-default rounded focus-within:outline-none focus-within:border-border-light">
                  <ModelSelectorWrapper
                    className="w-full justify-between"
                    selectedModelId={settings.taskSettings.taskStateModel || null}
                    onChange={handleTaskStateModelChange}
                    labelOnNull={t('settings.tasks.inheritModel')}
                    skipPreferredModelsUpdate
                  />
                </div>
                <InfoIcon tooltip={t('settings.tasks.taskStateModelTooltip')} />
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-start gap-1">
              <Checkbox
                id="auto-generate-task-name"
                checked={settings.taskSettings?.autoGenerateTaskName ?? true}
                onChange={handleAutoGenerateTaskNameChange}
                label={t('settings.tasks.autoGenerateTaskName')}
              />
              <InfoIcon tooltip={t('settings.tasks.autoGenerateTaskNameTooltip')} />
            </div>
            {settings.taskSettings?.autoGenerateTaskName && (
              <div className="ml-6 flex items-center gap-1">
                <div className="w-64 p-2 bg-bg-secondary-light border-2 border-border-default rounded focus-within:outline-none focus-within:border-border-light">
                  <ModelSelectorWrapper
                    className="w-full justify-between"
                    selectedModelId={settings.taskSettings.taskNameModel || null}
                    onChange={handleTaskNameModelChange}
                    labelOnNull={t('settings.tasks.inheritModel')}
                    skipPreferredModelsUpdate
                  />
                </div>
                <InfoIcon tooltip={t('settings.tasks.taskNameModelTooltip')} />
              </div>
            )}
          </div>

          <div className="flex items-start gap-1">
            <Checkbox
              id="show-task-state-actions"
              checked={settings.taskSettings?.showTaskStateActions ?? true}
              onChange={handleShowTaskStateActionsChange}
              label={t('settings.tasks.showTaskStateActions')}
            />
            <InfoIcon tooltip={t('settings.tasks.showTaskStateActionsTooltip')} />
          </div>

          <div className="flex items-start gap-1">
            <Checkbox
              id="allow-sub-sub-tasks"
              checked={settings.taskSettings?.allowSubSubTasks ?? false}
              onChange={handleAllowSubSubTasksChange}
              label={t('settings.tasks.allowSubSubTasks')}
            />
            <InfoIcon tooltip={t('settings.tasks.allowSubSubTasksTooltip')} />
          </div>

          <div className="flex gap-4">
            <div className="flex-1 min-w-48">
              <div className="flex items-center gap-1 mb-1">
                <label className="text-xs text-text-primary font-medium">{t('settings.tasks.defaultTaskMode')}</label>
                <InfoIcon tooltip={t('settings.tasks.defaultTaskModeTooltip')} />
              </div>
              <Select
                className="w-56"
                options={defaultTaskModeOptions}
                value={settings.taskSettings.defaultTaskMode ?? 'last'}
                onChange={handleDefaultTaskModeChange}
                size="sm"
              />
            </div>
            <div className="flex-1 min-w-48">
              <div className="flex items-center gap-1 mb-1">
                <label className="text-xs text-text-primary font-medium">{t('settings.tasks.defaultProjectMode')}</label>
                <InfoIcon tooltip={t('settings.tasks.defaultProjectModeTooltip')} />
              </div>
              <Select
                className="w-56"
                options={taskModeOptions}
                value={settings.taskSettings.defaultProjectMode ?? 'agent'}
                onChange={handleDefaultProjectModeChange}
                size="sm"
              />
            </div>
          </div>
        </div>
      </Section>

      <Section title={t('settings.tasks.auxiliaryModelsTitle')}>
        <div className="px-4 py-3 pt-4">
          <div className="text-2xs text-text-muted mb-4">{t('settings.tasks.auxiliaryModelsDescription')}</div>
          <div className="space-y-1">
            <div className="flex items-center gap-1">
              <label className="text-xs text-text-primary font-medium">{t('settings.tasks.commitMessageModel')}</label>
              <InfoIcon tooltip={t('settings.tasks.commitMessageModelTooltip')} />
            </div>
            <div className="w-64 p-2 bg-bg-secondary-light border-2 border-border-default rounded focus-within:outline-none focus-within:border-border-light">
              <ModelSelectorWrapper
                className="w-full justify-between"
                selectedModelId={settings.taskSettings.commitMessageModel || null}
                onChange={handleCommitMessageModelChange}
                labelOnNull={t('settings.tasks.inheritModel')}
                skipPreferredModelsUpdate
              />
            </div>
          </div>
        </div>
      </Section>

      <Section id="context" title={t('settings.tasks.contextManagement')}>
        <div className="px-4 py-3 pt-4">
          <div className="flex gap-16 items-start mb-4">
            <div className="flex-1">
              <div className="flex items-center gap-3">
                <Slider
                  min={0}
                  max={100}
                  step={1}
                  value={settings.taskSettings.contextCompactingThreshold.percentage}
                  onChange={handleCompactingThresholdPercentageChange}
                  showValue={false}
                  size="sm"
                  className="flex-1"
                  label={
                    <div className="flex items-center gap-1 mb-2">
                      <label className="text-xs text-text-primary font-medium">{t('settings.tasks.contextCompactingThreshold')}</label>
                      <InfoIcon tooltip={t('settings.tasks.contextCompactingThresholdTooltip')} />
                    </div>
                  }
                />
                <span className="text-xs text-text-primary font-medium text-right">
                  {settings.taskSettings.contextCompactingThreshold.percentage === 0
                    ? t('settings.tasks.contextCompactingThresholdOff')
                    : `${settings.taskSettings.contextCompactingThreshold.percentage}%`}
                </span>
              </div>
            </div>

            <Input
              type="number"
              min={0}
              step={10000}
              value={settings.taskSettings.contextCompactingThreshold.tokens}
              onChange={(e) => handleCompactingThresholdTokensChange(e.target.value)}
              label={
                <div className="flex items-center gap-1">
                  <label className="text-xs text-text-primary font-medium">{t('settings.tasks.contextCompactingThresholdTokens')}</label>
                  <InfoIcon tooltip={t('settings.tasks.contextCompactingThresholdTokensTooltip')} />
                </div>
              }
              wrapperClassName="flex-1"
            />
          </div>

          <div className="text-2xs text-text-muted mb-4">{t('settings.tasks.contextCompactingThresholdLowerNote')}</div>

          <div className="flex flex-col gap-6 lg:flex-row lg:gap-16 items-start">
            <div className="flex-1">
              <div className="flex items-center gap-1 mb-2">
                <label className="text-xs text-text-primary font-medium">{t('settings.tasks.contextCompactionType')}</label>
                <InfoIcon tooltip={t('settings.tasks.contextCompactionTypeTooltip')} />
              </div>

              <div className="flex gap-2">
                <Tooltip content={t('settings.tasks.contextCompactionTypeCompactTooltip')}>
                  <button
                    onClick={() => handleCompactionTypeChange(ContextCompactionType.Compact)}
                    className={`w-[100px] px-3 py-1.5 text-xs rounded border transition-colors ${
                      settings.taskSettings.contextCompactionType === ContextCompactionType.Compact
                        ? 'bg-bg-primary border-border-light text-text-primary'
                        : 'bg-bg-secondary border-border-default text-text-muted hover:border-border-light hover:text-text-primary'
                    }`}
                  >
                    {t('settings.tasks.contextCompactionTypeCompact')}
                  </button>
                </Tooltip>
                <Tooltip content={t('settings.tasks.contextCompactionTypeSmartTooltip')}>
                  <button
                    onClick={() => handleCompactionTypeChange(ContextCompactionType.Smart)}
                    className={`w-[100px] px-3 py-1.5 text-xs rounded border transition-colors ${
                      settings.taskSettings.contextCompactionType === ContextCompactionType.Smart
                        ? 'bg-bg-primary border-border-light text-text-primary'
                        : 'bg-bg-secondary border-border-default text-text-muted hover:border-border-light hover:text-text-primary'
                    }`}
                  >
                    {t('settings.tasks.contextCompactionTypeSmart')}
                  </button>
                </Tooltip>
                <Tooltip content={t('settings.tasks.contextCompactionTypeHandoffTooltip')}>
                  <button
                    onClick={() => handleCompactionTypeChange(ContextCompactionType.Handoff)}
                    className={`w-[100px] px-3 py-1.5 text-xs rounded border transition-colors ${
                      settings.taskSettings.contextCompactionType === ContextCompactionType.Handoff
                        ? 'bg-bg-primary border-border-light text-text-primary'
                        : 'bg-bg-secondary border-border-default text-text-muted hover:border-border-light hover:text-text-primary'
                    }`}
                  >
                    {t('settings.tasks.contextCompactionTypeHandoff')}
                  </button>
                </Tooltip>
              </div>
            </div>
            {settings.taskSettings.contextCompactionType !== ContextCompactionType.Smart && (
              <div className="flex-1 space-y-2">
                <div className="flex items-center gap-1">
                  <label className="text-xs text-text-primary font-medium">
                    {t(
                      settings.taskSettings.contextCompactionType === ContextCompactionType.Handoff
                        ? 'settings.tasks.handoffModel'
                        : 'settings.tasks.compactionModel',
                    )}
                  </label>
                  <InfoIcon tooltip={t('settings.tasks.contextModelTooltip')} />
                </div>
                <div className="w-64 p-2 bg-bg-secondary-light border-2 border-border-default rounded focus-within:outline-none focus-within:border-border-light">
                  <ModelSelectorWrapper
                    className="w-full justify-between"
                    selectedModelId={
                      (settings.taskSettings.contextCompactionType === ContextCompactionType.Handoff
                        ? settings.taskSettings.handoffModel
                        : settings.taskSettings.compactionModel) || null
                    }
                    onChange={handleContextModelChange}
                    labelOnNull={t('settings.tasks.useCurrentTaskModel')}
                    skipPreferredModelsUpdate
                    usePortal
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </Section>

      <Section title={t('settings.repositoryMappings.title')}>
        <div className="px-4 py-3 pt-4 space-y-3">
          <div className="text-2xs text-text-muted mb-4">{t('settings.repositoryMappings.description')}</div>

          <div className="flex items-start gap-1">
            <Checkbox
              id="repository-mappings-auto-regenerate"
              checked={mappings.autoRegenerate}
              onChange={(checked) => updateMappings({ autoRegenerate: checked })}
              label={t('settings.repositoryMappings.autoRegenerate')}
            />
            <InfoIcon tooltip={t('settings.repositoryMappings.autoRegenerateTooltip')} />
          </div>

          <div className="space-y-2">
            <div className="flex items-start gap-1">
              <Checkbox
                id="repository-mappings-outline-enabled"
                checked={mappings.outlineEnabled}
                onChange={(checked) => updateMappings({ outlineEnabled: checked })}
                label={t('settings.repositoryMappings.outlineEnabled')}
              />
              <InfoIcon tooltip={t('settings.repositoryMappings.outlineEnabledTooltip')} />
            </div>
            {mappings.outlineEnabled && (
              <div className="ml-6 space-y-3">
                <div className="flex items-start gap-1">
                  <Checkbox
                    id="repository-mappings-outline-descriptions"
                    checked={mappings.outlineDescriptions}
                    onChange={(checked) => updateMappings({ outlineDescriptions: checked })}
                    label={t('settings.repositoryMappings.outlineDescriptions')}
                  />
                  <InfoIcon tooltip={t('settings.repositoryMappings.outlineDescriptionsTooltip')} />
                </div>
                <Input
                  type="number"
                  value={mappings.outlineMaxTokens}
                  onChange={(e) => updateMappings({ outlineMaxTokens: Number(e.target.value) })}
                  label={
                    <div className="flex items-center gap-1">
                      <label className="text-xs text-text-primary font-medium">{t('settings.repositoryMappings.outlineMaxTokens')}</label>
                      <InfoIcon tooltip={t('settings.repositoryMappings.outlineMaxTokensTooltip')} />
                    </div>
                  }
                />
                <div className="flex flex-col gap-1">
                  <label htmlFor="repository-mappings-outline-rules" className="text-xs text-text-primary font-medium">
                    {t('settings.repositoryMappings.outlineRules')} <InfoIcon tooltip={t('settings.repositoryMappings.outlineRulesTooltip')} />
                  </label>
                  <textarea
                    id="repository-mappings-outline-rules"
                    className="w-full font-mono bg-bg-secondary-light border-2 border-border-default rounded p-2 text-xs"
                    rows={4}
                    value={outlineRulesText}
                    onChange={(e) => setOutlineRulesText(e.target.value)}
                    onBlur={() =>
                      updateMappings({
                        outlineRules: getRepositoryMappingsSettings({
                          repositoryMappings: { outlineRules: outlineRulesText.split('\n') },
                        }).outlineRules,
                      })
                    }
                  />
                  {!!openProjects.length && <div className="text-2xs text-text-muted">{projectRulesDescription}</div>}
                  {openProjects.map((project) => {
                    const id = `repository-mappings-outline-rules-${project.baseDir}`;
                    return (
                      <div key={project.baseDir} className="flex flex-col gap-1">
                        <label htmlFor={id} title={project.baseDir} className="text-xs text-text-primary font-medium">
                          {getPathBasename(project.baseDir)}
                        </label>
                        <textarea
                          id={id}
                          className="w-full font-mono bg-bg-secondary-light border-2 border-border-default rounded p-2 text-xs"
                          rows={4}
                          value={(outlineRulesByProject[project.baseDir] ?? []).join('\n')}
                          onChange={(e) => onOutlineRulesForProjectChange?.(project.baseDir, e.target.value.split('\n'))}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <Input
            type="number"
            value={mappings.maxTokens}
            onChange={(e) => updateMappings({ maxTokens: Number(e.target.value) })}
            label={
              <div className="flex items-center gap-1">
                <label className="text-xs text-text-primary font-medium">{t('settings.repositoryMappings.maxTokens')}</label>
                <InfoIcon tooltip={t('settings.repositoryMappings.maxTokensTooltip')} />
              </div>
            }
          />

          <div className="space-y-3">
            <div className="flex items-start gap-1">
              <Checkbox
                id="repository-mappings-laravel-enabled"
                checked={mappings.laravelEnabled}
                onChange={(checked) => updateMappings({ laravelEnabled: checked })}
                label={t('settings.repositoryMappings.laravelEnabled')}
              />
              <InfoIcon tooltip={t('settings.repositoryMappings.laravelEnabledTooltip')} />
            </div>
            {mappings.laravelEnabled && (
              <div className="ml-6 space-y-3">
                <Input
                  value={mappings.laravelCommandTemplate}
                  onChange={(e) => updateMappings({ laravelCommandTemplate: e.target.value })}
                  label={
                    <div className="flex items-center gap-1">
                      <label className="text-xs text-text-primary font-medium">{t('settings.repositoryMappings.laravelCommandTemplate')}</label>
                      <InfoIcon tooltip={t('settings.repositoryMappings.laravelCommandTemplateTooltip')} />
                    </div>
                  }
                  className="w-full font-mono"
                />
                <div className="flex flex-col gap-1">
                  <label className="text-xs text-text-primary font-medium">
                    {t('settings.repositoryMappings.laravelPathRules')} <InfoIcon tooltip={t('settings.repositoryMappings.laravelPathRulesTooltip')} />
                  </label>
                  <textarea
                    className="w-full font-mono bg-bg-secondary-light border-2 border-border-default rounded p-2 text-xs"
                    rows={3}
                    value={pathRulesText}
                    onChange={(e) => setPathRulesText(e.target.value)}
                    onBlur={handlePathRulesBlur}
                  />
                </div>
                <Input
                  value={mappings.laravelPreExportCommand}
                  onChange={(e) => updateMappings({ laravelPreExportCommand: e.target.value })}
                  label={
                    <div className="flex items-center gap-1">
                      <label className="text-xs text-text-primary font-medium">{t('settings.repositoryMappings.laravelPreExportCommand')}</label>
                      <InfoIcon tooltip={t('settings.repositoryMappings.laravelPreExportCommandTooltip')} />
                    </div>
                  }
                  className="w-full font-mono"
                />
                <Input
                  type="number"
                  value={mappings.laravelTimeoutSeconds}
                  onChange={(e) => updateMappings({ laravelTimeoutSeconds: Number(e.target.value) })}
                  label={
                    <div className="flex items-center gap-1">
                      <label className="text-xs text-text-primary font-medium">{t('settings.repositoryMappings.laravelTimeoutSeconds')}</label>
                      <InfoIcon tooltip={t('settings.repositoryMappings.laravelTimeoutSecondsTooltip')} />
                    </div>
                  }
                />
              </div>
            )}
          </div>
        </div>
      </Section>

      <Section id="worktree" title={t('settings.tasks.worktree')}>
        <div className="px-4 py-3 pt-4 space-y-3">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1">
                <label className="text-xs text-text-primary font-medium">{t('settings.tasks.defaultWorkingMode')}</label>
                <InfoIcon tooltip={t('settings.tasks.defaultWorkingModeTooltip')} />
              </div>
              <ItemSelector
                items={WORKING_MODE_ITEMS}
                selectedValue={settings.taskSettings.defaultWorkingMode || 'local'}
                onChange={handleDefaultWorkingModeChange}
                minWidth={120}
              />
            </div>

            <div className="flex flex-col gap-1 items-start">
              <Input
                value={settings.taskSettings.worktreeBranchPrefix ?? 'aider-desk/task/'}
                label={
                  <div className="flex items-center gap-1">
                    <label className="text-xs text-text-primary font-medium">{t('settings.tasks.worktreeBranchPrefix')}</label>
                    <InfoIcon tooltip={t('settings.tasks.worktreeBranchPrefixTooltip')} />
                  </div>
                }
                onChange={(e) => handleWorktreeBranchPrefixChange(e.target.value)}
                placeholder={t('settings.tasks.worktreeBranchPrefixPlaceholder')}
                size="sm"
                wrapperClassName="w-64"
              />
            </div>

            <div className="flex items-start gap-1">
              <Checkbox
                id="rename-branch-on-name-generation"
                checked={settings.taskSettings?.renameBranchOnNameGeneration ?? true}
                onChange={handleRenameBranchOnNameGenerationChange}
                label={t('settings.tasks.renameBranchOnNameGeneration')}
              />
              <InfoIcon tooltip={t('settings.tasks.renameBranchOnNameGenerationTooltip')} />
            </div>

            <div className="mt-2">
              <ChipListInput
                label={
                  <div className="flex items-center gap-1">
                    {t('settings.tasks.worktreeSymlinkFoldersLabel')}
                    <InfoIcon tooltip={t('settings.tasks.worktreeSymlinkFoldersTooltip')} />
                  </div>
                }
                items={settings.taskSettings.worktreeSymlinkFolders || []}
                onAdd={handleAddSymlinkFolder}
                onRemove={handleRemoveSymlinkFolder}
                placeholder={t('settings.tasks.symlinkFolderPlaceholder')}
                addLabel={t('settings.tasks.addSymlinkFolder')}
                removeTooltip={t('settings.tasks.removeSymlinkFolder')}
                emptyLabel={t('settings.tasks.noSymlinkFolders')}
              />
            </div>

            <div className="mt-2">
              <Input
                label={
                  <div className="flex items-center gap-1">
                    <label className="text-xs text-text-primary font-medium">{t('settings.tasks.worktreePostCreateCommandLabel')}</label>
                    <InfoIcon tooltip={t('settings.tasks.worktreePostCreateCommandTooltip')} />
                  </div>
                }
                value={settings.taskSettings.worktreePostCreateCommand || ''}
                onChange={(e) => handleWorktreePostCreateCommandChange(e.target.value)}
                placeholder={t('settings.tasks.worktreePostCreateCommandPlaceholder')}
                size="sm"
              />
            </div>
          </div>
        </div>
      </Section>
      <TaskNavigationSettings settings={settings} setSettings={setSettings} />
      <QuickChatSettings settings={settings} setSettings={setSettings} />
    </div>
  );
};
