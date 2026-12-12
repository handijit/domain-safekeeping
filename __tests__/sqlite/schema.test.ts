import { DatabaseSync } from "node:sqlite";

import {
  createTableRegistry,
  DATA_TABLES,
  SchemaTooNewError,
} from "@handijitcom/data";
import { migrateDataTables } from "@handijitcom/data/sqlite";
import {
  migratePartySchema,
  PARTY_TABLES,
} from "@handijitcom/domain-party/sqlite";
import {
  migrateProductSchema,
  PRODUCT_TABLES,
} from "@handijitcom/domain-product/sqlite";
import {
  migrateStockSchema,
  STOCK_TABLES,
} from "@handijitcom/domain-stock/sqlite";
import { describe, expect, it } from "vitest";

import {
  migrateSafekeepingSchema,
  SAFEKEEPING_SCHEMA_STEPS,
  SAFEKEEPING_SCHEMA_SQL,
  SAFEKEEPING_SCHEMA_VERSION,
  SAFEKEEPING_TABLES,
  safekeepingSchemaVersion,
} from "../../lib/sqlite";

const columnsOf = (db: DatabaseSync, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[])
    .map((c) => c.name)
    .sort();

const fresh = (): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migratePartySchema(db);
  migrateProductSchema(db);
  migrateStockSchema(db);
  return db;
};

describe("the module's tables", () => {
  it("the data contract's evidence migrates an empty database to the module's tables, once", () => {
    const db = fresh();
    expect(safekeepingSchemaVersion(db)).toBe(0);
    expect(migrateSafekeepingSchema(db)).toEqual({
      from: 0,
      to: SAFEKEEPING_SCHEMA_VERSION,
    });
    expect(
      migrateSafekeepingSchema(db, { transaction: (work) => work() })
    ).toEqual({
      from: SAFEKEEPING_SCHEMA_VERSION,
      to: SAFEKEEPING_SCHEMA_VERSION,
    });
    expect(safekeepingSchemaVersion(db)).toBe(SAFEKEEPING_SCHEMA_VERSION);
    expect(SAFEKEEPING_SCHEMA_STEPS).toEqual([SAFEKEEPING_SCHEMA_SQL]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("matches the declarations, column for column, and syncs after the tables it references", () => {
    const db = fresh();
    migrateSafekeepingSchema(db);
    for (const table of Object.values(SAFEKEEPING_TABLES)) {
      const declared = [
        ...Object.keys(table.columns),
        ...(table.commonColumns
          ? ["id", "version", "created_at", "updated_at", "deleted_at"]
          : []),
        ...(table.search.length > 0 ? ["search"] : []),
      ].sort();
      expect(columnsOf(db, table.name), table.name).toEqual(declared);
    }
    const registry = createTableRegistry(
      ...Object.values(DATA_TABLES),
      ...Object.values(PARTY_TABLES),
      ...Object.values(PRODUCT_TABLES),
      ...Object.values(STOCK_TABLES),
      ...Object.values(SAFEKEEPING_TABLES)
    );
    expect(registry.problems()).toEqual([]);
    expect(
      registry
        .syncOrder()
        .filter((table) => table.prefix === "safekeeping_")
        .map((table) => table.name)
    ).toEqual([
      "safekeeping_item",
      "safekeeping_custody",
      "safekeeping_notice",
      "safekeeping_period",
    ]);
  });

  it("holds its rules in the file too: one live label, a tyre set's size, a bin only on a placement", () => {
    const db = fresh();
    migrateSafekeepingSchema(db);
    const statements = SAFEKEEPING_SCHEMA_SQL;
    expect(statements).toContain(
      "CREATE UNIQUE INDEX safekeeping_item_label_idx ON safekeeping_item (label_key) WHERE deleted_at IS NULL"
    );
    expect(statements).toContain(
      "CHECK ((type = 'tire_set') = (tire_size IS NOT NULL))"
    );
    expect(statements).toContain(
      "CHECK ((kind = 'place') = (bin_location_id IS NOT NULL))"
    );
    expect(statements).not.toMatch(/NOCASE|REAL|firma/i);
  });

  it("leaves a file of a later version alone", () => {
    const db = fresh();
    migrateSafekeepingSchema(db);
    db.exec(
      `UPDATE safekeeping_schema SET version = ${String(SAFEKEEPING_SCHEMA_VERSION + 1)}`
    );
    expect(() => migrateSafekeepingSchema(db)).toThrow(SchemaTooNewError);
  });
});
