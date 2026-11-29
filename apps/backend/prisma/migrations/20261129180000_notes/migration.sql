-- CreateTable
CREATE TABLE "notes" (
    "id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "pageUrl" TEXT NOT NULL,
    "pageTitle" TEXT NOT NULL DEFAULT '',
    "selector" TEXT,
    "textHint" TEXT,
    "label" TEXT,
    "viewportW" INTEGER NOT NULL,
    "viewportH" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "note_history" (
    "id" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "note_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notes_pageUrl_createdAt_idx" ON "notes"("pageUrl", "createdAt");

-- CreateIndex
CREATE INDEX "notes_status_deletedAt_idx" ON "notes"("status", "deletedAt");

-- CreateIndex
CREATE INDEX "note_history_noteId_at_idx" ON "note_history"("noteId", "at");

-- AddForeignKey
ALTER TABLE "note_history" ADD CONSTRAINT "note_history_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

