CREATE TYPE "AttachmentStatus" AS ENUM ('PENDING', 'READY', 'QUARANTINED', 'DELETED');
CREATE TYPE "AttachmentKind" AS ENUM ('IMAGE', 'FILE');

CREATE TABLE "Attachment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "normalizedExtension" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "status" "AttachmentStatus" NOT NULL DEFAULT 'PENDING',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "Attachment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "NodeAttachment" (
    "id" TEXT NOT NULL,
    "mapId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "attachmentId" TEXT NOT NULL,
    "kind" "AttachmentKind" NOT NULL,
    "orderIndex" INTEGER NOT NULL DEFAULT 0,
    "caption" TEXT,
    "altText" TEXT,
    "decorative" BOOLEAN NOT NULL DEFAULT false,
    "displayMode" TEXT NOT NULL DEFAULT 'list',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "NodeAttachment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VersionAttachment" (
    "versionId" TEXT NOT NULL,
    "attachmentId" TEXT NOT NULL,
    CONSTRAINT "VersionAttachment_pkey" PRIMARY KEY ("versionId", "attachmentId")
);

CREATE UNIQUE INDEX "Attachment_workspaceId_sha256_key" ON "Attachment"("workspaceId", "sha256");
CREATE INDEX "Attachment_workspaceId_status_createdAt_idx" ON "Attachment"("workspaceId", "status", "createdAt");
CREATE UNIQUE INDEX "NodeAttachment_mapId_nodeId_attachmentId_key" ON "NodeAttachment"("mapId", "nodeId", "attachmentId");
CREATE INDEX "NodeAttachment_mapId_nodeId_orderIndex_idx" ON "NodeAttachment"("mapId", "nodeId", "orderIndex");
CREATE INDEX "NodeAttachment_attachmentId_idx" ON "NodeAttachment"("attachmentId");
CREATE INDEX "VersionAttachment_attachmentId_idx" ON "VersionAttachment"("attachmentId");

ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NodeAttachment" ADD CONSTRAINT "NodeAttachment_mapId_fkey" FOREIGN KEY ("mapId") REFERENCES "Map"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NodeAttachment" ADD CONSTRAINT "NodeAttachment_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "Attachment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "VersionAttachment" ADD CONSTRAINT "VersionAttachment_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "Version"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VersionAttachment" ADD CONSTRAINT "VersionAttachment_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "Attachment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
