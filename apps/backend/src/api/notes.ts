import { Router } from 'express';
import { z } from 'zod';
import type { Note, Prisma } from '@prisma/client';
import { asyncHandler } from '../lib/asyncHandler';
import { ApiError } from '../lib/errors';
import { prisma } from '../db/prisma';

/**
 * "Notes" — the site owner's in-page comments.
 *
 * Mounted under /api behind requireAuth + CSRF, so only the logged-in owner
 * can read or change notes; everyone else gets 401/403. Notes are never
 * hard-deleted: delete sets deletedAt, and every change is written to
 * note_history, so each note keeps its full history.
 *
 * A note's selector is stored as plain text and only ever handed back as JSON
 * data. The client passes it to querySelector inside try/catch; it is never
 * rendered as HTML or evaluated.
 */
export const notesRouter = Router();

function out(n: Note) {
  return {
    id: n.id,
    text: n.text,
    pageUrl: n.pageUrl,
    pageTitle: n.pageTitle,
    selector: n.selector,
    textHint: n.textHint,
    label: n.label,
    viewportW: n.viewportW,
    viewportH: n.viewportH,
    status: n.status,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

async function record(tx: Prisma.TransactionClient, n: Note, action: string) {
  await tx.noteHistory.create({ data: { noteId: n.id, action, snapshot: out(n) as unknown as Prisma.InputJsonValue } });
}

/** Path + query only, always starting with "/" — never a full or foreign URL. */
const pagePath = z
  .string()
  .max(2000)
  .refine((v) => v.startsWith('/') && !v.startsWith('//'), 'pageUrl must be a path on this site');

const createSchema = z.object({
  text: z.string().trim().min(1, 'Write the note first.').max(5000),
  pageUrl: pagePath,
  pageTitle: z.string().max(300).default(''),
  selector: z.string().max(1000).nullable().default(null),
  textHint: z.string().max(200).nullable().default(null),
  label: z.string().max(200).nullable().default(null),
  viewportW: z.number().int().min(0).max(20000),
  viewportH: z.number().int().min(0).max(20000),
});

/** GET /api/notes?page=/path — notes of one page; without ?page, the whole site. Oldest first. */
notesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const page = typeof req.query.page === 'string' ? req.query.page : undefined;
    const rows = await prisma.note.findMany({
      where: { deletedAt: null, ...(page ? { pageUrl: page } : {}) },
      orderBy: { createdAt: 'asc' },
    });
    const openCount = await prisma.note.count({ where: { deletedAt: null, status: 'open' } });
    res.json({ notes: rows.map(out), openCount });
  }),
);

notesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const n = await prisma.note.findFirst({ where: { id: req.params.id!, deletedAt: null } });
    if (!n) throw new ApiError(404, 'NOT_FOUND', 'This note no longer exists.');
    res.json({ note: out(n) });
  }),
);

notesRouter.get(
  '/:id/history',
  asyncHandler(async (req, res) => {
    const rows = await prisma.noteHistory.findMany({ where: { noteId: req.params.id! }, orderBy: { at: 'asc' } });
    res.json({ history: rows.map((h) => ({ id: h.id, action: h.action, snapshot: h.snapshot, at: h.at })) });
  }),
);

notesRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'BAD_INPUT', parsed.error.issues[0]?.message ?? 'Invalid note.');
    const note = await prisma.$transaction(async (tx) => {
      const n = await tx.note.create({ data: parsed.data });
      await record(tx, n, 'created');
      return n;
    });
    res.status(201).json({ note: out(note) });
  }),
);

const patchSchema = z.object({
  text: z.string().trim().min(1).max(5000).optional(),
  status: z.enum(['open', 'fixed']).optional(),
});

notesRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'BAD_INPUT', parsed.error.issues[0]?.message ?? 'Invalid change.');
    const prev = await prisma.note.findFirst({ where: { id: req.params.id!, deletedAt: null } });
    if (!prev) throw new ApiError(404, 'NOT_FOUND', 'This note no longer exists.');
    const p = parsed.data;
    const note = await prisma.$transaction(async (tx) => {
      const n = await tx.note.update({ where: { id: prev.id }, data: p });
      if (p.text !== undefined && p.text !== prev.text) await record(tx, n, 'edited');
      if (p.status && p.status !== prev.status) await record(tx, n, p.status === 'fixed' ? 'fixed' : 'reopened');
      return n;
    });
    res.json({ note: out(note) });
  }),
);

notesRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const prev = await prisma.note.findFirst({ where: { id: req.params.id!, deletedAt: null } });
    if (!prev) throw new ApiError(404, 'NOT_FOUND', 'This note no longer exists.');
    await prisma.$transaction(async (tx) => {
      const n = await tx.note.update({ where: { id: prev.id }, data: { deletedAt: new Date() } });
      await record(tx, n, 'deleted');
    });
    res.json({ ok: true });
  }),
);
