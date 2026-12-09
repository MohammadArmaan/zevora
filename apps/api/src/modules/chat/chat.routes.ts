import {
  createDirectInputSchema,
  deleteMessageInputSchema,
  editMessageInputSchema,
  forwardInputSchema,
  reactInputSchema,
  createGroupInputSchema,
  idSchema,
  listMessagesQuerySchema,
  sendMessageBodySchema,
  userSearchQuerySchema,
  markReadInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { AppError } from '../../lib/app-error.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { UsersService } from '../users/users.service.js';
import type { ConversationsService } from './conversations.service.js';
import type { MessagesService } from './messages.service.js';

export interface ChatRouteDeps {
  conversations: ConversationsService;
  messages: MessagesService;
  users: UsersService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}

const idParam = (value: unknown) => parse(idSchema, value);

/** Mounted at /api/v1. Reads, plus REST twins of the socket mutations (same service methods). */
export function chatRouter({
  conversations,
  messages,
  users,
  limiter,
  requireAuth,
}: ChatRouteDeps): Router {
  const router = Router();
  router.use(['/conversations', '/messages', '/sync', '/users/search'], requireAuth);

  router.get(
    '/users/search',
    rateLimit(limiter, RULES.userSearch, (req) => authOf(req).userId),
    async (req, res) => {
      const { q } = parse(userSearchQuerySchema, req.query);
      res.json({ items: await users.findByUsername(authOf(req).userId, q) });
    },
  );

  router.get('/conversations', async (req, res) => {
    res.json({ items: await conversations.list(authOf(req).userId) });
  });

  router.post(
    '/conversations/direct',
    rateLimit(limiter, RULES.conversationCreate, (req) => authOf(req).userId),
    async (req, res) => {
      const { userId } = parse(createDirectInputSchema, req.body);
      res.json(await conversations.createDirect(authOf(req).userId, userId));
    },
  );

  router.post(
    '/conversations/group',
    rateLimit(limiter, RULES.conversationCreate, (req) => authOf(req).userId),
    async (req, res) => {
      res
        .status(201)
        .json(
          await conversations.createGroup(
            authOf(req).userId,
            parse(createGroupInputSchema, req.body),
          ),
        );
    },
  );

  router.get('/conversations/:id', async (req, res) => {
    res.json(await conversations.get(authOf(req).userId, idParam(req.params.id)));
  });

  router.get('/conversations/:id/messages', async (req, res) => {
    const query = parse(listMessagesQuerySchema, req.query);
    res.json(await messages.history(authOf(req).userId, idParam(req.params.id), query));
  });

  router.post('/conversations/:id/messages', async (req, res) => {
    const userId = authOf(req).userId;
    const conversationId = idParam(req.params.id);
    const body = parse(sendMessageBodySchema, req.body);
    for (const rule of [RULES.messageSend]) {
      const result = await limiter.consume(rule, userId);
      if (!result.allowed) throw new AppError('RATE_LIMITED', 'Slow down a little');
    }
    const { message, duplicate } = await messages.send(userId, { ...body, conversationId });
    res.status(duplicate ? 200 : 201).json({ message, duplicate });
  });

  router.post('/conversations/:id/read', async (req, res) => {
    const conversationId = idParam(req.params.id);
    const { upToSeq } = parse(markReadInputSchema.omit({ conversationId: true }), req.body);
    res.json({ unreadCount: await messages.markRead(authOf(req).userId, conversationId, upToSeq) });
  });

  const mutate = rateLimit(limiter, RULES.messageMutate, (req) => authOf(req).userId);

  router.patch('/messages/:id', mutate, async (req, res) => {
    const { body } = parse(editMessageInputSchema.omit({ messageId: true }), req.body);
    res.json({
      message: await messages.edit(authOf(req).userId, { messageId: idParam(req.params.id), body }),
    });
  });

  router.delete('/messages/:id', mutate, async (req, res) => {
    const { scope } = parse(deleteMessageInputSchema.omit({ messageId: true }), req.query);
    await messages.remove(authOf(req).userId, { messageId: idParam(req.params.id), scope });
    res.status(204).end();
  });

  router.put('/messages/:id/reaction', mutate, async (req, res) => {
    const { emoji } = parse(reactInputSchema.omit({ messageId: true }), req.body);
    res.json({
      message: await messages.react(authOf(req).userId, {
        messageId: idParam(req.params.id),
        emoji,
      }),
    });
  });

  router.post(
    '/messages/:id/forward',
    rateLimit(limiter, RULES.messageForward, (req) => authOf(req).userId),
    async (req, res) => {
      const { conversationIds } = parse(forwardInputSchema.omit({ messageId: true }), req.body);
      res.status(201).json({
        messages: await messages.forward(authOf(req).userId, {
          messageId: idParam(req.params.id),
          conversationIds,
        }),
      });
    },
  );

  /** Reconnect recovery: conversations that changed since the client last synced. */
  router.get('/sync', async (req, res) => {
    const { cursor } = parse(z.object({ cursor: z.iso.datetime().optional() }), req.query);
    const serverTime = new Date().toISOString();
    res.json({
      serverTime,
      conversations: await conversations.list(
        authOf(req).userId,
        cursor ? new Date(cursor) : undefined,
      ),
    });
  });

  return router;
}
