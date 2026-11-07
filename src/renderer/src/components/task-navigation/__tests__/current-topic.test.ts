import { describe, expect, it } from 'vitest';

import { buildTopicLookup, getTopicForMessageId } from '../current-topic';

import type { Message, TaskTopic, TopicCompactionInfo } from '@common/types';

const compaction = (summaryMessageId: string, promptMessageId: string): TopicCompactionInfo => ({
  summaryMessageId,
  promptMessageId,
  id: summaryMessageId,
  level: 3,
  compactedAt: '2026-11-05T00:00:00.000Z',
  messageCount: 2,
  sourceCharacters: 100,
  summaryCharacters: 50,
});

const topics: TaskTopic[] = [
  {
    summary: 'Parent summary',
    messageIds: ['first', 'later', 'inside'],
    compaction: compaction('topic-summary', 'topic-prompt'),
    sections: [
      {
        summary: 'First section',
        startMessageId: 'first',
        compaction: compaction('first-summary', 'first-prompt'),
      },
      {
        summary: 'Later section',
        startMessageId: 'later',
        compaction: compaction('later-summary', 'later-prompt'),
      },
    ],
  },
  { summary: 'Unsectioned parent', messageIds: ['plain'] },
];

const message = (id: string, type = 'user'): Message => ({ id, type, content: '' }) as unknown as Message;

const FIRST_SECTION = {
  topicIndex: 0,
  sectionIndex: 0,
  title: 'First section',
};
const LATER_SECTION = {
  topicIndex: 0,
  sectionIndex: 1,
  title: 'Later section',
};
const UNSECTIONED = { topicIndex: 1, title: 'Unsectioned parent' };

describe('getTopicForMessageId', () => {
  const lookup = buildTopicLookup(topics, []);

  it.each([
    ['first section', 'first', FIRST_SECTION],
    ['later section', 'inside', LATER_SECTION],
    ['unsectioned parent', 'plain', UNSECTIONED],
    ['whole-topic recap', 'topic-summary', { topicIndex: 0, title: 'Parent summary' }],
    ['whole-topic prompt', 'topic-prompt', { topicIndex: 0, title: 'Parent summary' }],
    ['section recap', 'later-summary', LATER_SECTION],
    ['section prompt', 'later-prompt', LATER_SECTION],
    ['unknown', 'missing', null],
  ])('%s', (_, messageId, expected) => expect(getTopicForMessageId(lookup, messageId)).toEqual(expected));
});

describe('buildTopicLookup', () => {
  it('gives a message the topic map does not name the topic of the named message before it', () => {
    const lookup = buildTopicLookup(topics, [
      message('first'),
      message('tool-a', 'tool'),
      message('inside', 'response'),
      message('log-b', 'log'),
      message('plain'),
      message('tool-c', 'tool'),
    ]);

    expect(getTopicForMessageId(lookup, 'tool-a')).toEqual(FIRST_SECTION);
    expect(getTopicForMessageId(lookup, 'log-b')).toEqual(LATER_SECTION);
    expect(getTopicForMessageId(lookup, 'tool-c')).toEqual(UNSECTIONED);
  });

  it('gives messages before the first named one the topic of that one', () => {
    const lookup = buildTopicLookup(topics, [message('intro', 'response'), message('tool-0', 'tool'), message('first')]);

    expect(getTopicForMessageId(lookup, 'intro')).toEqual(FIRST_SECTION);
    expect(getTopicForMessageId(lookup, 'tool-0')).toEqual(FIRST_SECTION);
  });

  it('ignores the suffix the message list adds to a repeated id', () => {
    const lookup = buildTopicLookup(topics, [message('first'), message('tool-a', 'tool')]);

    expect(getTopicForMessageId(lookup, 'first#dup1')).toEqual(FIRST_SECTION);
    expect(getTopicForMessageId(lookup, 'tool-a#dup3')).toEqual(FIRST_SECTION);
  });

  it('places grouped messages and their children', () => {
    const group = {
      id: 'grp',
      type: 'group',
      content: '',
      group: { id: 'grp', name: 'Subagent' },
      children: [message('sub-1', 'response')],
    } as unknown as Message;
    const lookup = buildTopicLookup(topics, [message('inside', 'response'), group]);

    expect(getTopicForMessageId(lookup, 'grp')).toEqual(LATER_SECTION);
    expect(getTopicForMessageId(lookup, 'sub-1')).toEqual(LATER_SECTION);
  });

  it('leaves a message unplaced when no named message precedes or follows it', () => {
    expect(getTopicForMessageId(buildTopicLookup(topics, [message('alone')]), 'alone')).toBeNull();
  });
});
