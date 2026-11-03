import { Response, Router } from 'express';
import { z } from 'zod';

import { getQuickChatManager } from './instance';
import { QuickChatError, type QuickChatManager } from './quick-chat-manager';

import { BaseApi } from '@/server/rest-api/base-api';

const TaskSchema = z.object({
  projectDir: z.string().min(1),
  taskId: z.string().min(1),
});

const SendSchema = TaskSchema.extend({
  request: z.object({
    messageId: z.string().min(1),
    chatId: z.string().min(1).optional(),
    text: z.string().optional(),
    anchor: z
      .object({
        text: z.string().min(1),
        prefix: z.string(),
        suffix: z.string(),
        offset: z.number().int().nonnegative(),
      })
      .optional(),
  }),
});

const DeleteSchema = TaskSchema.extend({
  chatId: z.string().min(1),
});

class QuickChatApi extends BaseApi {
  constructor() {
    super();
  }

  private requireManager(response: Response): QuickChatManager | null {
    const manager = getQuickChatManager();
    if (manager === null) {
      response.status(503).json({ error: 'Quick chat is not initialised' });
      return null;
    }

    return manager;
  }

  private async respond<T>(response: Response, work: () => Promise<T>): Promise<void> {
    try {
      response.status(200).json(await work());
    } catch (error) {
      if (!(error instanceof QuickChatError)) {
        throw error;
      }

      const status = error.code === 'not-found' ? 404 : error.code === 'busy' ? 409 : 422;
      response.status(status).json({ error: error.message, details: error.message });
    }
  }

  registerRoutes(router: Router): void {
    router.post(
      '/quick-chat/list',
      this.handleRequest(async (request, response) => {
        const body = this.validateRequest(TaskSchema, request.body, response);
        if (!body) {
          return;
        }
        const manager = this.requireManager(response);
        if (manager === null) {
          return;
        }
        await this.respond(response, () => manager.list(body.projectDir, body.taskId));
      }),
    );

    router.post(
      '/quick-chat/send',
      this.handleRequest(async (request, response) => {
        const body = this.validateRequest(SendSchema, request.body, response);
        if (!body) {
          return;
        }
        const manager = this.requireManager(response);
        if (manager === null) {
          return;
        }
        await this.respond(response, () => manager.send(body.projectDir, body.taskId, body.request));
      }),
    );

    router.post(
      '/quick-chat/delete',
      this.handleRequest(async (request, response) => {
        const body = this.validateRequest(DeleteSchema, request.body, response);
        if (!body) {
          return;
        }
        const manager = this.requireManager(response);
        if (manager === null) {
          return;
        }
        await this.respond(response, async () => {
          await manager.delete(body.projectDir, body.taskId, body.chatId);
          return { ok: true };
        });
      }),
    );

    router.post(
      '/quick-chat/fold',
      this.handleRequest(async (request, response) => {
        const body = this.validateRequest(DeleteSchema, request.body, response);
        if (!body) {
          return;
        }
        const manager = this.requireManager(response);
        if (manager === null) {
          return;
        }
        await this.respond(response, async () => {
          await manager.fold(body.projectDir, body.taskId, body.chatId);
          return { ok: true };
        });
      }),
    );

    router.post(
      '/quick-chat/fork',
      this.handleRequest(async (request, response) => {
        const body = this.validateRequest(DeleteSchema, request.body, response);
        if (!body) {
          return;
        }
        const manager = this.requireManager(response);
        if (manager === null) {
          return;
        }
        await this.respond(response, () => manager.fork(body.projectDir, body.taskId, body.chatId));
      }),
    );
  }
}

export { QuickChatApi };
export default QuickChatApi;
