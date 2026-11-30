import { isAssistantGroupMessage, isGroupMessage } from '@common/types';

import type { Message, TaskTopic, TopicCompactionInfo } from '@common/types';

export type CurrentTopic = {
  topicIndex: number;
  sectionIndex?: number;
  title: string;
};

/** Topic, or topic section, of each message id in the conversation. */
export type TopicLookup = ReadonlyMap<string, CurrentTopic>;

/** Suffix the message list adds to a repeated id to keep its item keys unique. */
const DUPLICATE_ID_SUFFIX = /#dup\d+$/;

/**
 * Topic or section of every message the topic map names. In a sectioned topic a message belongs to the last section that
 * starts at or before it. The marker and recap of a compaction belong to the topic or section they stand in for.
 */
const mapNamedMessages = (topics: TaskTopic[]): Map<string, CurrentTopic> => {
  const named = new Map<string, CurrentTopic>();
  const addCompaction = (compaction: TopicCompactionInfo | undefined, owner: CurrentTopic) => {
    if (compaction) {
      named.set(compaction.summaryMessageId, owner);
      named.set(compaction.promptMessageId, owner);
    }
  };

  topics.forEach((topic, topicIndex) => {
    const parent: CurrentTopic = { topicIndex, title: topic.summary };
    const sections = (topic.sections ?? []).map(
      (section, sectionIndex): CurrentTopic => ({
        topicIndex,
        sectionIndex,
        title: section.summary,
      }),
    );
    const sectionStarts = new Map<string, number>();
    (topic.sections ?? []).forEach((section, sectionIndex) => sectionStarts.set(section.startMessageId, sectionIndex));

    let current = parent;
    for (const messageId of topic.messageIds) {
      const start = sectionStarts.get(messageId);
      if (start !== undefined) {
        current = sections[start];
      }
      if (!named.has(messageId)) {
        named.set(messageId, current);
      }
    }

    addCompaction(topic.compaction, parent);
    (topic.sections ?? []).forEach((section, sectionIndex) => addCompaction(section.compaction, sections[sectionIndex]));
  });
  return named;
};

/**
 * Places every message of the conversation in a topic. A message the topic map does not name, such as a tool call, a log
 * or a message newer than the map, belongs with the nearest named message before it; messages before the first named one
 * belong with that one. The messages must be in conversation order.
 */
export const buildTopicLookup = (topics: TaskTopic[], messages: Message[]): TopicLookup => {
  const named = mapNamedMessages(topics);
  const lookup = new Map(named);
  let current: CurrentTopic | undefined;
  const leading: string[] = [];

  const visit = (message: Message) => {
    const own = named.get(message.id);
    if (own) {
      current = own;
      leading.forEach((id) => lookup.set(id, own));
      leading.length = 0;
    } else if (current) {
      lookup.set(message.id, current);
    } else {
      leading.push(message.id);
    }

    if (isGroupMessage(message)) {
      message.children.forEach(visit);
    } else if (isAssistantGroupMessage(message)) {
      if (message.responseMessage) {
        visit(message.responseMessage);
      }
      message.toolMessages.forEach(visit);
    }
  };

  messages.forEach(visit);
  return lookup;
};

export const getTopicForMessageId = (lookup: TopicLookup, messageId: string): CurrentTopic | null =>
  lookup.get(messageId) ?? lookup.get(messageId.replace(DUPLICATE_ID_SUFFIX, '')) ?? null;

/**
 * Topic of the message being read: of the top-level rendered messages on screen, taken in their on-screen order, the last
 * one whose top is at or above the reading line, or the first one when none is. A virtualised list reuses its item
 * elements, so their order in the document says nothing about their order in the conversation. When that message cannot
 * be placed, such as a workflow panel, the messages above it on screen are tried. Null when nothing on screen can be
 * placed.
 */
export const findTopicAtReadingLine = (container: HTMLElement, lookup: TopicLookup, readingLine: number): CurrentTopic | null => {
  const containerRect = container.getBoundingClientRect();
  const items = Array.from(container.querySelectorAll<HTMLElement>('[data-message-id]'))
    .filter((element) => !element.parentElement?.closest('[data-message-id]'))
    .map((element) => ({
      id: element.dataset.messageId ?? '',
      rect: element.getBoundingClientRect(),
    }))
    .filter(({ rect }) => rect.bottom > rect.top && rect.bottom > containerRect.top && rect.top < containerRect.bottom)
    .sort((first, second) => first.rect.top - second.rect.top);
  if (items.length === 0) {
    return null;
  }

  let index = 0;
  items.forEach((item, position) => {
    if (item.rect.top <= readingLine) {
      index = position;
    }
  });
  for (let position = index; position >= 0; position -= 1) {
    const topic = getTopicForMessageId(lookup, items[position].id);
    if (topic) {
      return topic;
    }
  }
  return null;
};
