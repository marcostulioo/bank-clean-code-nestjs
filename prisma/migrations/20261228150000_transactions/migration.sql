-- CreateEnum
CREATE TYPE "transaction_type" AS ENUM ('deposit', 'withdrawal', 'transfer');

-- CreateEnum
CREATE TYPE "entry_direction" AS ENUM ('debit', 'credit');

-- CreateTable
CREATE TABLE "transactions" (
    "id" UUID NOT NULL,
    "type" "transaction_type" NOT NULL,
    "source_account_id" UUID,
    "destination_account_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "transaction_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "direction" "entry_direction" NOT NULL,
    "amount_cents" BIGINT NOT NULL,
    "balance_after_cents" BIGINT NOT NULL,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "user_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "response" JSON,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("user_id","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_transaction_id_direction_key" ON "ledger_entries"("transaction_id", "direction");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_account_id_sequence_key" ON "ledger_entries"("account_id", "sequence" DESC);

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_source_account_id_fkey" FOREIGN KEY ("source_account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_destination_account_id_fkey" FOREIGN KEY ("destination_account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Prisma cannot express what follows. The domain enforces the same rules; the database is the last
-- line, for a script or a bug that bypasses it.

-- A deposit only has a destination, a withdrawal only a source, a transfer both and different.
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_accounts_match_type" CHECK (
    CASE "type"
        WHEN 'deposit' THEN "source_account_id" IS NULL AND "destination_account_id" IS NOT NULL
        WHEN 'withdrawal' THEN "source_account_id" IS NOT NULL AND "destination_account_id" IS NULL
        ELSE "source_account_id" IS NOT NULL AND "destination_account_id" IS NOT NULL
            AND "source_account_id" <> "destination_account_id"
    END
);

ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_amount_positive" CHECK ("amount_cents" > 0);
-- The same range as accounts_balance_in_range.
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_balance_in_range" CHECK (
    "balance_after_cents" BETWEEN 0 AND 9007199254740991
);

-- History is corrected by a new, opposite movement, never by changing what was written. The
-- triggers are per statement, so they also refuse TRUNCATE and a statement that matches no row.
CREATE FUNCTION "refuse_history_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only: % refused', TG_TABLE_NAME, TG_OP;
END $$;

CREATE TRIGGER "ledger_entries_append_only"
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "ledger_entries"
    FOR EACH STATEMENT EXECUTE FUNCTION "refuse_history_change"();

-- The type and the counterparty shown in a statement come from here, so this is history too.
CREATE TRIGGER "transactions_append_only"
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "transactions"
    FOR EACH STATEMENT EXECUTE FUNCTION "refuse_history_change"();
