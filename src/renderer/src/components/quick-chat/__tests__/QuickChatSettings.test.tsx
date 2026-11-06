import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { QuickChatSettings } from '../QuickChatSettings';

import type { SettingsData } from '@common/types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/components/common/ModelSelectorWrapper', () => ({
  ModelSelectorWrapper: () => <div data-testid="model-selector" />,
}));

describe('QuickChatSettings', () => {
  const settings = {
    quickChat: {
      model: null,
      includeRepoMappings: false,
      reasoning: null,
    },
  } as unknown as SettingsData;

  it('renders the quick-chat section anchor and updates reasoning', () => {
    const setSettings = vi.fn();
    render(<QuickChatSettings settings={settings} setSettings={setSettings} />);

    expect(document.getElementById('quick-chat')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'settings.agent.reasoningDefault' }));
    fireEvent.click(screen.getByRole('option', { name: 'taskModelSettings.reasoningOptions.low' }));

    expect(setSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        quickChat: expect.objectContaining({ reasoning: 'low' }),
      }),
    );
  });

  it('sets reasoning to null when provider default is selected', () => {
    const setSettings = vi.fn();
    const reasoningSettings = {
      ...settings,
      quickChat: {
        ...settings.quickChat,
        reasoning: 'low',
      },
    } as SettingsData;
    render(<QuickChatSettings settings={reasoningSettings} setSettings={setSettings} />);

    fireEvent.click(screen.getByRole('button', { name: 'taskModelSettings.reasoningOptions.low' }));
    fireEvent.click(screen.getByRole('option', { name: 'settings.agent.reasoningDefault' }));

    expect(setSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        quickChat: expect.objectContaining({ reasoning: null }),
      }),
    );
  });
});
