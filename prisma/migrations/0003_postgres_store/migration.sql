-- Complete the durable store contract used by the API.
ALTER TABLE "User" ADD COLUMN "role" "Role" NOT NULL DEFAULT 'VIEWER';

ALTER TABLE "Session"
ADD COLUMN "userAgent" TEXT NOT NULL DEFAULT 'unknown',
ADD COLUMN "clientIp" TEXT,
ADD COLUMN "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "ShareLink"
ADD COLUMN "tokenEncrypted" TEXT,
ADD COLUMN "createdBy" TEXT;

CREATE TABLE "Favorite" (
    "userId" TEXT NOT NULL,
    "mapId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Favorite_pkey" PRIMARY KEY ("userId", "mapId")
);

CREATE TABLE "ImportMarker" (
    "id" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "sourcePath" TEXT NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ImportMarker_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Favorite_mapId_idx" ON "Favorite"("mapId");
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_mapId_fkey" FOREIGN KEY ("mapId") REFERENCES "Map"("id") ON DELETE CASCADE ON UPDATE CASCADE;
