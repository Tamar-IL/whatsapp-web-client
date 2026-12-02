import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/asyncHandler';
import { ApiError } from '../lib/errors';
import { prisma } from '../db/prisma';
import { emitEphemeral } from '../realtime/io';
import { getSettings, updateSettings, publicSettings, AI_MODELS } from '../lib/settings';

/**
 * Small CRUD resources: app settings, chat labels and saved replies.
 * Changes are pushed to every open tab with an ephemeral `library.changed`
 * ping so a second window never shows stale lists.
 */

// ===== Settings =====

export const settingsRouter = Router();

settingsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ settings: publicSettings(await getSettings()), aiModels: AI_MODELS });
  }),
);

settingsRouter.patch(
  '/',
  asyncHandler(async (req, res) => {
    if (typeof req.body !== 'object' || req.body === null) throw new ApiError(400, 'BAD_INPUT', 'Invalid settings.');
    const next = await updateSettings(req.body);
    emitEphemeral('library.changed', null, { kind: 'settings' });
    res.json({ settings: publicSettings(next), aiModels: AI_MODELS });
  }),
);

// ===== Labels =====

export const labelsRouter = Router();

const labelSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  sortOrder: z.number().int().optional(),
  /** What it can be put on: chats, messages, or both. */
  scope: z.enum(['chat', 'message', 'both']).optional(),
});

labelsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const labels = await prisma.label.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { _count: { select: { conversations: true, messages: true } } },
    });
    res.json({
      labels: labels.map((l) => ({
        id: l.id,
        name: l.name,
        color: l.color,
        sortOrder: l.sortOrder,
        scope: l.scope,
        count: l._count.conversations,
        messageCount: l._count.messages,
      })),
    });
  }),
);

labelsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = labelSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'BAD_INPUT', 'A label needs a name (up to 40 characters).');
    const dup = await prisma.label.findUnique({ where: { name: parsed.data.name } });
    if (dup) throw new ApiError(409, 'DUPLICATE', 'A label with this name already exists.');
    const label = await prisma.label.create({ data: parsed.data });
    emitEphemeral('library.changed', null, { kind: 'labels' });
    res.status(201).json({ label });
  }),
);

labelsRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const parsed = labelSchema.partial().safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'BAD_INPUT', 'Invalid label.');
    if (parsed.data.name) {
      const dup = await prisma.label.findFirst({ where: { name: parsed.data.name, id: { not: req.params.id! } } });
      if (dup) throw new ApiError(409, 'DUPLICATE', 'A label with this name already exists.');
    }
    const label = await prisma.label.update({ where: { id: req.params.id! }, data: parsed.data });
    emitEphemeral('library.changed', null, { kind: 'labels' });
    res.json({ label });
  }),
);

/**
 * DELETE /api/labels/:id — returns what was deleted (the label and every chat
 * and message that carried it), so the client can hand it back to
 * POST /api/labels/restore when the operator presses Ctrl+Z.
 */
labelsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = req.params.id!;
    const label = await prisma.label.findUnique({
      where: { id },
      include: {
        conversations: { select: { conversationId: true } },
        messages: { select: { messageId: true } },
      },
    });
    if (!label) {
      res.json({ ok: true, deleted: null });
      return;
    }
    await prisma.label.delete({ where: { id } }).catch(() => undefined);
    emitEphemeral('library.changed', null, { kind: 'labels' });
    if (label.conversations.length) emitEphemeral('conversation.updated', null, { labels: true });
    res.json({
      ok: true,
      deleted: {
        id: label.id,
        name: label.name,
        color: label.color,
        sortOrder: label.sortOrder,
        scope: label.scope,
        conversationIds: label.conversations.map((c) => c.conversationId),
        messageIds: label.messages.map((m) => m.messageId),
      },
    });
  }),
);

const restoreSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  sortOrder: z.number().int(),
  scope: z.enum(['chat', 'message', 'both']),
  conversationIds: z.array(z.string()).max(100_000),
  messageIds: z.array(z.string()).max(100_000),
});

/** POST /api/labels/restore — undo a delete: same id, same chats and messages. */
labelsRouter.post(
  '/restore',
  asyncHandler(async (req, res) => {
    const parsed = restoreSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'BAD_INPUT', 'Invalid label.');
    const { conversationIds, messageIds, ...data } = parsed.data;
    const dup = await prisma.label.findFirst({ where: { OR: [{ name: data.name }, { id: data.id }] } });
    if (dup) throw new ApiError(409, 'DUPLICATE', `A label named “${data.name}” already exists.`);
    await prisma.$transaction(async (tx) => {
      await tx.label.create({ data });
      // Chats or messages deleted meanwhile are simply skipped.
      const convs = await tx.conversation.findMany({ where: { id: { in: conversationIds } }, select: { id: true } });
      const msgs = await tx.message.findMany({ where: { id: { in: messageIds } }, select: { id: true } });
      if (convs.length) {
        await tx.conversationLabel.createMany({
          data: convs.map((c) => ({ conversationId: c.id, labelId: data.id })),
          skipDuplicates: true,
        });
      }
      if (msgs.length) {
        await tx.messageLabel.createMany({
          data: msgs.map((m) => ({ messageId: m.id, labelId: data.id })),
          skipDuplicates: true,
        });
      }
    });
    emitEphemeral('library.changed', null, { kind: 'labels' });
    if (conversationIds.length) emitEphemeral('conversation.updated', null, { labels: true });
    res.status(201).json({ ok: true });
  }),
);

// ===== Saved replies ("/shortcut" in the input bar) =====

export const savedRepliesRouter = Router();

const replySchema = z.object({
  // Letters (any language), digits, - and _ — so "/מחיר" works as well as "/price".
  shortcut: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[\p{L}\p{N}_-]+$/u),
  body: z.string().min(1).max(4096),
  sortOrder: z.number().int().optional(),
});

savedRepliesRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const replies = await prisma.savedReply.findMany({ orderBy: [{ sortOrder: 'asc' }, { shortcut: 'asc' }] });
    res.json({ replies });
  }),
);

savedRepliesRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = replySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'BAD_INPUT', 'Shortcut: one word (letters, digits, - or _). Text: required.');
    }
    const dup = await prisma.savedReply.findUnique({ where: { shortcut: parsed.data.shortcut } });
    if (dup) throw new ApiError(409, 'DUPLICATE', `"/${parsed.data.shortcut}" already exists.`);
    const reply = await prisma.savedReply.create({ data: parsed.data });
    emitEphemeral('library.changed', null, { kind: 'savedReplies' });
    res.status(201).json({ reply });
  }),
);

savedRepliesRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const parsed = replySchema.partial().safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'BAD_INPUT', 'Invalid saved reply.');
    if (parsed.data.shortcut) {
      const dup = await prisma.savedReply.findFirst({ where: { shortcut: parsed.data.shortcut, id: { not: req.params.id! } } });
      if (dup) throw new ApiError(409, 'DUPLICATE', `"/${parsed.data.shortcut}" already exists.`);
    }
    const reply = await prisma.savedReply.update({ where: { id: req.params.id! }, data: parsed.data });
    emitEphemeral('library.changed', null, { kind: 'savedReplies' });
    res.json({ reply });
  }),
);

savedRepliesRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    await prisma.savedReply.delete({ where: { id: req.params.id! } }).catch(() => undefined);
    emitEphemeral('library.changed', null, { kind: 'savedReplies' });
    res.json({ ok: true });
  }),
);
