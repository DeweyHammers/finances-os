/**
 * schema.ts — what the data layer knows about every table.
 *
 * The SQL that CREATES the tables is generated from prisma/schema.prisma
 * (shared/data/schema.sql, see scripts/generate-schema-sql.ts). This file is
 * the hand-written, typed view of the same models that the CRUD code needs at
 * runtime: column names in declaration order, their Prisma scalar type (which
 * decides how a value is validated, stored and read back), nullability and
 * the two client-side defaults Prisma used to fill in (`cuid()` ids and
 * `now()` timestamps). schema.test.ts checks this file against schema.sql
 * column by column, so the two can't drift apart silently.
 *
 * Storage conventions (identical to what the Prisma client wrote, so an
 * existing dev.db / PROD database is read and written in place):
 *   String   → TEXT
 *   Int      → INTEGER
 *   Float    → REAL
 *   Boolean  → INTEGER 0 / 1
 *   DateTime → INTEGER Unix milliseconds (older rows may hold ISO text or a
 *              CURRENT_TIMESTAMP "YYYY-MM-DD HH:MM:SS" string; both are read)
 */

/**
 * Version of the database shape this build of the app understands. Bump it
 * with every schema change (together with a migration step in migrations.ts)
 * and regenerate schema.sql. Phase D of plans/phone-app-and-sync.md gates sync
 * on it: an app older than the database refuses to write.
 *
 *   1  the Prisma-era shape (Oct 2026)
 *   2  Income.baseHours / baseTaxes / baseFlatDeductions + the IncomeOverride
 *      table (per-week income, Nov 2026)
 *   3  Income.workWeekStart (the weekday a work week starts on) + the
 *      BillNoCharge table (a bill payment that is not charged, e.g. a free
 *      month — Plan page only; Nov 2026)
 *   4  the BillOverride table (a bill's temporary amount for one month — a
 *      plan input; Nov 2026)
 *   5  bank import (Dec 2026, plans/bank-import.md): Account.bankAccountId,
 *      AccountTransaction.bankTransactionId / bankDescription / bankMerchant /
 *      importedAt / needsReview, and the BankRule, BankSync and PushDevice
 *      tables. None of it is a plan input.
 */
export const SCHEMA_VERSION = 5;

export type ScalarType = "String" | "Int" | "Float" | "Boolean" | "DateTime";

export interface Column {
  name: string;
  type: ScalarType;
  /** Column accepts NULL (Prisma `Type?`). */
  nullable: boolean;
  /**
   * Value the data layer generates when the caller omits the column:
   *   "cuid" — a 25-char id like Prisma's `@default(cuid())`
   *   "now"  — the current time, like `@default(now())`
   * Literal defaults (`@default(0)`, `@default("Q1")`, …) live in the DDL and
   * are applied by SQLite when the column is left out of the INSERT.
   */
  generated?: "cuid" | "now";
}

export interface Model {
  /** Prisma model name = table name = REST resource name (`/api/Bill`). */
  name: string;
  columns: Column[];
  /** Name of the primary-key column (always a single column here). */
  idColumn: string;
  /**
   * Not reachable through `/api/:resource`. The schema-version table is
   * bookkeeping for the data layer, not user data.
   */
  internal?: boolean;
}

/**
 * Mini-DSL so the table below stays readable: one string per column,
 * `"<name> <Type>[?] [cuid|now]"`. The first column is the id.
 */
function model(name: string, specs: string[], opts: { internal?: boolean } = {}): Model {
  const columns = specs.map((spec): Column => {
    const [colName, rawType, generated] = spec.split(/\s+/);
    const nullable = rawType.endsWith("?");
    const type = (nullable ? rawType.slice(0, -1) : rawType) as ScalarType;
    if (!["String", "Int", "Float", "Boolean", "DateTime"].includes(type)) {
      throw new Error(`schema.ts: bad column spec "${spec}" in ${name}`);
    }
    if (generated !== undefined && generated !== "cuid" && generated !== "now") {
      throw new Error(`schema.ts: bad generated kind "${generated}" in ${name}`);
    }
    return { name: colName, type, nullable, ...(generated ? { generated } : {}) };
  });
  return { name, columns, idColumn: columns[0].name, ...opts };
}

/** Every model, in prisma/schema.prisma order. */
export const MODELS: readonly Model[] = [
  model("Income", [
    "id String cuid",
    "name String",
    "amount Float",
    "paymentCycle String",
    "payDay Int",
    "payWeekOffset Int",
    "isPrimary Boolean",
    // Schema version 2. Last on purpose — see migrations.ts (ALTER TABLE
    // appends, so a migrated file and a fresh one keep the same order).
    "baseHours Float?",
    "baseTaxes Float?",
    "baseFlatDeductions Float?",
    // Schema version 3, appended for the same reason. 0 = Sun … 6 = Sat;
    // null = the work week runs payday to payday. Display only.
    "workWeekStart Int?",
  ]),
  // Schema version 2: one paycheck that differs from Income.amount, keyed by
  // income + the payday's date as a YYYYMMDD number (unique together).
  model("IncomeOverride", [
    "id String cuid",
    "incomeId String",
    "payDate Int", // YYYYMMDD, e.g. 20261118
    "amount Float",
    "hours Float?",
  ]),
  // `id` defaults to 'global' in the DDL (no cuid): the single settings row.
  model("AppSettings", [
    "id String",
    "paymentCycle String",
    "payDay Int",
    "eddActive Boolean",
    "eddRemainingBalance Float",
    "baseEddWeeklyAmount Float",
    "w2Active Boolean",
    "w2Amount Float",
    "upworkActive Boolean",
    "upworkTaxProvisionPercent Float",
    "upworkExpensesHoldActive Boolean",
    "upworkExpensesHoldAmount Float",
    "upworkMinWithdrawalAmount Float",
    "wifeMonthlyAmount Float",
    "wifeWeeklyTargetCents Int",
    "optimizedInputsSig String?",
  ]),
  model("Earning", [
    "id String cuid",
    "amount Float",
    "date DateTime now",
    "description String?",
    "isWithdrawn Boolean",
  ]),
  model("Withdrawal", ["id String cuid", "amount Float", "date DateTime now", "description String?"]),
  model("DeductibleExpense", ["id String cuid", "amount Float", "date DateTime now", "description String?"]),
  model("EddPayment", ["id String cuid", "amount Float", "date DateTime now"]),
  model("Client", ["id String cuid", "name String"]),
  model("Contract", [
    "id String cuid",
    "name String",
    "status String",
    "type String",
    "grossRate Float",
    "netRate Float",
    "feePercent Float",
    "weeklyHours Int",
    "startDate DateTime now",
    "endDate DateTime?",
    "completedDate DateTime?",
    "clientId String",
  ]),
  model("ContractEntry", [
    "id String cuid",
    "date DateTime now",
    "grossPay Float",
    "netPay Float",
    "hours Float",
    "contractId String",
  ]),
  model("Bill", [
    "id String cuid",
    "name String",
    "amount Float",
    "dueDate Int",
    "withdrawalCycle String",
    "isAutoPay Boolean",
    "neverSplit Boolean",
  ]),
  model("BillSplit", [
    "id String cuid",
    "billId String",
    "monthKey String",
    "weekIndex Int",
    "amountCents Int",
    "occurrenceCoord Int",
  ]),
  // Schema version 3: one payment of a bill that is not being charged (a free
  // month), keyed by bill + the payment's real due date as a YYYYMMDD number
  // (unique together). Read by the Plan page only.
  model("BillNoCharge", [
    "id String cuid",
    "billId String",
    "dueDateKey Int", // YYYYMMDD, e.g. 20261120
  ]),
  // Schema version 4: one month in which a bill costs something other than
  // Bill.amount (a temporary amount), keyed by bill + the calendar month the
  // payment is due in as a YYYYMM number (unique together). A plan input:
  // Optimize, the Overview and the Plan page all read it.
  model("BillOverride", [
    "id String cuid",
    "billId String",
    "dueMonth Int", // YYYYMM, e.g. 202612
    "amount Float",
  ]),
  model("Personal", [
    "id String cuid",
    "name String",
    "amount Float",
    "dueDate Int",
    "weekOfMonth Int?",
    "withdrawalCycle String",
    "repeatWeekly Boolean",
    "splitAcrossWeeks Boolean",
  ]),
  model("YearlyCost", ["id String cuid", "name String", "amount Float", "month Int", "day Int"]),
  model("JobReported", ["id String cuid", "employerName String", "date DateTime now"]),
  model("Account", [
    "id String cuid",
    "name String",
    "notes String?",
    "closed Boolean",
    "sortOrder Int",
    // Schema version 5, appended (see migrations.ts): the connector's id of
    // the bank account this app account mirrors. Unique; null = not fed.
    "bankAccountId String?",
  ]),
  model("AccountTransaction", [
    "id String cuid",
    "accountId String",
    "date DateTime now",
    "payeeId String?",
    "categoryItemId String?",
    "categoryName String?",
    "memo String?",
    "inflowCents Int",
    "outflowCents Int",
    "isAdjustment Boolean",
    "cleared Boolean", // false = still pending at the bank (bank import only)
    // Schema version 5, appended: where a row came from at the bank.
    "bankTransactionId String?", // the connector's id (pending, then posted); unique
    "bankDescription String?", // the bank's own line, as last reported
    "bankMerchant String?", // the other party's name; its normalised form is the rule key
    "importedAt DateTime?", // when the import created the row; null = typed by hand
    "needsReview Boolean?", // the inbox; null (a row loaded from an older build's dump) reads as false
  ]),
  model("Payee", ["id String cuid", "name String"]),
  model("BudgetCategoryGroup", ["id String cuid", "name String", "sortOrder Int"]),
  model("BudgetCategorySubsection", ["id String cuid", "groupId String", "name String", "sortOrder Int"]),
  model("BudgetCategoryItem", [
    "id String cuid",
    "groupId String",
    "subsectionId String?",
    "name String",
    "sortOrder Int",
    "sourceType String",
    "sourceBillId String?",
    "sourcePersonalName String?",
    "customAmountCents Int?",
    "customCycle String?",
  ]),
  model("BudgetMonth", ["id String cuid", "month DateTime", "categoryItemId String", "assignedCents Int"]),
  // ── Schema version 5: bank import (plans/bank-import.md) ──────────────────
  // What to do with a bank transaction from one merchant, learned once.
  // Unique on merchantKey + direction.
  model("BankRule", [
    "id String cuid",
    "merchantKey String", // normalised, e.g. "corner market"
    "direction String", // "OUT" | "IN"
    "kind String", // "CATEGORY" | "INCOME" | "ASK"
    "merchantName String", // as first seen, for display
    "payeeId String?",
    "categoryItemId String?",
    "createdAt DateTime now",
  ]),
  // One row per bank connection: the Bank page's list and the cloud job's
  // place (the cursor lives with the rows it filled). No key or token.
  model("BankSync", [
    "id String cuid",
    "connectionId String", // the connector's id of the connection; unique
    "bankName String",
    "importFromDay Int?", // YYYYMMDD, the day the import began
    "cursor String?",
    "accounts String?", // JSON: the connection's bank accounts and "don't import"
    "lastCheckedAt DateTime?",
    "lastTransactionAt DateTime?",
    "lastError String?", // an error CODE, never message text
    "needsReconnect Boolean",
    "removedAt DateTime?",
    "createdAt DateTime now",
  ]),
  // A phone that wants notifications: its push address. Written by the phone.
  model("PushDevice", [
    "id String cuid",
    "address String", // unique
    "platform String",
    "name String?",
    "settings String?", // JSON: which alerts this device wants
    "updatedAt DateTime now",
  ]),
  model("SchemaVersion", ["version Int", "appliedAt DateTime now"], { internal: true }),
];

const BY_LOWER_NAME = new Map(MODELS.map((m) => [m.name.toLowerCase(), m]));

/**
 * The model behind a REST resource name, matched case-insensitively exactly
 * as the old `getModel()` did against the Prisma client's keys (`/api/Bill`,
 * `/api/bill` and `/api/BILL` all reach the Bill table). Internal tables and
 * unknown names give `undefined`, which the routes turn into a 404.
 */
export function resolveModel(resource: string): Model | undefined {
  const m = BY_LOWER_NAME.get(resource.toLowerCase());
  return m && !m.internal ? m : undefined;
}

/** Same lookup by exact model name, internal tables included. */
export function getModelByName(name: string): Model {
  const m = BY_LOWER_NAME.get(name.toLowerCase());
  if (!m) throw new Error(`Unknown model ${name}`);
  return m;
}
