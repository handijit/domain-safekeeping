import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import { migrateProductSchema } from "@handijitcom/domain-product/sqlite";
import {
  createStockService,
  migrateStockSchema,
} from "@handijitcom/domain-stock/sqlite";
import { expect, test } from "vitest";

import { isSafekeepingError } from "../lib/index";
import {
  createSafekeepingService,
  migrateSafekeepingSchema,
} from "../lib/sqlite";
import type { SafekeepingService } from "../lib/sqlite";

// The README's quick start, as written there.
test("quick start", () => {
  const db = new DatabaseSync(":memory:");
  migrateDataTables(db);
  migratePartySchema(db);
  migrateProductSchema(db);
  migrateStockSchema(db);
  migrateSafekeepingSchema(db);
  const data = createDataContext(db);
  let sk: SafekeepingService | null = null;
  const party = createPartyStore(data, {
    isContactInUse: (contactId) => sk!.contactInUse(contactId),
  });
  const stock = createStockService(data, {
    onEvent: (event) => sk!.onStockEvent(event),
  });
  sk = createSafekeepingService(data);

  const hotel = stock.warehouses.save({
    id: null,
    code: "LO",
    name: "Lastik oteli",
  });
  const bin = stock.locations.save({
    id: null,
    warehouseId: hotel,
    code: "A-01",
    kind: "reserve",
  });
  const contact = party.contacts.save({ kind: "customer", name: "Ali Veli" });
  const account = party.accounts.ensure(contact.id).id;

  const set = sk.receive({
    warehouseId: hotel,
    accountId: account,
    type: "tire_set",
    tire: {
      size: "205/55 r16",
      brand: "Michelin",
      season: "winter",
      withRim: true,
    },
  });
  sk.placeByScan({
    warehouseId: hotel,
    binScan: "a-01",
    labelScan: set.labelCode,
  });
  let reason: unknown;
  try {
    sk.release({ itemId: set.id, labelScan: "E999999" });
  } catch (error) {
    if (isSafekeepingError(error)) reason = error.details.reason;
  }
  expect(reason).toBe("labelMismatch");
  sk.release({
    itemId: set.id,
    labelScan: set.labelCode,
    handedTo: "Ali Veli",
  });
  expect(sk.binContents(bin)).toBeNull();
  expect(sk.get(set.id)?.tire?.size).toBe("205/55 R16");
});
