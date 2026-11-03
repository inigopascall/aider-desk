import ReactMarkdown from 'react-markdown';

import { MARKDOWN_COMPONENTS, REHYPE_PLUGINS, REMARK_PLUGINS } from '@/components/message/utils';

export const QuickChatMarkdown = ({ content }: { content: string }) => (
  <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={MARKDOWN_COMPONENTS}>
    {content}
  </ReactMarkdown>
);
