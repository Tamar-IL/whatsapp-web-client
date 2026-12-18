import crypto from 'node:crypto';
import { Router } from 'express';
import { asyncHandler } from '../lib/asyncHandler';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { ApiError } from '../lib/errors';
import { mediaExists, mediaFilePath } from '../lib/mediaStore';

/**
 * Permanent public links to one image (or other file), made only when the
 * operator asks for one — e.g. to paste into MailerLite's "upload from URL".
 * MailerLite's API cannot upload files, so this is the shortest path there.
 *
 * The link never expires (a newsletter may load it for years), so it is an
 * HMAC of the message id with its own purpose string: it opens that one file
 * and nothing else, and cannot be turned into an upload or media token.
 */

const PURPOSE = 'share-link';

const sign = (id: string) => crypto.createHmac('sha256', env.SESSION_SECRET).update(`${PURPOSE}:${id}`).digest('base64url').slice(0, 32);

function extFor(mime: string): string {
  const sub = (mime.split(';')[0]!.split('/')[1] || 'bin').toLowerCase();
  return ({ jpeg: 'jpg', 'svg+xml': 'svg', quicktime: 'mov' } as Record<string, string>)[sub] ?? sub.replace(/[^a-z0-9]/g, '');
}

export function shareLinkUrl(id: string, mime: string): string {
  // Ends in a real extension: some importers judge the file type by the URL.
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, '')}/p/${id}.${sign(id)}/file.${extFor(mime)}`;
}

/** Operator: POST /api/media/:id/share-link → { url } */
export const shareLinkApiRouter = Router();
shareLinkApiRouter.post(
  '/:id/share-link',
  asyncHandler(async (req, res) => {
    const id = req.params.id!;
    const msg = await prisma.message.findUnique({ where: { id }, select: { mediaMime: true } });
    if (!msg) throw new ApiError(404, 'NOT_FOUND', 'Message not found.');
    if (!(await mediaExists(id))) throw new ApiError(404, 'GONE', 'This file is not stored on the server, so it cannot be shared.');
    res.json({ url: shareLinkUrl(id, msg.mediaMime || 'application/octet-stream') });
  }),
);

/** Public: GET /p/:token/:name */
export const publicShareRouter = Router();
publicShareRouter.get(
  '/:token/:name?',
  asyncHandler(async (req, res) => {
    const [id, sig] = (req.params.token ?? '').split('.');
    const expected = id ? sign(id) : '';
    if (!id || !sig || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      throw new ApiError(404, 'NOT_FOUND', 'Not found.');
    }
    const msg = await prisma.message.findUnique({ where: { id }, select: { mediaMime: true } });
    if (!msg || !(await mediaExists(id))) throw new ApiError(404, 'NOT_FOUND', 'Not found.');
    res.setHeader('Content-Type', msg.mediaMime || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.sendFile(mediaFilePath(id));
  }),
);
