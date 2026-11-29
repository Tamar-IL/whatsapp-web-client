-- AlterTable
ALTER TABLE "ai_chat_configs" ADD COLUMN     "actionIds" JSONB,
ADD COLUMN     "model" TEXT;

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "ringtone" TEXT;

-- CreateTable
CREATE TABLE "ai_sessions" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT 'New chat',
    "model" TEXT,
    "conversationId" TEXT,
    "messages" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_sessions_updatedAt_idx" ON "ai_sessions"("updatedAt" DESC);

