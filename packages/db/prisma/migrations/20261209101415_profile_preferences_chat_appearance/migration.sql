-- AlterTable
ALTER TABLE "conversation_members" ADD COLUMN     "appearance" JSONB;

-- AlterTable
ALTER TABLE "user_profiles" ADD COLUMN     "avatar_preset" TEXT,
ADD COLUMN     "motto" TEXT,
ADD COLUMN     "preferences" JSONB NOT NULL DEFAULT '{}';

