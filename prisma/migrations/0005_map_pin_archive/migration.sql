ALTER TABLE "Map"
ADD COLUMN "pinnedAt" TIMESTAMP(3),
ADD COLUMN "archivedAt" TIMESTAMP(3);

CREATE INDEX "Map_workspaceId_deletedAt_archivedAt_pinnedAt_updatedAt_idx"
ON "Map"("workspaceId", "deletedAt", "archivedAt", "pinnedAt", "updatedAt");
