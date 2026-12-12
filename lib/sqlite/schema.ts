import { searchIndexTableSql } from "@handijitcom/data/node";
import {
  COMMON_COLUMNS_SQL,
  liveUniqueIndexSql,
  migrateModule,
  moduleSchemaVersion,
  SEARCH_COLUMN_SQL,
} from "@handijitcom/data/sqlite";
import type {
  ModuleStep,
  SqlConnection,
  Transaction,
} from "@handijitcom/data/sqlite";

import { SAFEKEEPING_TABLES } from "./tables";

/**
 * The module's tables (declared in `SAFEKEEPING_TABLES`), in one step: the first version.
 *
 * - The main and ledger tables carry the common columns: a UUIDv7 `id`, `version`, ISO 8601
 *   `created_at` and `updated_at`, `deleted_at`. A label is unique among live records by its
 *   folded key (`label_key`, `@handijitcom/data`'s `uniqueKey`), never `COLLATE NOCASE`.
 * - A bin has no table here: it is a leaf of `@handijitcom/domain-stock`'s location tree
 *   (`stock_location`), referenced by a foreign key in the dependency's direction, as the
 *   warehouse is (`stock_warehouse`) and the owner's account in `@handijitcom/domain-party`
 *   (`party_account`). A job, an object, a message and a period's charge are polymorphic
 *   references (`<role>_type` + `<role>_id`, ORTAK §2).
 * - The tread depth is `Qty4` millimetres.
 * - The ledgers (`safekeeping_custody`, `safekeeping_notice`) are only added to and keep no bond
 *   column: a wrong line is followed by the right one, never changed. A notice may answer a step
 *   of the notice schedule (the day of waiting and the day the waiting started): one notice per
 *   step of a stint (`notifyDue` runs again without telling twice).
 * - `safekeeping_position` is derived: keyed by its item, kept in the write's transaction and
 *   rebuilt from the ledger and the periods at will.
 * - Every index carries a query: an item by label, by owner, by job, by object, the newest of a
 *   warehouse; an item's ledger in order, a bin's lines and the weekly intake and hand-back
 *   report; an item's notices, its steps and the log by time; an item's periods and the periods
 *   ending in a range; the stored item of a bin, the open items of a warehouse and those waiting.
 * - `safekeeping_item_fts` is `@handijitcom/data`'s search index table (`searchIndexTableSql`) of
 *   each item's folded words, keyed by `safekeeping_search_row.rowid` (an explicit integer key a
 *   `VACUUM` keeps). Both are auxiliary and rebuilt from the items at will.
 */
const SAFEKEEPING_SCHEMA_SQL = `
CREATE TABLE safekeeping_item (
  ${COMMON_COLUMNS_SQL},
  type TEXT NOT NULL CHECK (length(type) BETWEEN 1 AND 40),
  warehouse_id TEXT NOT NULL REFERENCES stock_warehouse (id),
  account_id TEXT NOT NULL REFERENCES party_account (id),
  label_code TEXT NOT NULL,
  label_key TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  piece_count INTEGER NOT NULL DEFAULT 1 CHECK (piece_count >= 1),
  job_type TEXT,
  job_id TEXT,
  asset_type TEXT,
  asset_id TEXT,
  tire_size TEXT,
  tire_brand TEXT,
  tire_season TEXT CHECK (tire_season IN ('summer', 'winter', 'all_season')),
  tire_week TEXT,
  tire_tread INTEGER CHECK (tire_tread IS NULL OR tire_tread BETWEEN 0 AND 300000),
  tire_with_rim INTEGER CHECK (tire_with_rim IN (0, 1)),
  tire_load_index TEXT,
  note TEXT NOT NULL DEFAULT '',
  planned_out_on TEXT,
  ${SEARCH_COLUMN_SQL},
  CHECK ((job_type IS NULL) = (job_id IS NULL)),
  CHECK ((asset_type IS NULL) = (asset_id IS NULL)),
  CHECK ((type = 'tire_set') = (tire_size IS NOT NULL))
);
${liveUniqueIndexSql("safekeeping_item_label_idx", "safekeeping_item", ["label_key"])};
CREATE INDEX safekeeping_item_account_idx ON safekeeping_item (account_id, created_at);
CREATE INDEX safekeeping_item_job_idx ON safekeeping_item (job_type, job_id) WHERE job_id IS NOT NULL;
CREATE INDEX safekeeping_item_asset_idx ON safekeeping_item (asset_type, asset_id) WHERE asset_id IS NOT NULL;
CREATE INDEX safekeeping_item_newest_idx ON safekeeping_item (warehouse_id, created_at, id);
CREATE INDEX safekeeping_item_created_idx ON safekeeping_item (created_at, id);

CREATE TABLE safekeeping_custody (
  ${COMMON_COLUMNS_SQL},
  item_id TEXT NOT NULL REFERENCES safekeeping_item (id),
  kind TEXT NOT NULL CHECK (kind IN ('intake', 'place', 'take_out', 'ready', 'release', 'cancel')),
  occurred_at TEXT NOT NULL,
  bin_location_id TEXT REFERENCES stock_location (id),
  scanned_bin TEXT NOT NULL DEFAULT '',
  scanned_label TEXT NOT NULL DEFAULT '',
  verification TEXT NOT NULL DEFAULT 'none' CHECK (verification IN ('none', 'scan', 'override')),
  handed_to TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  CHECK ((kind = 'place') = (bin_location_id IS NOT NULL))
);
CREATE INDEX safekeeping_custody_item_idx ON safekeeping_custody (item_id, occurred_at, created_at, id);
CREATE INDEX safekeeping_custody_bin_idx ON safekeeping_custody (bin_location_id) WHERE bin_location_id IS NOT NULL;
CREATE INDEX safekeeping_custody_flow_idx ON safekeeping_custody (occurred_at) WHERE kind IN ('intake', 'release');

CREATE TABLE safekeeping_notice (
  ${COMMON_COLUMNS_SQL},
  item_id TEXT NOT NULL REFERENCES safekeeping_item (id),
  sent_at TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email', 'phone', 'letter', 'in_person', 'other')),
  recipient TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  message_type TEXT,
  message_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  step_days INTEGER CHECK (step_days IS NULL OR step_days BETWEEN 1 AND 3650),
  step_since TEXT,
  CHECK ((message_type IS NULL) = (message_id IS NULL)),
  CHECK ((step_since IS NULL) = (step_days IS NULL))
);
CREATE INDEX safekeeping_notice_item_idx ON safekeeping_notice (item_id, sent_at, id);
CREATE INDEX safekeeping_notice_time_idx ON safekeeping_notice (sent_at, id);
CREATE UNIQUE INDEX safekeeping_notice_step_idx ON safekeeping_notice (item_id, step_since, step_days) WHERE step_days IS NOT NULL;

CREATE TABLE safekeeping_period (
  ${COMMON_COLUMNS_SQL},
  item_id TEXT NOT NULL REFERENCES safekeeping_item (id),
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  season_label TEXT NOT NULL DEFAULT '',
  charge_type TEXT,
  charge_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  CHECK (ends_on >= starts_on),
  CHECK ((charge_type IS NULL) = (charge_id IS NULL))
);
CREATE INDEX safekeeping_period_item_idx ON safekeeping_period (item_id, starts_on) WHERE deleted_at IS NULL;
CREATE INDEX safekeeping_period_end_idx ON safekeeping_period (ends_on, item_id) WHERE deleted_at IS NULL;

CREATE TABLE safekeeping_position (
  item_id TEXT PRIMARY KEY REFERENCES safekeeping_item (id),
  warehouse_id TEXT NOT NULL REFERENCES stock_warehouse (id),
  status TEXT NOT NULL CHECK (status IN ('received', 'stored', 'out', 'released', 'cancelled')),
  bin_location_id TEXT REFERENCES stock_location (id),
  status_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  ready_on TEXT,
  period_end_on TEXT,
  waiting_since TEXT,
  closed_at TEXT,
  CHECK ((status = 'stored') = (bin_location_id IS NOT NULL))
);
CREATE INDEX safekeeping_position_bin_idx ON safekeeping_position (bin_location_id) WHERE bin_location_id IS NOT NULL;
CREATE INDEX safekeeping_position_open_idx ON safekeeping_position (warehouse_id, status) WHERE closed_at IS NULL;
CREATE INDEX safekeeping_position_waiting_idx ON safekeeping_position (waiting_since, item_id) WHERE waiting_since IS NOT NULL;

CREATE TABLE safekeeping_search_row (
  rowid INTEGER PRIMARY KEY,
  item_id TEXT NOT NULL UNIQUE
);

${searchIndexTableSql("safekeeping_item_fts")};
`;

/** The steps, in order: step `n` takes the tables from version `n - 1` to `n`. */
const SAFEKEEPING_SCHEMA_STEPS: readonly ModuleStep[] = Object.freeze([
  SAFEKEEPING_SCHEMA_SQL,
]);

/** The version this package's service expects. */
const SAFEKEEPING_SCHEMA_VERSION = SAFEKEEPING_SCHEMA_STEPS.length;

/** Options of `migrateSafekeepingSchema`. */
type MigrateSafekeepingOptions = {
  /** The host's transaction helper; default savepoints, which nest in the host's transaction. */
  transaction?: Transaction;
};

/**
 * Brings the module's tables to `SAFEKEEPING_SCHEMA_VERSION` with `@handijitcom/data`'s module
 * migration (`migrateModule`, version in `safekeeping_schema`), inside one transaction.
 * Idempotent. Call it after `migrateDataTables`, `@handijitcom/domain-party`'s
 * `migratePartySchema` and `@handijitcom/domain-stock`'s `migrateStockSchema` (whose tables it
 * references). A database newer than this package throws data's `SchemaTooNewError` instead of
 * being changed.
 */
const migrateSafekeepingSchema = (
  db: SqlConnection,
  { transaction }: MigrateSafekeepingOptions = {}
): { from: number; to: number } =>
  migrateModule(db, {
    name: "safekeeping",
    steps: SAFEKEEPING_SCHEMA_STEPS,
    ...(transaction === undefined ? {} : { transaction }),
  });

/**
 * The module as an engine's migration chain takes it (`@handijitcom/engine-kit`'s
 * `defineEngineModule`): its name, layer, tables and steps, after `party` and `stock` (the
 * accounts, warehouses and locations it references). `safekeeping_schema`, the version table, is
 * among the tables.
 */
const SAFEKEEPING_MODULE = Object.freeze({
  name: "safekeeping",
  layer: "domain",
  tables: Object.freeze(Object.values(SAFEKEEPING_TABLES)),
  steps: SAFEKEEPING_SCHEMA_STEPS,
  after: Object.freeze(["party", "stock"]),
} as const);

/** The version of the module's tables in `db` (0: none). Reads only. */
const safekeepingSchemaVersion = (db: SqlConnection): number =>
  moduleSchemaVersion(db, "safekeeping");

export {
  migrateSafekeepingSchema,
  SAFEKEEPING_MODULE,
  SAFEKEEPING_SCHEMA_SQL,
  SAFEKEEPING_SCHEMA_STEPS,
  SAFEKEEPING_SCHEMA_VERSION,
  safekeepingSchemaVersion,
};
export type { MigrateSafekeepingOptions };
