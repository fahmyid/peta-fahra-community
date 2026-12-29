-- Version records must contain a restorable document snapshot.
ALTER TABLE "Version"
ADD COLUMN "description" TEXT,
ADD COLUMN "documentJson" JSONB,
ADD COLUMN "pinned" BOOLEAN NOT NULL DEFAULT false;

-- Existing rows predate durable snapshots. Use the map document as their
-- recovery point, then enforce the invariant for all future versions.
UPDATE "Version" AS version
SET "documentJson" = map."documentJson"
FROM "Map" AS map
WHERE version."mapId" = map."id" AND version."documentJson" IS NULL;

ALTER TABLE "Version" ALTER COLUMN "documentJson" SET NOT NULL;
