-- AlterTable
ALTER TABLE "stories" ADD COLUMN     "audio_start_ms" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "framing" JSONB;

