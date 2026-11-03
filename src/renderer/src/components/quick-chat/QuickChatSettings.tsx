import { useTranslation } from 'react-i18next';
import { SettingsData, getQuickChatSettings, DEFAULT_QUICK_CHAT_SETTINGS, Model } from '@common/types';
import { getProviderModelId } from '@common/agent';

import { Section } from '@/components/common/Section';
import { Checkbox } from '@/components/common/Checkbox';
import { ModelSelectorWrapper } from '@/components/common/ModelSelectorWrapper';

type Props = { settings: SettingsData; setSettings: (settings: SettingsData) => void };
export const QuickChatSettings = ({ settings, setSettings }: Props) => {
  const { t } = useTranslation();
  const quickChat = getQuickChatSettings(settings);
  const update = (patch: Partial<typeof quickChat>) => setSettings({ ...settings, quickChat: { ...(settings.quickChat ?? {}), ...patch } });
  return (
    <Section title={t('quickChat.title')} className="space-y-3 px-4 py-5">
      <div>
        <ModelSelectorWrapper
          selectedModelId={quickChat.model}
          onChange={(model: Model | null) => update({ model: model ? getProviderModelId(model) : null })}
          labelOnNull={t('quickChat.defaultModel')}
          skipPreferredModelsUpdate
        />
        <button type="button" onClick={() => update({ model: DEFAULT_QUICK_CHAT_SETTINGS.model })}>
          {t('quickChat.defaultModel')}
        </button>
        <p className="text-xs text-text-muted">{t('quickChat.modelFallback')}</p>
      </div>
      <Checkbox
        checked={quickChat.includeRepoMappings}
        onChange={(checked) => update({ includeRepoMappings: checked })}
        label={t('quickChat.includeRepoMappings')}
      />
      <p className="text-xs text-text-muted">{t('quickChat.repoMappingsHint')}</p>
    </Section>
  );
};
