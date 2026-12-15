-- AlterTable
ALTER TABLE "link_previews" ALTER COLUMN "title" SET DATA TYPE TEXT,
ALTER COLUMN "description" SET DATA TYPE TEXT,
ALTER COLUMN "site_name" SET DATA TYPE TEXT;

-- AlterTable
ALTER TABLE "media_assets" ALTER COLUMN "file_name" SET DATA TYPE TEXT;

-- AlterTable
ALTER TABLE "stories" ALTER COLUMN "caption" SET DATA TYPE TEXT;

-- AlterTable
ALTER TABLE "user_reports" ALTER COLUMN "details" SET DATA TYPE TEXT;

