export const appendQuoteToDraft = (draft: string, selectedText: string): string => {
  const trimmedText = selectedText.trim();
  if (!trimmedText) {
    return draft;
  }
  const quote = trimmedText
    .split(/\r\n?|\n/)
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
  const separator = !draft || draft.endsWith('\n\n') ? '' : draft.endsWith('\n') ? '\n' : '\n\n';
  return `${draft}${separator}${quote}\n\n`;
};
