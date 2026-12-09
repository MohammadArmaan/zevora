-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "MessageType" ADD VALUE 'CONTACT';
ALTER TYPE "MessageType" ADD VALUE 'POLL';
ALTER TYPE "MessageType" ADD VALUE 'EVENT';

-- CreateTable
CREATE TABLE "message_responses" (
    "message_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "value" VARCHAR(32) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_responses_pkey" PRIMARY KEY ("message_id","user_id","value")
);

-- CreateIndex
CREATE INDEX "message_responses_message_id_idx" ON "message_responses"("message_id");

-- AddForeignKey
ALTER TABLE "message_responses" ADD CONSTRAINT "message_responses_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_responses" ADD CONSTRAINT "message_responses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

