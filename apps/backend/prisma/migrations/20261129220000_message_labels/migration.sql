-- AlterTable
ALTER TABLE "labels" ADD COLUMN "scope" TEXT NOT NULL DEFAULT 'chat';

-- CreateTable
CREATE TABLE "message_labels" (
    "messageId" TEXT NOT NULL,
    "labelId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_labels_pkey" PRIMARY KEY ("messageId","labelId")
);

-- CreateIndex
CREATE INDEX "message_labels_labelId_idx" ON "message_labels"("labelId");

-- AddForeignKey
ALTER TABLE "message_labels" ADD CONSTRAINT "message_labels_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_labels" ADD CONSTRAINT "message_labels_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "labels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
