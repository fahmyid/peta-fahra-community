-- Collapse Role to OWNER|USER, move share links onto their own ShareRole enum,
-- and require a password hash on every user account.

CREATE TYPE "ShareRole" AS ENUM ('VIEWER', 'EDITOR');

ALTER TABLE "ShareLink"
  ALTER COLUMN "role" TYPE "ShareRole"
  USING (CASE WHEN "role"::TEXT = 'EDITOR' THEN 'EDITOR' ELSE 'VIEWER' END)::"ShareRole";

CREATE TYPE "Role_new" AS ENUM ('OWNER', 'USER');

ALTER TABLE "User" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "User"
  ALTER COLUMN "role" TYPE "Role_new"
  USING (CASE WHEN "role"::TEXT = 'OWNER' THEN 'OWNER' ELSE 'USER' END)::"Role_new";
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'USER'::"Role_new";

ALTER TABLE "WorkspaceMember"
  ALTER COLUMN "role" TYPE "Role_new"
  USING (CASE WHEN "role"::TEXT = 'OWNER' THEN 'OWNER' ELSE 'USER' END)::"Role_new";

DROP TYPE "Role";
ALTER TYPE "Role_new" RENAME TO "Role";

-- Legacy rows without a password can never authenticate; lock them with a
-- non-matching sentinel instead of leaving the column nullable.
UPDATE "User" SET "passwordHash" = 'locked:no-password-set' WHERE "passwordHash" IS NULL;
ALTER TABLE "User" ALTER COLUMN "passwordHash" SET NOT NULL;
