import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import rehypeKatex from 'rehype-katex';
import { unified, type PluggableList } from 'unified';

import { QuickChatMark } from '../quick-chat/QuickChatMark';
import { hastText, rehypeQuickChatMarks, type MarkRange } from '../quick-chat/marks';

import { MarkdownLink } from './MarkdownLink';
import { MarkdownImage } from './MarkdownImage';
import { messageUrlTransform } from './markdown-url';

import type { Root } from 'hast';

import { CodeInline } from '@/components/common/CodeInline';
import { MermaidDiagram } from '@/components/common/MermaidDiagram';

export const REMARK_PLUGINS = [remarkGfm, remarkMath];
export const REHYPE_PLUGINS = [rehypeKatex];
export const BASE_REMARK_PLUGINS: typeof REMARK_PLUGINS = [remarkGfm];
export const EMPTY_REHYPE_PLUGINS: typeof REHYPE_PLUGINS = [];

export const getMarkdownPlugins = (content: string): { remarkPlugins: typeof REMARK_PLUGINS; rehypePlugins: typeof REHYPE_PLUGINS } => {
  const hasMath = content.includes('$');
  return {
    remarkPlugins: hasMath ? REMARK_PLUGINS : BASE_REMARK_PLUGINS,
    rehypePlugins: hasMath ? REHYPE_PLUGINS : EMPTY_REHYPE_PLUGINS,
  };
};

/**
 * Returns the plain text of the rendered HAST tree for a markdown block, using the same
 * remark/rehype plugins the block renders with, so quick-chat passage offsets line up.
 */
export const getMarkdownHastText = (content: string): string => {
  const { remarkPlugins, rehypePlugins } = getMarkdownPlugins(content);
  const processor = unified().use(remarkParse).use(remarkPlugins).use(remarkRehype, { allowDangerousHtml: true }).use(rehypePlugins);
  return hastText(processor.runSync(processor.parse(content)) as Root);
};

export const MARKDOWN_COMPONENTS: Components = {
  mark: QuickChatMark,
  h1: (props) => <h1 className="text-2xl font-bold my-4 first:mt-0 last:mb-0" {...props} />,
  h2: (props) => <h2 className="text-xl font-bold my-3 first:mt-0 last:mb-0" {...props} />,
  h3: (props) => <h3 className="text-lg font-bold my-2 first:mt-0 last:mb-0" {...props} />,
  h4: (props) => <h4 className="text-base font-bold my-1 first:mt-0 last:mb-0" {...props} />,
  h5: (props) => <h5 className="text-sm font-bold first:mt-0 last:mb-0" {...props} />,
  h6: (props) => <h6 className="text-xs font-bold first:mt-0 last:mb-0" {...props} />,
  p: (props) => <p className="text-xs my-2 first:mt-0 last:mb-0" {...props} />,
  ul: (props) => <ul className="list-disc list-inside ml-2 my-1 first:mt-0 last:mb-0" {...props} />,
  ol: (props) => <ol className="list-decimal list-inside ml-2 my-1 first:mt-0 last:mb-0" {...props} />,
  li: (props) => <li className="my-0.5 [&>p]:inline [&>p]:my-0" {...props} />,
  blockquote: (props) => <blockquote className="border-l-4 border-border-default pl-4 italic my-0 text-text-muted-light" {...props} />,
  strong: (props) => <strong className="font-bold" {...props} />,
  em: (props) => <em className="italic" {...props} />,
  a: ({ href, children, title }) => (
    <MarkdownLink href={href} title={title}>
      {children}
    </MarkdownLink>
  ),
  // Handle code blocks - check if it's a mermaid diagram or regular code
  code: (props) => {
    const { className, children } = props;

    // Check if this is a mermaid code block (className includes 'language-mermaid')
    const language = className?.replace(/language-/, '') || '';
    if (language === 'mermaid' && typeof children === 'string') {
      return <MermaidDiagram code={children} />;
    }

    // Use CodeInline for inline code elements
    return <CodeInline {...props} />;
  },
  // Basic styling for preformatted blocks (e.g., indented code)
  pre: (props) => <pre className="p-2 rounded my-2 overflow-x-auto" {...props} />,
  // Table styling - wrapped in scrollable container for wide tables
  table: (props) => (
    <div className="overflow-x-auto scrollbar-thin scrollbar-track-bg-primary-light scrollbar-thumb-bg-secondary-light hover:scrollbar-thumb-bg-tertiary">
      <table className="divide-y divide-border-default border-border-default mb-2 rounded-sm" {...props} />
    </div>
  ),
  thead: (props) => <thead className="bg-bg-secondary-light" {...props} />,
  tbody: (props) => <tbody className="bg-bg-primary-light-strong divide-y divide-border-default" {...props} />,
  tr: (props) => <tr {...props} />,
  th: (props) => <th className="px-5 py-2 text-left text-xs font-medium text-text-secondary uppercase tracking-wider break-words" {...props} />,
  td: (props) => <td className="px-4 py-2 text-xs text-text-primary break-words" {...props} />,
};

const COMPONENTS_CACHE_LIMIT = 100;
const markdownComponentsCache = new Map<string, Components>();

export const getMarkdownComponents = (baseDir: string, taskId?: string): Components => {
  const key = JSON.stringify([baseDir, taskId]);
  const cached = markdownComponentsCache.get(key);
  if (cached) {
    return cached;
  }

  const components: Components = {
    ...MARKDOWN_COMPONENTS,
    a: ({ href, children, title }) => (
      <MarkdownLink href={href} title={title} baseDir={baseDir} taskId={taskId}>
        {children}
      </MarkdownLink>
    ),
    img: ({ src, alt, title }) => <MarkdownImage src={src} alt={alt} title={title} baseDir={baseDir} taskId={taskId} />,
  };
  markdownComponentsCache.set(key, components);
  if (markdownComponentsCache.size > COMPONENTS_CACHE_LIMIT) {
    const oldestKey = markdownComponentsCache.keys().next().value;
    if (oldestKey !== undefined) {
      markdownComponentsCache.delete(oldestKey);
    }
  }
  return components;
};

type Props = {
  content: string;
  baseDir: string;
  taskId?: string;
  /** Optional quick-chat mark ranges, relative to this block's rendered text. */
  ranges?: MarkRange[];
};

const MarkdownBlockInner = ({ content, baseDir, taskId, ranges }: Props) => {
  const { remarkPlugins, rehypePlugins } = getMarkdownPlugins(content);
  const activeRehypePlugins: PluggableList = ranges?.length ? [...rehypePlugins, [rehypeQuickChatMarks, { ranges }]] : rehypePlugins;
  return (
    <ReactMarkdown
      urlTransform={messageUrlTransform}
      remarkPlugins={remarkPlugins}
      rehypePlugins={activeRehypePlugins}
      components={getMarkdownComponents(baseDir, taskId)}
    >
      {content}
    </ReactMarkdown>
  );
};

export const MarkdownBlock = memo(MarkdownBlockInner);
