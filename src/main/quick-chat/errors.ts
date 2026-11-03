export type QuickChatErrorCode = 'not-found' | 'invalid' | 'busy' | 'no-model' | 'too-long' | 'empty-answer';

export class QuickChatError extends Error {
  constructor(
    public readonly code: QuickChatErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'QuickChatError';
  }
}
