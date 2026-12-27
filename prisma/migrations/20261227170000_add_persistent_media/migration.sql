-- Add nullable media references without changing existing records.
ALTER TABLE "Story" ADD COLUMN "introVideoPath" TEXT;
ALTER TABLE "Scene" ADD COLUMN "imagePath" TEXT;
