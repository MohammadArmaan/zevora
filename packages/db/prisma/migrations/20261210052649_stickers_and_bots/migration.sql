-- CreateTable
CREATE TABLE "stickers" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "pack" VARCHAR(40) NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stickers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bots" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "handle" CITEXT NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "emoji" VARCHAR(16) NOT NULL,
    "about" VARCHAR(160) NOT NULL DEFAULT '',
    "instructions" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_bots" (
    "conversation_id" UUID NOT NULL,
    "bot_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversation_bots_pkey" PRIMARY KEY ("conversation_id","bot_id")
);

-- CreateIndex
CREATE INDEX "stickers_owner_id_created_at_idx" ON "stickers"("owner_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "stickers_owner_id_asset_id_key" ON "stickers"("owner_id", "asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "bots_handle_key" ON "bots"("handle");

-- CreateIndex
CREATE INDEX "bots_owner_id_idx" ON "bots"("owner_id");

-- CreateIndex
CREATE INDEX "conversation_bots_bot_id_idx" ON "conversation_bots"("bot_id");

-- AddForeignKey
ALTER TABLE "stickers" ADD CONSTRAINT "stickers_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stickers" ADD CONSTRAINT "stickers_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bots" ADD CONSTRAINT "bots_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_bots" ADD CONSTRAINT "conversation_bots_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_bots" ADD CONSTRAINT "conversation_bots_bot_id_fkey" FOREIGN KEY ("bot_id") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

