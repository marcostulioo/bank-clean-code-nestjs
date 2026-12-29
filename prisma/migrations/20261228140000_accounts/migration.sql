-- CreateEnum
CREATE TYPE "account_status" AS ENUM ('open', 'closed');

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "status" "account_status" NOT NULL,
    "balance_cents" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "accounts_owner_id_idx" ON "accounts"("owner_id");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prisma cannot express a CHECK, so these are written by hand. The entity enforces the same rules;
-- the database is the last line, for a script or a bug that bypasses the entity. 9007199254740991
-- is Number.MAX_SAFE_INTEGER, the largest balance the API can send as a JSON number.
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_balance_in_range" CHECK (
    "balance_cents" BETWEEN 0 AND 9007199254740991
);

-- A closed account has a closing time and no money; an open one has no closing time.
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_status_consistent" CHECK (
    ("status" = 'open' AND "closed_at" IS NULL)
    OR ("status" = 'closed' AND "closed_at" IS NOT NULL AND "balance_cents" = 0)
);
