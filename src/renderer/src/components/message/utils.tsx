import { Fragment, ReactNode } from 'react';
import {
  Group,
  AssistantGroupMessage,
  GroupMessage,
  isResponseMessage,
  isToolMessage,
  isGroupMessage,
  isAssistantGroupMessage,
  isWorkflowRunMessage,
  Message,
  ResponseMessage,
  ToolMessage,
  QuickChat,
} from '@common/types';

import { locatePassages, type MarkRange } from '../quick-chat/marks';

import { CompactionEditsNoteBlock } from './CompactionEditsNoteBlock';
import { CompactionSnippetBlock } from './CompactionSnippetBlock';
import { CustomCommandBashBlock } from './CustomCommandBashBlock';
import { ThinkingAnswerBlock } from './ThinkingAnswerBlock';
import { MarkdownBlock, getMarkdownHastText } from './MarkdownBlock';
import {
  BLOCKQUOTE_REGEX,
  FOOTNOTE_REGEX,
  INDENTED_LINE_REGEX,
  LINK_REFERENCE_DEFINITION_REGEX,
  LIST_ITEM_REGEX,
  splitMarkdownBlocks,
} from './markdown-blocks';

import { CodeBlock } from '@/components/common/CodeBlock';
import { CodeInline } from '@/components/common/CodeInline';

export { MARKDOWN_COMPONENTS, REHYPE_PLUGINS, REMARK_PLUGINS } from './MarkdownBlock';

export const formatName = (name: string): string => {
  return name
    .replace(/[-_]/g, ' ')
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
};

const ALL_FENCES = [
  ['````', '````'],
  ['```', '```'],
  ['<source>', '</source>'],
  ['<code>', '</code>'],
  ['<pre>', '</pre>'],
  ['<codeblock>', '</codeblock>'],
  ['<sourcecode>', '</sourcecode>'],
] as const;

export type AllFilesInput = string[] | ReadonlySet<string>;

const convertToFilesSet = (allFiles: AllFilesInput): ReadonlySet<string> => (allFiles instanceof Set ? allFiles : new Set(allFiles));

const filesMatch = (a: AllFilesInput, b: AllFilesInput): boolean => {
  if (a === b) {
    return true;
  }
  if (a instanceof Set && b instanceof Set) {
    if (a.size !== b.size) {
      return false;
    }
    for (const file of a) {
      if (!b.has(file)) {
        return false;
      }
    }
    return true;
  }
  return false;
};

const hasCrossBlockReferences = (content: string): boolean => LINK_REFERENCE_DEFINITION_REGEX.test(content) || FOOTNOTE_REGEX.test(content);

const BLOCK_CLOSED_PROBE = 'aider-settled-block-probe';

const isClosedMarkdownBlock = (block: string): boolean => splitMarkdownBlocks(`${block}\n\n${BLOCK_CLOSED_PROBE}`).length === 2;

enum BoundaryKind {
  Fresh = 'fresh',
  Text = 'text',
}

type SettledBoundary =
  | { kind: BoundaryKind.Fresh; offset: number; partCount: number }
  | { kind: BoundaryKind.Text; offset: number; partCount: number; pendingBlocks: string[] };

type ScanOptions = {
  baseDir: string;
  text: string;
  allFilesSet: ReadonlySet<string>;
  renderMarkdown: boolean;
  taskId: string | undefined;
  initialParts: ReactNode[];
  highlightedChats: QuickChat[];
};

type MarkSegment = { text: string; apply: (ranges: MarkRange[]) => void };

// Matches path-list lines ending in literal backslashes (e.g. `C:\path\`) and turns
// them into markdown hard-break spacing so they render as real line breaks.
const normalizeHardBreaks = (markdown: string): string => markdown.replace(/\\{1,2}[ \t]*\n/g, '  \n');

type ScanResult = {
  parts: ReactNode[];
  lastBoundary: SettledBoundary | null;
};

const scanMessageContent = ({ baseDir, text, allFilesSet, renderMarkdown, taskId, initialParts, highlightedChats }: ScanOptions): ScanResult => {
  const parts: ReactNode[] = [...initialParts];
  const markSegments: MarkSegment[] = [];
  const isMarked = renderMarkdown && highlightedChats.length > 0;
  const lines = text.split('\n');
  const lineOffsets: number[] = [];
  let lineOffset = 0;
  for (const line of lines) {
    lineOffsets.push(lineOffset);
    lineOffset += line.length + 1;
  }

  let currentText = '';
  let isInCodeBlock = false;
  let currentFence: (typeof ALL_FENCES)[number] | null = null;
  let language = '';
  let codeContent: string[] = [];
  let currentFile: string | undefined;
  let foundClosingFence = false;
  let lastNonBlankTextLine = '';
  let tagOpenUnresolved = false;
  let currentTextGeneration = 0;
  let lastBoundary: SettledBoundary | null = null;
  let pendingTextBoundary: { offset: number; textLength: number; partCount: number; generation: number } | null = null;

  const recordFreshBoundary = (offset: number) => {
    if (tagOpenUnresolved || currentText) {
      return;
    }
    lastBoundary = { kind: BoundaryKind.Fresh, offset, partCount: parts.length };
  };

  const afterLineOffset = (lineIndex: number): number => Math.min(lineOffsets[lineIndex] + lines[lineIndex].length + 1, text.length);

  // A blank line only terminates a settleable block when the pending text's
  // last line cannot merge across the blank (loose list / blockquote
  // continuations merge across blanks) and no construct is still open. The
  // expensive validation runs once at the end of the scan; here we only track
  // the latest cheap candidate so both cold and streaming parses stay O(N).
  const recordTextBoundary = (lineIndex: number) => {
    if (tagOpenUnresolved || !renderMarkdown || isInCodeBlock || !currentText) {
      return;
    }
    if (
      !lastNonBlankTextLine ||
      LIST_ITEM_REGEX.test(lastNonBlankTextLine) ||
      BLOCKQUOTE_REGEX.test(lastNonBlankTextLine) ||
      INDENTED_LINE_REGEX.test(lastNonBlankTextLine)
    ) {
      return;
    }
    pendingTextBoundary = { offset: lineOffsets[lineIndex], textLength: currentText.length, partCount: parts.length, generation: currentTextGeneration };
  };

  const resolveTextBoundary = () => {
    const candidate = pendingTextBoundary;
    if (!candidate || candidate.generation !== currentTextGeneration) {
      return;
    }
    if (lastBoundary && candidate.offset <= lastBoundary.offset) {
      return;
    }
    const pendingText = normalizeHardBreaks(currentText.slice(0, candidate.textLength));
    const pendingBlocks = splitMarkdownBlocks(pendingText);
    const lastPendingBlock = pendingBlocks[pendingBlocks.length - 1];
    if (!lastPendingBlock || !isClosedMarkdownBlock(lastPendingBlock)) {
      return;
    }
    lastBoundary = { kind: BoundaryKind.Text, offset: candidate.offset, partCount: candidate.partCount, pendingBlocks };
  };

  const processTextBlock = () => {
    if (currentText.trimEnd()) {
      if (renderMarkdown) {
        const text = normalizeHardBreaks(currentText).trimEnd();
        const markdownBlocks = splitMarkdownBlocks(text);
        const firstBlockKey = parts.length;
        markdownBlocks.forEach((block, blockIndex) => {
          const index = parts.length;
          const key = `md-${firstBlockKey + blockIndex}`;
          parts.push(<MarkdownBlock key={key} content={block} baseDir={baseDir} taskId={taskId} />);
          if (isMarked) {
            markSegments.push({
              text: getMarkdownHastText(block),
              apply: (ranges) => {
                parts[index] = <MarkdownBlock key={key} content={block} baseDir={baseDir} taskId={taskId} ranges={ranges} />;
              },
            });
          }
        });
      } else {
        parts.push(currentText.trimEnd());
      }
      currentText = '';
    }
    currentTextGeneration++;
    lastNonBlankTextLine = '';
  };

  const processCodeBlock = () => {
    if (codeContent.length > 0) {
      const code = codeContent.join('\n').trim();
      const capturedLanguage = language;
      const capturedFile = currentFile;
      const capturedComplete = foundClosingFence;
      const index = parts.length;
      parts.push(
        <CodeBlock key={index} baseDir={baseDir} language={capturedLanguage} file={capturedFile} isComplete={capturedComplete}>
          {code}
        </CodeBlock>,
      );
      if (renderMarkdown && highlightedChats.length) {
        markSegments.push({
          text: code,
          apply: (ranges) => {
            parts[index] = (
              <CodeBlock key={index} baseDir={baseDir} language={capturedLanguage} file={capturedFile} isComplete={capturedComplete} quickChatRanges={ranges}>
                {code}
              </CodeBlock>
            );
          },
        });
      }
      codeContent = [];
      language = '';
      currentFile = undefined;
      foundClosingFence = false;
    }
  };

  const findFileInPreviousLine = (currentLine: number): { file?: string; removeLine: boolean } => {
    if (currentLine <= 0) {
      return { removeLine: false };
    }

    const prevLine = lines[currentLine - 1].trim();
    if (!prevLine) {
      return { removeLine: false };
    }

    // Check if the line is just a filepath
    if (allFilesSet.has(prevLine)) {
      return { file: prevLine, removeLine: true };
    }

    // Check if line ends with a filepath
    const lastWord = prevLine.split(/\s+/).pop();
    if (lastWord && allFilesSet.has(lastWord)) {
      return { file: lastWord, removeLine: true };
    }

    return { removeLine: false };
  };

  const findFileInNextLine = (currentLine: number): { file?: string; skipLine: boolean } => {
    if (currentLine >= lines.length - 1) {
      return { skipLine: false };
    }

    const nextLine = lines[currentLine + 1].trim();
    if (!nextLine) {
      return { skipLine: false };
    }

    // Check if the next line is just a filepath
    if (allFilesSet.has(nextLine)) {
      return { file: nextLine, skipLine: true };
    }

    // Check if the next line starts with a filepath
    const firstWord = nextLine.split(/\s+/)[0];
    if (firstWord && allFilesSet.has(firstWord)) {
      return { file: firstWord, skipLine: true };
    }

    return { skipLine: false };
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!isInCodeBlock) {
      // Check for custom-command-bash blocks
      if (line.trim() === '<custom-command-bash>') {
        // Process any accumulated text first
        processTextBlock();

        // Find the end of the custom-command-bash block
        let endIndex = -1;
        for (let j = i + 1; j < lines.length; j++) {
          if (lines[j].trim() === '</custom-command-bash>') {
            endIndex = j;
            break;
          }
        }

        if (endIndex !== -1) {
          // Extract the content between the tags
          const blockContent = lines.slice(i, endIndex + 1).join('\n');
          const customCommandBashContent = parseCustomCommandBashFormat(baseDir, blockContent);

          if (customCommandBashContent) {
            parts.push(<Fragment key={parts.length}>{customCommandBashContent}</Fragment>);
          }

          // Skip to after the closing tag
          i = endIndex;
          recordFreshBoundary(afterLineOffset(i));
          continue;
        }
        tagOpenUnresolved = true;
      }

      // Check for <compacted-edits> compaction note blocks
      if (line.trim() === '<compacted-edits>') {
        processTextBlock();
        const filePaths: string[] = [];
        let endIndex = -1;
        for (let j = i + 1; j < lines.length; j++) {
          const blockLine = lines[j].trim();
          if (blockLine === '</compacted-edits>') {
            endIndex = j;
            break;
          }
          const match = blockLine.match(/^-\s+(.+)$/);
          if (match) {
            filePaths.push(match[1].trim());
          }
        }
        parts.push(<CompactionEditsNoteBlock key={parts.length} filePaths={filePaths} />);
        if (endIndex !== -1) {
          i = endIndex;
          recordFreshBoundary(afterLineOffset(i));
        } else {
          tagOpenUnresolved = true;
        }
        continue;
      }

      // Check for <file-edited> compaction placeholder tags (legacy format)
      const fileEditedMatch = line.match(/<file-edited\s+path="([^"]+)">/);
      if (fileEditedMatch) {
        processTextBlock();
        parts.push(<CompactionSnippetBlock key={parts.length} filePath={fileEditedMatch[1]} />);
        recordFreshBoundary(afterLineOffset(i));
        continue;
      }

      // Check if line starts a code block
      const matchingFence = ALL_FENCES.find(([start]) => line.trim().startsWith(start));
      if (matchingFence) {
        let file: string | undefined;

        // Try finding the file in the previous line first
        const prevLineResult = findFileInPreviousLine(i);
        if (prevLineResult.file) {
          file = prevLineResult.file;

          if (prevLineResult.removeLine) {
            // Remove the last line from currentText if it contains the filename
            currentText = currentText.split('\n').slice(0, -2).join('\n') + '\n';
          }
        } else {
          // If not found in the previous line, check the next line
          const nextLineResult = findFileInNextLine(i);
          if (nextLineResult.file) {
            file = nextLineResult.file;

            if (nextLineResult.skipLine) {
              // Skip the next line in the loop
              i++;
            }
          }
        }

        processTextBlock();
        isInCodeBlock = true;
        currentFence = matchingFence;
        currentFile = file;
        foundClosingFence = false;

        // Extract language for ``` fence
        if (matchingFence[0].startsWith('```')) {
          language = line.trim().slice(matchingFence[0].length).trim();
        }
        continue;
      }

      if (renderMarkdown) {
        if (line.trim()) {
          lastNonBlankTextLine = line;
        } else if (i < lines.length - 1) {
          if (currentText) {
            recordTextBoundary(i);
          } else {
            recordFreshBoundary(afterLineOffset(i));
          }
        }
        currentText += line + '\n';
      } else {
        // Handle inline code ticks
        let lineText = '';
        let isInSingleTick = false;

        for (let j = 0; j < line.length; j++) {
          const char = line[j];

          if (char === '`') {
            if (!isInSingleTick) {
              if (lineText) {
                currentText += lineText;
                lineText = '';
              }
              isInSingleTick = true;
            } else {
              parts.push(currentText);
              parts.push(<CodeInline key={parts.length}>{lineText}</CodeInline>);
              currentText = '';
              lineText = '';
              isInSingleTick = false;
            }
          } else {
            if (isInSingleTick) {
              lineText += char;
            } else {
              currentText += char;
            }
          }
        }

        if (lineText) {
          currentText += lineText;
        }
        currentText += '\n';
      }
    } else {
      // Check if line ends the code block
      if (line.trim() === currentFence![1]) {
        foundClosingFence = true;
        processCodeBlock();
        isInCodeBlock = false;
        currentFence = null;
        recordFreshBoundary(afterLineOffset(i));
      } else {
        codeContent.push(line);
      }
    }
  }

  // Resolve the deferred text-boundary candidate before the trailing flush
  // invalidates the pending-text generation it was recorded under.
  resolveTextBoundary();

  // Handle any remaining content
  if (isInCodeBlock) {
    processCodeBlock();
  } else {
    processTextBlock();
  }

  // Locate each passage once across every markdown and code segment, then give each block its own relative ranges.
  if (markSegments.length) {
    const texts = markSegments.map(({ text }) => text);
    const ranges = locatePassages(texts, highlightedChats);
    ranges.forEach((segmentRanges, index) => markSegments[index]?.apply(segmentRanges));
  }

  return { parts, lastBoundary };
};

const SETTLED_PREFIX_CACHE_LIMIT = 16;

type SettledPrefixEntry = {
  baseDir: string;
  taskId: string | undefined;
  renderMarkdown: boolean;
  renderThinking: boolean;
  allFiles: AllFilesInput;
  allFilesSet: ReadonlySet<string>;
  settledPrefix: string;
  settledParts: ReactNode[];
};

let settledPrefixCache: SettledPrefixEntry[] = [];

const findSettledEntry = (
  baseDir: string,
  content: string,
  allFiles: AllFilesInput,
  renderMarkdown: boolean,
  renderThinking: boolean,
  taskId: string | undefined,
): SettledPrefixEntry | null =>
  settledPrefixCache.find(
    (entry) =>
      entry.baseDir === baseDir &&
      entry.taskId === taskId &&
      entry.renderMarkdown === renderMarkdown &&
      entry.renderThinking === renderThinking &&
      filesMatch(entry.allFiles, allFiles) &&
      content.length > entry.settledPrefix.length &&
      content.startsWith(entry.settledPrefix),
  ) ?? null;

const buildSettledParts = (scanParts: ReactNode[], boundary: SettledBoundary, baseDir: string, taskId: string | undefined): ReactNode[] => {
  const settledParts = scanParts.slice(0, boundary.partCount);
  if (boundary.kind === BoundaryKind.Text) {
    boundary.pendingBlocks.forEach((block, blockIndex) => {
      settledParts.push(<MarkdownBlock key={`md-${boundary.partCount + blockIndex}`} content={block} baseDir={baseDir} taskId={taskId} />);
    });
  }
  return settledParts;
};

export const parseMessageContent = (
  baseDir: string,
  content: string,
  allFiles: AllFilesInput,
  renderMarkdown = false,
  renderThinking = true,
  reasoning?: string | null,
  taskId?: string,
  highlightedChats: QuickChat[] = [],
) => {
  // Use the reasoning property directly if available
  if (reasoning) {
    if (renderThinking) {
      return (
        <ThinkingAnswerBlock
          thinking={reasoning}
          answer={content}
          baseDir={baseDir}
          allFiles={allFiles}
          renderMarkdown={renderMarkdown}
          taskId={taskId}
          highlightedChats={highlightedChats}
        />
      );
    } else {
      return parseMessageContent(baseDir, content || reasoning, allFiles, renderMarkdown, renderThinking, undefined, taskId, content ? highlightedChats : []);
    }
  }

  // Fallback: check if the content matches the thinking/answer format (for legacy messages)
  const thinkingAnswerContent = parseThinkingAnswerFormat(content, baseDir, allFiles, renderMarkdown, renderThinking, taskId, highlightedChats);
  if (thinkingAnswerContent) {
    return thinkingAnswerContent;
  }

  // Marked scans bypass the settled-prefix cache so mark ranges are always located over the whole content.
  const isMarkedScan = renderMarkdown && highlightedChats.length > 0;
  if (isMarkedScan) {
    return scanMessageContent({ baseDir, text: content, allFilesSet: convertToFilesSet(allFiles), renderMarkdown, taskId, initialParts: [], highlightedChats })
      .parts;
  }

  if (!hasCrossBlockReferences(content)) {
    const entry = findSettledEntry(baseDir, content, allFiles, renderMarkdown, renderThinking, taskId);
    if (entry) {
      // Append-only growth: reuse the settled parts and scan only the suffix.
      const suffix = content.slice(entry.settledPrefix.length);
      const scan = scanMessageContent({
        baseDir,
        text: suffix,
        allFilesSet: entry.allFilesSet,
        renderMarkdown,
        taskId,
        initialParts: entry.settledParts,
        highlightedChats: [],
      });
      const boundary = scan.lastBoundary;
      if (boundary) {
        entry.settledPrefix += suffix.slice(0, boundary.offset);
        entry.settledParts = buildSettledParts(scan.parts, boundary, baseDir, taskId);
      }
      settledPrefixCache = [entry, ...settledPrefixCache.filter((cached) => cached !== entry)];
      return scan.parts;
    }
  }

  const allFilesSet = convertToFilesSet(allFiles);
  const scan = scanMessageContent({ baseDir, text: content, allFilesSet, renderMarkdown, taskId, initialParts: [], highlightedChats: [] });
  if (!hasCrossBlockReferences(content)) {
    const boundary = scan.lastBoundary;
    if (boundary) {
      settledPrefixCache = [
        {
          baseDir,
          taskId,
          renderMarkdown,
          renderThinking,
          allFiles,
          allFilesSet,
          settledPrefix: content.slice(0, boundary.offset),
          settledParts: buildSettledParts(scan.parts, boundary, baseDir, taskId),
        },
        ...settledPrefixCache,
      ].slice(0, SETTLED_PREFIX_CACHE_LIMIT);
    }
  }
  return scan.parts;
};

export const parseThinkingAnswerFormat = (
  content: string,
  baseDir: string = '',
  allFiles: AllFilesInput = [],
  renderMarkdown = false,
  renderThinking = true,
  taskId?: string,
  highlightedChats: QuickChat[] = [],
): ReactNode | null => {
  // Check for the thinking section first
  const thinkingRegex = /[-]{3,}\s*\n\s*►\s*\*\*THINKING\*\*\s*\n\s*([\s\S]*?)(?:\s*[-]{3,}\s*\n\s*►\s*\*\*ANSWER\*\*|$)/i;
  const thinkingMatch = content.match(thinkingRegex);

  if (thinkingMatch) {
    const thinking = thinkingMatch[1].trim();

    // Check if the answer section exists
    const answerRegex = /[-]{3,}\s*\n\s*►\s*\*\*ANSWER\*\*\s*\n\s*([\s\S]*)/i;
    const answerMatch = content.match(answerRegex);

    const answer = answerMatch && answerMatch[1].trim();

    return renderThinking ? (
      <ThinkingAnswerBlock
        thinking={thinking}
        answer={answer}
        baseDir={baseDir}
        allFiles={allFiles}
        renderMarkdown={renderMarkdown}
        taskId={taskId}
        highlightedChats={highlightedChats}
      />
    ) : (
      parseMessageContent(baseDir, answer || thinking, allFiles, renderMarkdown, renderThinking, undefined, taskId, answer ? highlightedChats : [])
    );
  }

  return null;
};

export const parseCustomCommandBashFormat = (baseDir: string, content: string): ReactNode | null => {
  // Find the opening tag
  const openTagStart = content.indexOf('<custom-command-bash>');
  if (openTagStart === -1) {
    return null;
  }

  // Find the closing tag
  const closeTagStart = content.lastIndexOf('</custom-command-bash>');
  if (closeTagStart === -1 || closeTagStart <= openTagStart) {
    return null;
  }

  // Extract content between opening and closing tags
  const innerContent = content.substring(openTagStart + '<custom-command-bash>'.length, closeTagStart);

  // Find command tags
  const commandStart = innerContent.indexOf('<command>');
  const commandEnd = innerContent.indexOf('</command>');

  if (commandStart === -1 || commandEnd === -1 || commandEnd <= commandStart) {
    return null;
  }

  // Find output tags (search after the command closing tag)
  const outputStart = innerContent.indexOf('<output>', commandEnd);
  const outputEnd = innerContent.lastIndexOf('</output>');

  if (outputStart === -1 || outputEnd === -1 || outputEnd <= outputStart) {
    return null;
  }

  // Extract command and output content
  const command = innerContent.substring(commandStart + '<command>'.length, commandEnd).trim();
  const output = innerContent.substring(outputStart + '<output>'.length, outputEnd).trim();

  return <CustomCommandBashBlock baseDir={baseDir} command={command} output={output} />;
};

// --- Tool Message Parsing ---
interface ParsedToolContentItem {
  type: string;
  text?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any; // Allow other properties
}

interface ParsedToolMessage {
  content: ParsedToolContentItem[];
  isError: boolean;
}

export interface ToolResultImage {
  data: string;
  mediaType: string;
}

export interface ToolContentResult {
  extractedText: string | null;
  json: object | null;
  isError: boolean | null;
  rawContent: string;
  images: ToolResultImage[];
}

const extractImagesFromContentArray = (content: ParsedToolContentItem[]): ToolResultImage[] => {
  const images: ToolResultImage[] = [];

  for (const item of content) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    if (item.type === 'image' || item.type === 'image-data') {
      const data = item.data;
      const mediaType = item.mimeType ?? item.mediaType;
      if (typeof data === 'string' && typeof mediaType === 'string') {
        images.push({ data, mediaType });
      }
    } else if (item.type === 'file') {
      const dataField = item.data;
      const mediaType = item.mediaType;
      if (
        typeof mediaType === 'string' &&
        typeof dataField === 'object' &&
        dataField !== null &&
        dataField.type === 'data' &&
        typeof dataField.data === 'string'
      ) {
        images.push({ data: dataField.data, mediaType });
      } else if (typeof mediaType === 'string' && typeof dataField === 'string') {
        images.push({ data: dataField, mediaType });
      }
    } else if (item.type === 'media') {
      if (typeof item.data === 'string' && typeof item.mediaType === 'string') {
        images.push({ data: item.data, mediaType: item.mediaType });
      }
    }
  }

  return images;
};

const processContentArray = (content: ParsedToolContentItem[], result: ToolContentResult) => {
  // Extract images from the content array
  result.images = extractImagesFromContentArray(content);

  // Extract text from the 'content' array
  const textParts = content.map((item) => (item.type === 'text' && item.text ? item.text : null)).filter((text): text is string => text !== null);

  if (textParts.length > 0) {
    result.extractedText = textParts.join('');

    // Try parsing the extracted text as JSON
    try {
      const innerJson = JSON.parse(result.extractedText);
      if (typeof innerJson === 'object' && innerJson !== null) {
        result.json = innerJson;
      }
    } catch (innerError) {
      // eslint-disable-next-line no-console
      console.debug('Inner content is not valid JSON:', innerError);
    }
  }
};

/**
 * Parses the content string from a ToolMessage.
 * Handles multiple storage formats:
 * 1. Raw MCP result: { content: [{ type: 'text' }, { type: 'image' }], isError: false }
 * 2. AI SDK ToolResultOutput content array: [{ type: 'text' }, { type: 'file' }]
 * 3. Wrapped ToolResultOutput: { type: 'content', value: [...] }
 * 4. Wrapped JSON: { type: 'json', value: { content: [...] } }
 */
export const parseToolContent = (rawContent: string): ToolContentResult => {
  const result: ToolContentResult = {
    extractedText: null,
    json: null,
    isError: null,
    rawContent: rawContent,
    images: [],
  };

  if (!rawContent) {
    return result;
  }

  try {
    const parsedOuter: unknown = JSON.parse(rawContent);

    if (typeof parsedOuter === 'string') {
      result.extractedText = parsedOuter;
      return result;
    }

    if (typeof parsedOuter !== 'object' || parsedOuter === null) {
      // eslint-disable-next-line no-console
      console.warn('Parsed tool content does not match expected structure:', parsedOuter);
      return result;
    }

    // Format 2: Direct content array [{ type: 'text' }, { type: 'file' }]
    if (Array.isArray(parsedOuter)) {
      processContentArray(parsedOuter as ParsedToolContentItem[], result);
      return result;
    }

    const obj = parsedOuter as Record<string, unknown>;

    // Format 3: Wrapped ToolResultOutput { type: 'content', value: [...] }
    if (obj.type === 'content' && Array.isArray(obj.value)) {
      processContentArray(obj.value as ParsedToolContentItem[], result);
      return result;
    }

    // Format 4: Wrapped JSON { type: 'json', value: { content: [...] } }
    if ((obj.type === 'json' || obj.type === 'error-json') && typeof obj.value === 'object' && obj.value !== null) {
      const jsonValue = obj.value as Record<string, unknown>;
      if ('content' in jsonValue && Array.isArray(jsonValue.content)) {
        result.isError = (jsonValue.isError as boolean) || false;
        processContentArray(jsonValue.content as ParsedToolContentItem[], result);
        return result;
      }
      result.json = obj.value as object;
      return result;
    }

    // Format 1: Raw MCP result { content: [...], isError: false }
    if ('content' in obj && Array.isArray(obj.content)) {
      const toolMessage = obj as unknown as ParsedToolMessage;
      result.isError = toolMessage.isError || false;
      processContentArray(toolMessage.content, result);
      return result;
    }

    // Fallback: treat as JSON object
    result.json = obj;
  } catch (outerError) {
    // eslint-disable-next-line no-console
    console.debug('Raw tool content is not valid JSON:', outerError);
  }

  return result;
};

export const includeMessageProperty = (message: Message): boolean => {
  if (isWorkflowRunMessage(message)) {
    return true;
  }
  if (isAssistantGroupMessage(message)) {
    return message.responseMessage
      ? message.responseMessage.finished === true
      : message.toolMessages.length > 0 && message.toolMessages.every((toolMessage) => toolMessage.finished === true);
  }
  if (isGroupMessage(message)) {
    return message.group.finished === true;
  }
  if (isResponseMessage(message) || isToolMessage(message)) {
    return message.finished === true;
  }
  return true;
};

/**
 * Groups ResponseMessage with their following ToolMessages into AssistantGroupMessage.
 * This is used for the compact view mode where assistant turns are displayed as a single unit.
 *
 * Rules:
 * - A ResponseMessage followed by ToolMessages forms a single group
 * - A new ResponseMessage starts a new group
 * - Consecutive ToolMessages without a preceding ResponseMessage form a tool-only group
 * - Other message types remain standalone
 */
export const groupAssistantMessages = (messages: Message[]): Message[] => {
  const result: Message[] = [];
  const usedIds = new Set<string>();
  let duplicateIdCounter = 0;
  let currentResponse: ResponseMessage | null = null;
  let currentToolMessages: ToolMessage[] = [];

  const nextUniqueId = (message: Message): string => {
    if (!usedIds.has(message.id)) {
      usedIds.add(message.id);
      return message.id;
    }
    duplicateIdCounter += 1;
    return `${message.id}#dup${duplicateIdCounter}`;
  };

  const pushWithUniqueId = (message: Message) => {
    const id = nextUniqueId(message);
    result.push(id === message.id ? message : { ...message, id });
  };

  const flushCurrentGroup = () => {
    const firstMessage = currentResponse ?? currentToolMessages[0];
    if (firstMessage && currentToolMessages.length > 0) {
      const assistantGroup: AssistantGroupMessage = {
        id: nextUniqueId(firstMessage),
        type: 'assistant-group',
        content: '',
        responseMessage: currentResponse ?? undefined,
        toolMessages: currentToolMessages,
      };
      result.push(assistantGroup);
    } else if (currentResponse) {
      pushWithUniqueId(currentResponse);
    }
    currentResponse = null;
    currentToolMessages = [];
  };

  for (const message of messages) {
    if (isResponseMessage(message)) {
      // Flush any previous group before starting a new one
      flushCurrentGroup();
      currentResponse = message;
    } else if (isToolMessage(message)) {
      currentToolMessages.push(message);
    } else {
      // Other message types - flush current group and push as-is
      flushCurrentGroup();
      pushWithUniqueId(message);
    }
  }

  // Flush any remaining group
  flushCurrentGroup();

  return result;
};

export const areMessagesEqual = (prevMessage: Message, nextMessage: Message): boolean => {
  // Message objects are immutable once published, so identical references are guaranteed equal
  if (prevMessage === nextMessage) {
    return true;
  }
  // Check basic message properties
  if (prevMessage.id !== nextMessage.id) {
    return false;
  }
  if (prevMessage.content !== nextMessage.content) {
    return false;
  }
  if (prevMessage.type !== nextMessage.type) {
    return false;
  }
  if (prevMessage.timestamp !== nextMessage.timestamp) {
    return false;
  }

  // Check reasoning for ResponseMessage
  if (isResponseMessage(prevMessage) && isResponseMessage(nextMessage) && prevMessage.reasoning !== nextMessage.reasoning) {
    return false;
  }

  // Check usageReport for ResponseMessage and ToolMessage
  if ((isResponseMessage(prevMessage) || isToolMessage(prevMessage)) && (isResponseMessage(nextMessage) || isToolMessage(nextMessage))) {
    if (JSON.stringify(prevMessage.usageReport) !== JSON.stringify(nextMessage.usageReport)) {
      return false;
    }
  }

  // Check args for ToolMessage
  if (isToolMessage(prevMessage) && isToolMessage(nextMessage)) {
    const prevToolMessage = prevMessage as ToolMessage;
    const nextToolMessage = nextMessage as ToolMessage;
    if (prevToolMessage.args !== nextToolMessage.args) {
      return false;
    }
    if (prevToolMessage.finished !== nextToolMessage.finished) {
      return false;
    }
    if (prevToolMessage.isStreaming !== nextToolMessage.isStreaming) {
      return false;
    }
  }

  if (isGroupMessage(prevMessage) && isGroupMessage(nextMessage)) {
    if (prevMessage.group.id !== nextMessage.group.id) {
      return false;
    }
    if (prevMessage.group.finished !== nextMessage.group.finished) {
      return false;
    }
    if (prevMessage.group.name !== nextMessage.group.name) {
      return false;
    }
    if (prevMessage.group.color !== nextMessage.group.color) {
      return false;
    }
    if (prevMessage.group.interruptId !== nextMessage.group.interruptId) {
      return false;
    }
    if (prevMessage.children.length !== nextMessage.children.length) {
      return false;
    }
    for (let i = 0; i < prevMessage.children.length; i++) {
      if (!areMessagesEqual(prevMessage.children[i], nextMessage.children[i])) {
        return false;
      }
    }
    return true;
  }

  if (isAssistantGroupMessage(prevMessage) && isAssistantGroupMessage(nextMessage)) {
    if (
      prevMessage.responseMessage && nextMessage.responseMessage
        ? !areMessagesEqual(prevMessage.responseMessage, nextMessage.responseMessage)
        : prevMessage.responseMessage !== nextMessage.responseMessage
    ) {
      return false;
    }
    if (prevMessage.toolMessages.length !== nextMessage.toolMessages.length) {
      return false;
    }
    for (let i = 0; i < prevMessage.toolMessages.length; i++) {
      if (!areMessagesEqual(prevMessage.toolMessages[i], nextMessage.toolMessages[i])) {
        return false;
      }
    }
    return true;
  }

  // Workflow-run panels re-render when their run identity, latest-run flag, or
  // boundary log ids change (e.g. a new log is appended or the latest-run flip).
  if (isWorkflowRunMessage(prevMessage) && isWorkflowRunMessage(nextMessage)) {
    if (prevMessage.runId !== nextMessage.runId) {
      return false;
    }
    if (prevMessage.workflowName !== nextMessage.workflowName) {
      return false;
    }
    if (prevMessage.isLatestRun !== nextMessage.isLatestRun) {
      return false;
    }
    if (prevMessage.logs.length !== nextMessage.logs.length) {
      return false;
    }
    if (prevMessage.logs[0]?.id !== nextMessage.logs[0]?.id) {
      return false;
    }
    if (prevMessage.logs.at(-1)?.id !== nextMessage.logs.at(-1)?.id) {
      return false;
    }
    return true;
  }

  return true;
};

// LegendList keys items by id; duplicate ids in the list data cause a
// measurement/re-render feedback loop that crashes with React error #185,
// so every item pushed here must have a unique id.
export const groupMessagesByPromptContext = (messages: Message[]): Message[] => {
  const result: Message[] = [];
  const groups: Record<string, Message[]> = {};
  const latestGroupInfo: Record<string, Group> = {};
  const usedIds = new Set<string>();
  let duplicateIdCounter = 0;

  // First pass: collect messages with groups
  messages.forEach((message) => {
    const groupId = message.promptContext?.group?.id;
    if (groupId) {
      if (!groups[groupId]) {
        groups[groupId] = [];
      }
      groups[groupId].push(message);
      // Track the latest group information for this group ID, but only update if current group isn't finished
      if (message.promptContext?.group && !latestGroupInfo[groupId]?.finished) {
        latestGroupInfo[groupId] = message.promptContext.group;
      }
    }
  });

  const nextUniqueId = (message: Message): string => {
    if (!usedIds.has(message.id)) {
      usedIds.add(message.id);
      return message.id;
    }
    duplicateIdCounter += 1;
    return `${message.id}#dup${duplicateIdCounter}`;
  };

  const pushWithUniqueId = (message: Message) => {
    const id = nextUniqueId(message);
    result.push(id === message.id ? message : { ...message, id });
  };

  messages.forEach((message) => {
    const groupId = message.promptContext?.group?.id;
    if (groupId && groups[groupId].length > 0) {
      // Create GroupMessage for the first message in the group
      const groupMessages = groups[groupId];
      const firstMessage = groupMessages[0];

      // Only create the group once
      if (firstMessage === message) {
        const groupMessage: GroupMessage = {
          id: nextUniqueId(message),
          type: 'group',
          content: '',
          group: latestGroupInfo[groupId],
          children: groupMessages,
        };
        result.push(groupMessage);
      }
    } else if (!groupId) {
      pushWithUniqueId(message);
    }
  });

  return result;
};
