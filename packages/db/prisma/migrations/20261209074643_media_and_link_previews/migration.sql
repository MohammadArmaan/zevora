-- CreateEnum
CREATE TYPE "LinkPreviewStatus" AS ENUM ('OK', 'FAILED');

-- AlterTable
ALTER TABLE "media_assets" ADD COLUMN     "conversation_id" UUID,
ADD COLUMN     "file_name" VARCHAR(255),
ADD COLUMN     "thumb_key" TEXT;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "link_preview_id" UUID;

-- CreateTable
CREATE TABLE "message_attachments" (
    "message_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "message_attachments_pkey" PRIMARY KEY ("message_id","asset_id")
);

-- CreateTable
CREATE TABLE "link_previews" (
    "id" UUID NOT NULL,
    "url_hash" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "status" "LinkPreviewStatus" NOT NULL,
    "title" VARCHAR(300),
    "description" VARCHAR(600),
    "site_name" VARCHAR(120),
    "image_key" TEXT,
    "image_width" INTEGER,
    "image_height" INTEGER,
    "fetched_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "link_previews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "message_attachments_asset_id_idx" ON "message_attachments"("asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "link_previews_url_hash_key" ON "link_previews"("url_hash");

-- CreateIndex
CREATE INDEX "media_assets_conversation_id_idx" ON "media_assets"("conversation_id");

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_link_preview_id_fkey" FOREIGN KEY ("link_preview_id") REFERENCES "link_previews"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

