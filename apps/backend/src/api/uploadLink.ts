import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../lib/asyncHandler';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { ApiError } from '../lib/errors';
import { withOutbox } from '../realtime/outbox';
import { ensureMediaDir, mediaFilePath, mimeToType } from '../lib/mediaStore';

/**
 * Upload links: a way for customers to send files larger than WhatsApp via
 * Twilio allows (16 MB per message — bigger files never reach us).
 *
 * The operator sends the customer a personal link (/u/<token>). The page there
 * uploads straight to this server, the file appears in that customer's chat
 * like any other inbound file, and the page then sends the customer back to the
 * WhatsApp chat.
 *
 * The token is an HMAC of the conversation id and an expiry, so it needs no
 * table: it only lets someone add files to that one chat, until it expires.
 */

const PURPOSE = 'upload-link';

function sign(payload: string): string {
  return crypto.createHmac('sha256', env.SESSION_SECRET).update(`${PURPOSE}:${payload}`).digest('base64url');
}

export function signUploadToken(conversationId: string): string {
  const exp = Date.now() + env.UPLOAD_LINK_TTL_DAYS * 86_400_000;
  const payload = `${conversationId}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

function verifyUploadToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [conversationId, expStr, sig] = parts as [string, string, string];
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(`${conversationId}.${expStr}`));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (!/^\d+$/.test(expStr) || Date.now() > Number(expStr)) return null;
  return conversationId;
}

export function uploadLinkUrl(conversationId: string): string {
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, '')}/u/${signUploadToken(conversationId)}`;
}

/** The business number as wa.me wants it (digits only). */
const businessDigits = () => env.TWILIO_WHATSAPP_SENDER.replace(/\D/g, '');

// ===== Operator side: POST /api/upload-links { conversationId } =====

export const uploadLinkApiRouter = Router();

uploadLinkApiRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = z.object({ conversationId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'BAD_INPUT', 'conversationId is required.');
    const conv = await prisma.conversation.findUnique({ where: { id: parsed.data.conversationId }, select: { id: true } });
    if (!conv) throw new ApiError(404, 'NOT_FOUND', 'Chat not found.');
    res.json({ url: uploadLinkUrl(conv.id), days: env.UPLOAD_LINK_TTL_DAYS, maxMb: env.UPLOAD_LINK_MAX_MB });
  }),
);

// ===== Customer side: GET /u/:token (page) and POST /u/:token (file) =====

export const publicUploadRouter = Router();

const uploadLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 40, standardHeaders: true, legacyHeaders: false });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureMediaDir().then((dir) => cb(null, dir), (err: Error) => cb(err, ''));
    },
    filename: (_req, _file, cb) => cb(null, `upload-tmp-${crypto.randomBytes(12).toString('hex')}`),
  }),
  limits: { fileSize: env.UPLOAD_LINK_MAX_MB * 1024 * 1024, files: 1, fields: 4 },
});

publicUploadRouter.get('/:token', (req, res) => {
  const ok = Boolean(verifyUploadToken(req.params.token));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.type('html').send(page(ok));
});

publicUploadRouter.post(
  '/:token',
  uploadLimiter,
  (req, res, next) => {
    const conversationId = verifyUploadToken(req.params.token ?? '');
    if (!conversationId) {
      res.status(403).json({ message: 'This link has expired. Please ask for a new one.' });
      return;
    }
    res.locals.conversationId = conversationId;
    upload.single('file')(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ message: `The file is larger than ${env.UPLOAD_LINK_MAX_MB} MB.` });
        return;
      }
      if (err) return next(err);
      next();
    });
  },
  asyncHandler(async (req, res) => {
    const file = req.file;
    if (!file) throw new ApiError(400, 'NO_FILE', 'No file was received.');
    const conversationId = res.locals.conversationId as string;
    try {
      const conv = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { id: true } });
      if (!conv) throw new ApiError(404, 'NOT_FOUND', 'This chat no longer exists.');

      // multer hands non-ASCII names over as latin1.
      const name = Buffer.from(file.originalname || 'file', 'latin1').toString('utf8').slice(0, 200);
      const mime = file.mimetype || 'application/octet-stream';
      const noteRaw = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : '';
      const now = new Date();

      await withOutbox(async (tx, emit) => {
        const message = await tx.message.create({
          data: {
            conversationId,
            twilioSid: `upload:${crypto.randomUUID()}`,
            direction: 'inbound',
            type: mimeToType(mime),
            status: 'received',
            body: noteRaw || null,
            mediaUrl: 'local:upload',
            mediaMime: mime,
            mediaName: name,
            mediaSize: file.size,
            origin: 'upload',
            sentAt: now,
          },
        });
        await fs.rename(file.path, mediaFilePath(message.id));
        await tx.message.update({ where: { id: message.id }, data: { mediaUrl: `local:${message.id}` } });
        await tx.conversation.update({
          where: { id: conversationId },
          data: { lastMessageAt: now, unreadCount: { increment: 1 } },
        });
        await emit({
          kind: 'message.added',
          conversationId,
          payload: {
            messageId: message.id,
            direction: 'inbound',
            type: message.type,
            status: message.status,
            body: message.body,
            sentAt: message.sentAt,
            hasMedia: true,
            mediaMime: mime,
            mediaName: name,
            origin: 'upload',
          },
        });
      });
      logger.info({ conversationId, bytes: file.size, mime }, 'file received through upload link');
      res.json({ ok: true, back: `https://wa.me/${businessDigits()}` });
    } finally {
      // Gone already if it was moved into place; otherwise don't leave it behind.
      await fs.rm(file.path, { force: true }).catch(() => undefined);
    }
  }),
);

// ===== The page =====

function page(valid: boolean): string {
  const maxMb = env.UPLOAD_LINK_MAX_MB;
  const back = `https://wa.me/${businessDigits()}`;
  const body = valid
    ? `
  <h1>שליחת קובץ</h1>
  <p class="sub">קבצים גדולים מדי לוואטסאפ? שלחו אותם כאן, עד ${maxMb} MB לקובץ.<br><span dir="ltr">Files too big for WhatsApp? Send them here (up to ${maxMb} MB each).</span></p>
  <label class="pick" id="pick">
    <input type="file" id="file" multiple>
    <span>📎 בחירת קבצים <small dir="ltr">Choose files</small></span>
  </label>
  <textarea id="note" rows="2" maxlength="1000" placeholder="הודעה (לא חובה) · Message (optional)"></textarea>
  <button id="send" disabled>שליחה · Send</button>
  <div id="list"></div>
  <div id="done" hidden>
    <div class="ok">✓ הקבצים התקבלו<br><small dir="ltr">Received — thank you!</small></div>
    <a class="back" href="${back}">חזרה לצ׳אט בוואטסאפ · Back to WhatsApp</a>
    <button id="more" class="link">שליחת קובץ נוסף · Send another</button>
  </div>
  <details class="tip"><summary>הקובץ נמצא בצ׳אט אחר בוואטסאפ?</summary>
    <p>באנדרואיד: לחצו על הקובץ בצ׳אט ← ⋮ ← „שמירה”, ואז בחרו אותו כאן מתוך „הורדות” או מתיקיית WhatsApp.<br>
    באייפון: לחצו לחיצה ארוכה על הקובץ ← „שיתוף” ← „שמירה בקבצים”, ואז בחרו אותו כאן מתוך „קבצים”.</p>
  </details>`
    : `
  <h1>הקישור פג תוקף</h1>
  <p class="sub">בקשו קישור חדש בצ׳אט.<br><span dir="ltr">This link has expired — please ask for a new one.</span></p>
  <a class="back" href="${back}">חזרה לצ׳אט בוואטסאפ · Back to WhatsApp</a>`;

  return `<!doctype html>
<html lang="he" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>שליחת קובץ</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
  *{box-sizing:border-box} body{margin:0;font-family:system-ui,"Segoe UI",Arial,sans-serif;background:#efeae2;color:#111b21}
  main{max-width:440px;margin:0 auto;padding:28px 18px}
  .card{background:#fff;border-radius:16px;padding:22px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
  h1{margin:0 0 6px;font-size:22px;color:#075e54} .sub{margin:0 0 18px;color:#667781;font-size:14px;line-height:1.5}
  .pick{display:block;border:2px dashed #128c7e;border-radius:12px;padding:22px;text-align:center;cursor:pointer;color:#075e54;font-weight:600}
  .pick input{display:none} .pick small{display:block;font-weight:400;color:#667781;margin-top:4px}
  textarea{width:100%;margin-top:12px;border:1px solid #d1d7db;border-radius:10px;padding:10px;font:inherit;resize:vertical}
  button,.back{display:block;width:100%;margin-top:12px;border:0;border-radius:999px;padding:13px;font:600 15px inherit;text-align:center;text-decoration:none;cursor:pointer}
  #send{background:#075e54;color:#fff} #send:disabled{opacity:.45;cursor:default}
  .back{background:#25d366;color:#fff} .link{background:none;color:#128c7e;font-weight:500}
  .row{margin-top:10px;font-size:13px} .row .n{display:flex;justify-content:space-between;gap:8px}
  .row .n span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .bar{height:6px;background:#e9edef;border-radius:9px;margin-top:4px;overflow:hidden} .bar i{display:block;height:100%;width:0;background:#25d366;transition:width .2s}
  .err{color:#d32f2f} .ok{text-align:center;color:#075e54;font-size:18px;font-weight:600;margin-top:14px}
  .tip{margin-top:18px;font-size:13px;color:#667781} .tip summary{cursor:pointer}
</style></head><body><main><div class="card">${body}</div></main>
${valid ? SCRIPT : ''}
</body></html>`;
}

const SCRIPT = `<script>
(function(){
  var fileEl=document.getElementById('file'),send=document.getElementById('send'),list=document.getElementById('list'),
      note=document.getElementById('note'),done=document.getElementById('done'),pick=document.getElementById('pick');
  fileEl.onchange=function(){ send.disabled=!fileEl.files.length; list.innerHTML='';
    Array.prototype.forEach.call(fileEl.files,function(f){ list.appendChild(row(f)); }); };
  function row(f){ var d=document.createElement('div'); d.className='row';
    var n=document.createElement('div'); n.className='n';
    var a=document.createElement('span'); a.textContent=f.name; var b=document.createElement('span'); b.textContent=(f.size/1048576).toFixed(1)+' MB';
    n.appendChild(a); n.appendChild(b); var bar=document.createElement('div'); bar.className='bar'; bar.appendChild(document.createElement('i'));
    d.appendChild(n); d.appendChild(bar); return d; }
  function one(f,i,first){ return new Promise(function(res){
    var fd=new FormData(); if(first&&note.value.trim()) fd.append('note',note.value.trim()); fd.append('file',f);
    var x=new XMLHttpRequest(), r=list.children[i], bar=r.querySelector('i');
    x.open('POST',location.pathname);
    x.upload.onprogress=function(e){ if(e.lengthComputable) bar.style.width=(e.loaded/e.total*100)+'%'; };
    x.onload=function(){ var j={}; try{j=JSON.parse(x.responseText)}catch(e){}
      if(x.status>=200&&x.status<300){ bar.style.width='100%'; res(j.back||null); }
      else { var e=document.createElement('div'); e.className='err'; e.textContent=j.message||'שגיאה בשליחה · Upload failed'; r.appendChild(e); res(false); } };
    x.onerror=function(){ var e=document.createElement('div'); e.className='err'; e.textContent='אין חיבור · Connection failed'; r.appendChild(e); res(false); };
    x.send(fd); }); }
  send.onclick=async function(){ send.disabled=true; fileEl.disabled=true; var files=Array.prototype.slice.call(fileEl.files), okAll=true, back=null;
    for(var i=0;i<files.length;i++){ var r=await one(files[i],i,i===0); if(r===false) okAll=false; else back=r||back; }
    if(okAll){ send.hidden=true; pick.hidden=true; note.hidden=true; done.hidden=false;
      if(back) setTimeout(function(){ location.href=back; },2500); }
    else { send.disabled=false; fileEl.disabled=false; } };
  document.getElementById('more').onclick=function(){ location.reload(); };
})();
</script>`;
