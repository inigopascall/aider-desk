import type { LogAction, LogLevel, Mode } from './common';

// JSON types
export type JSONValue = null | string | number | boolean | JSONObject | JSONArray;
export type JSONObject = { [key: string]: JSONValue };
export type JSONArray = JSONValue[];

// Data content type for binary data
export type DataContent = string | Uint8Array | ArrayBuffer | Buffer;

export type FileDataData = {
  type: 'data';
  data: DataContent;
};

type ProviderReference = Record<string, string> & {
  type?: never;
};

export type FileDataReference = {
  type: 'reference';
  reference: ProviderReference;
};

export type FileDataUrl = {
  type: 'url';
  url: URL;
};

export type FileDataText = {
  type: 'text';
  text: string;
};

export type FileData = FileDataData | FileDataUrl | FileDataReference | FileDataText;

export type ProviderOptions = Record<string, JSONObject>;

// Tool result output union
export type ToolResultOutput =
  | { type: 'text'; value: string; providerOptions?: ProviderOptions }
  | { type: 'json'; value: JSONValue; providerOptions?: ProviderOptions }
  | { type: 'error-text'; value: string; providerOptions?: ProviderOptions }
  | { type: 'error-json'; value: JSONValue; providerOptions?: ProviderOptions }
  | {
      type: 'content';
      value: Array<
        | {
            type: 'text';
            text: string;
            providerOptions?: ProviderOptions;
          }
        | {
            type: 'file';
            data: FileData;
            mediaType: string;
            filename?: string;
            providerOptions?: ProviderOptions;
          }
        | {
            type: 'custom';
            providerOptions?: ProviderOptions;
          }
      >;
    };

// Content part interfaces
/**
 * A text content part. Persisted parts may additionally carry provider-scoped
 * continuation state produced by the AI SDK. This state is model-bound and
 * safe to replay only when the target model is the same model that produced it.
 */
export interface TextPart {
  type: 'text';
  text: string;
  providerOptions?: ProviderOptions;
}

export interface ImagePart {
  providerOptions?: ProviderOptions;
  type: 'image';
  image: DataContent | URL;
  mediaType?: string;
}

/**
 * A file content part. Persisted parts may additionally carry provider-scoped
 * continuation state produced by the AI SDK. This state is model-bound and
 * safe to replay only when the target model is the same model that produced it.
 */
export interface FilePart {
  type: 'file';
  data: DataContent | URL;
  filename?: string;
  mediaType: string;
  providerOptions?: ProviderOptions;
}

/**
 * A reasoning content part. Persisted parts may additionally carry provider-scoped
 * continuation state produced by the AI SDK. This state is model-bound and
 * safe to replay only when the target model is the same model that produced it.
 */
export interface ReasoningPart {
  type: 'reasoning';
  text: string;
  providerOptions?: ProviderOptions;
}

/**
 * A tool-call content part. Persisted parts may additionally carry provider-scoped
 * continuation state produced by the AI SDK. This state is model-bound and
 * safe to replay only when the target model is the same model that produced it.
 */
export interface ToolCallPart {
  providerExecuted?: boolean;
  type: 'tool-call';
  toolCallId: string;
  toolName: string;
  input: unknown;
  providerOptions?: ProviderOptions;
}

/**
 * A tool-result content part. Persisted parts may additionally carry provider-scoped
 * continuation state produced by the AI SDK. This state is model-bound and
 * safe to replay only when the target model is the same model that produced it.
 */
export interface ToolResultPart {
  type: 'tool-result';
  toolCallId: string;
  toolName: string;
  output: ToolResultOutput;
  providerOptions?: ProviderOptions;
}

export interface ReasoningFilePart {
  type: 'reasoning-file';
  data: DataContent | URL;
  mediaType: string;
  providerOptions?: ProviderOptions;
}

export interface CustomPart {
  type: 'custom';
  kind: string;
  providerOptions?: ProviderOptions;
}

// Content types
export type UserContent = string | Array<TextPart | ImagePart | FilePart>;
export type AssistantContent = string | Array<TextPart | FilePart | ReasoningPart | ReasoningFilePart | CustomPart | ToolCallPart | ToolResultPart>;
export type ToolContent = Array<ToolResultPart>;

export interface LocalizedString {
  key: string;
  params?: Record<string, unknown>;
}

export interface Group {
  id: string;
  name?: string | LocalizedString;
  color?: string;
  finished?: boolean;
  interruptId?: string;
  ephemeral?: boolean;
}

export interface UsageReportData {
  model: string;
  sentTokens: number;
  receivedTokens: number;
  messageCost: number;
  cacheWriteTokens?: number;
  cacheReadTokens?: number;
  aiderTotalCost?: number;
  agentTotalCost?: number;
}

export interface WorkflowMessageMeta {
  runId: string;
  workflowId: string;
  workflowName: string;
  kind: 'invocation' | 'subagent' | 'checkpoint' | 'final-summary';
  label?: string;
}

export interface PromptContext {
  userMessageId?: string;
  parentPromptContextId?: string;
  parentToolCallId?: string;
  parentChildIndex?: number;
  id: string;
  group?: Group;
  workflow?: WorkflowMessageMeta;
  /** Set on messages folded in from a quick chat: the id of the stored reply the chat was about. */
  quickChatFold?: { sourceMessageId: string };
}

export enum MessageRole {
  User = 'user',
  Assistant = 'assistant',
}

// Base interface for all context messages with usage reporting
interface BaseContextMessage {
  id: string;
  timestamp?: number;
  usageReport?: UsageReportData;
  promptContext?: PromptContext;
  /** Provider-scoped continuation state (model-bound, stripped on model switch). */
  providerOptions?: ProviderOptions;
}

// User message with usage report
export interface ContextUserMessage extends BaseContextMessage {
  role: 'user';
  content: UserContent;
}

// Assistant message with full response metadata
export interface ContextAssistantMessage extends BaseContextMessage {
  role: 'assistant';
  content: AssistantContent;
  reflectedMessage?: string;
  editedFiles?: string[];
  commitHash?: string;
  commitMessage?: string;
  diff?: string;
  /**
   * Provider/model that produced this message, in `${providerId}/${modelId}` form.
   * Used to decide whether model-bound provider payloads (encrypted/signed reasoning,
   * item ids, thought signatures) may be replayed. Absent on messages persisted
   * before this field existed.
   */
  model?: string;
}

// Tool message with usage report
export interface ContextToolMessage extends BaseContextMessage {
  role: 'tool';
  content: ToolContent;
}

// Persistent log message stored in context (not sent to AI SDK)
export interface ContextLogMessage extends BaseContextMessage {
  role: 'log';
  level: LogLevel;
  content: string;
  finished?: boolean;
  actions?: LogAction[];
}

// Union type for enhanced context messages
export type ContextMessage = ContextUserMessage | ContextAssistantMessage | ContextToolMessage | ContextLogMessage;

export interface ConnectorMessage {
  role: MessageRole;
  content: string;
}

export interface ContextFile {
  path: string;
  readOnly?: boolean;
  /** Whether the file remains listed but is excluded from active context. */
  disabled?: boolean;
  source?: 'global-rule' | 'project-rule' | 'agent-rule' | 'repo-mapping';
}

export enum ContextMemoryMode {
  Off = 'off',
  FullContext = 'full-context',
  LastMessage = 'last-message',
}

export type ContextSectionId = 'rules' | 'mappings' | 'files';

export type ContextDelivery = 'content' | 'path-only' | 'none';

export type ContextNotSentReason =
  | 'unselected'
  | 'profile-excludes-mappings' // agent mode, profile.includeRepoMappings off
  | 'aider-mode' // this file is not sent in Aider modes
  | 'aider-rule-files-disabled'; // Aider mode, settings.aider.addRuleFiles off

export type ContextPlacement = 'system-prompt' | 'messages-before-history' | 'messages-after-history' | 'aider-context';

export type ContextEntryStatusKind = 'stale' | 'over-budget' | 'truncated';

export interface ContextEntryStatus {
  kind: ContextEntryStatusKind;
  /** Plain-text detail shown in the entry's tooltip. */
  message?: string;
}

export interface ContextManifestEntry {
  /** Selection key, exactly what setTaskFileSelection expects. */
  path: string;
  /** Forward slashes: project-relative, `~/…` under the home dir, otherwise absolute. */
  displayPath: string;
  readOnly: boolean;
  source?: ContextFile['source'];
  selected: boolean;
  delivery: ContextDelivery;
  /** Set exactly when delivery === 'none'. */
  notSentReason?: ContextNotSentReason;
  /** A problem with what is sent for this entry: stale or over-budget mappings, or a file cut off at the line limit. */
  status?: ContextEntryStatus;
}

export interface ContextManifestSection {
  id: ContextSectionId;
  placement: ContextPlacement;
  /** In the order the model receives them. */
  entries: ContextManifestEntry[];
  /** Plain-text problems that concern the section rather than one entry, e.g. a mapping generator that produced nothing. */
  notices?: string[];
}

export interface TaskContextManifest {
  baseDir: string;
  taskId: string;
  mode: Mode;
  agentProfileId?: string;
  /** Always rules, mappings, files: the order the model receives them. */
  sections: ContextManifestSection[];
}

export interface ContextManifestUpdatedData {
  baseDir: string;
  taskId: string;
  manifest: TaskContextManifest;
}
