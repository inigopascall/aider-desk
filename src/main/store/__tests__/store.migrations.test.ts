import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AIDER_DESK_COMMUNITY_EXTENSIONS_REPO_URLS, AIDER_DESK_EXTENSIONS_REPO_URL } from '@common/extensions';

const confData = vi.hoisted(() => new Map<string, unknown>());

vi.mock('conf', () => ({
  default: class {
    get = (key: string) => confData.get(key);
    set = (key: string, value: unknown) => {
      confData.set(key, value);
    };
  },
}));

vi.mock('@/logger', () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import { Store } from '../store';
import { migrateSettingsV23toV24Fork } from '../migrations/fork-v23-to-v24';

const CUSTOM_REPO = 'https://example.com/my/custom-extensions';

describe('Store settings migrations', () => {
  beforeEach(() => {
    confData.clear();
  });

  it('migrates persisted v22 settings through the full chain to v24', async () => {
    confData.set('settingsVersion', 22);
    confData.set('settings', {
      language: 'en',
      performanceMode: false,
      streamFlushIntervalMs: 250,
      extensions: {
        disabled: ['a.ts'],
        repositories: [
          'https://github.com/hotovo/aider-desk-extensions',
          AIDER_DESK_EXTENSIONS_REPO_URL,
          AIDER_DESK_COMMUNITY_EXTENSIONS_REPO_URLS[0],
          CUSTOM_REPO,
        ],
      },
    });

    await new Store().init();

    const settings = confData.get('settings') as Record<string, any>;
    expect(confData.get('settingsVersion')).toBe(24);
    expect(settings.performanceMode).toBeUndefined();
    expect(settings.streamFlushIntervalMs).toBeUndefined();
    expect(settings.disableCssStreamingAnimations).toBe(false);
    expect(settings.extensions.repositories).toBeUndefined();
    expect(settings.extensions.customRepositories).toEqual([CUSTOM_REPO]);
    expect(settings.extensions.disabled).toEqual(['a.ts']);
  });

  it('applies the extension transformation to persisted v23 settings and keeps fork fields', async () => {
    confData.set('settingsVersion', 23);
    confData.set('settings', {
      language: 'en',
      disableCssStreamingAnimations: false,
      extensions: {
        disabled: ['b.ts'],
        repositories: [AIDER_DESK_EXTENSIONS_REPO_URL, CUSTOM_REPO],
      },
    });

    await new Store().init();

    const settings = confData.get('settings') as Record<string, any>;
    expect(confData.get('settingsVersion')).toBe(24);
    expect(settings.disableCssStreamingAnimations).toBe(false);
    expect(settings.extensions.customRepositories).toEqual([CUSTOM_REPO]);
    expect(settings.extensions.disabled).toEqual(['b.ts']);
    expect(settings.extensions.repositories).toBeUndefined();
  });

  it('is idempotent when the v23 to v24 migration is applied twice', () => {
    const input = {
      language: 'en',
      extensions: {
        disabled: ['c.ts'],
        repositories: [AIDER_DESK_EXTENSIONS_REPO_URL, CUSTOM_REPO],
      },
    };

    const once = migrateSettingsV23toV24Fork(input);
    const twice = migrateSettingsV23toV24Fork(once);

    expect(twice).toEqual(once);
  });
});
