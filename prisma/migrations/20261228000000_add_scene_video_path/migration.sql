-- Add an optional persisted video reference to each Scene.
ALTER TABLE "Scene" ADD COLUMN "videoPath" TEXT;
