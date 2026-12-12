#!/bin/sh
# The gate measures the source; this measures the tarball a consumer installs. It packs the built
# package, installs the tarball into an empty project with its peers from npm, loads every entry
# by its published name as an ES module and as CommonJS, and runs real work through each: a
# migrated file where a tyre set is received, placed by scanning its bin and its label, refused on
# a wrong label with its reason, handed back by the right one, and the invariants hold.
# Run it after `npm run build`. Network access is needed for the peers.
set -e

ROOT="$(pwd)"
TARBALL="$ROOT/$(npm pack --silent | tail -n 1)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"; rm -f "$TARBALL"' EXIT
cd "$WORK"
npm init -y >/dev/null
npm install --ignore-scripts --no-audit --no-fund --loglevel=error \
  "$TARBALL" "@handijitcom/data@^2.1.0" "@handijitcom/date@^1.0.0" \
  "@handijitcom/decimal@^1.0.0" "@handijitcom/doc-template@^1.0.0" \
  "@handijitcom/document-theme@^1.2.0" "@handijitcom/domain-party@^1.1.0" \
  "@handijitcom/domain-product@^2.0.0" "@handijitcom/domain-stock@^1.0.1" \
  "@handijitcom/tr@^1.1.0"

cat > esm.mjs <<'JS'
import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { createPartyStore, migratePartySchema } from "@handijitcom/domain-party/sqlite";
import { migrateProductSchema } from "@handijitcom/domain-product/sqlite";
import { createStockService, migrateStockSchema } from "@handijitcom/domain-stock/sqlite";
import { isSafekeepingError, safekeepingTemplates } from "@handijitcom/domain-safekeeping";
import { createSafekeepingService, migrateSafekeepingSchema } from "@handijitcom/domain-safekeeping/sqlite";
import { safekeepingInvariants } from "@handijitcom/domain-safekeeping/testing";

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migratePartySchema(db);
migrateProductSchema(db);
migrateStockSchema(db);
migrateSafekeepingSchema(db);
const data = createDataContext(db);
const party = createPartyStore(data);
const stock = createStockService(data);
const sk = createSafekeepingService(data);
const shop = stock.warehouses.save({ id: null, code: "LO", name: "Lastik oteli" });
const bin = stock.locations.save({ id: null, warehouseId: shop, code: "R1-01", kind: "reserve" });
const account = party.accounts.ensure(party.contacts.save({ kind: "customer", name: "Ali Veli" }).id).id;
const item = sk.receive({ warehouseId: shop, accountId: account, type: "tire_set", tire: { size: "205/55 r16" } });
sk.placeByScan({ warehouseId: shop, binScan: "r1-01", labelScan: item.labelCode });
let reason;
try {
  sk.release({ itemId: item.id, labelScan: "YANLIS" });
} catch (error) {
  if (isSafekeepingError(error)) reason = error.details.reason;
}
const released = sk.release({ itemId: item.id, labelScan: item.labelCode });
if (
  sk.binContents(bin) !== null ||
  released.status !== "released" ||
  released.tire.size !== "205/55 R16" ||
  reason !== "labelMismatch" ||
  safekeepingInvariants(db).length !== 0 ||
  safekeepingTemplates().intake.paper !== "A5"
)
  throw new Error("ESM: the entries do not work together");
console.log("@handijitcom/domain-safekeeping and its /sqlite, /testing entries: ESM OK");
JS

cat > cjs.cjs <<'JS'
const { DatabaseSync } = require("node:sqlite");

const { migrateDataTables } = require("@handijitcom/data/sqlite");
const { migratePartySchema } = require("@handijitcom/domain-party/sqlite");
const { migrateProductSchema } = require("@handijitcom/domain-product/sqlite");
const { migrateStockSchema } = require("@handijitcom/domain-stock/sqlite");
const { SafekeepingError, labelKey } = require("@handijitcom/domain-safekeeping");
const { migrateSafekeepingSchema, SAFEKEEPING_SCHEMA_VERSION } = require("@handijitcom/domain-safekeeping/sqlite");
const { safekeepingInvariants } = require("@handijitcom/domain-safekeeping/testing");

if (new SafekeepingError("x", "BLOCKED").name !== "SafekeepingError" || labelKey(" e-01 ") !== "E-01")
  throw new Error("CJS: the pure entry is broken");
const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migratePartySchema(db);
migrateProductSchema(db);
migrateStockSchema(db);
if (migrateSafekeepingSchema(db).to !== SAFEKEEPING_SCHEMA_VERSION || safekeepingInvariants(db).length !== 0)
  throw new Error("CJS: the sqlite or testing entry is broken");
console.log("@handijitcom/domain-safekeeping and its /sqlite, /testing entries: CJS OK");
JS

node esm.mjs
node cjs.cjs
