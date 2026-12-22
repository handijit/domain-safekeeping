import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import type { DataContext } from "@handijitcom/data/sqlite";
import type { AccountId, ContactId } from "@handijitcom/domain-party";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import type { PartyStore } from "@handijitcom/domain-party/sqlite";
import {
  createProductService,
  migrateProductSchema,
} from "@handijitcom/domain-product/sqlite";
import type { LocationId, WarehouseId } from "@handijitcom/domain-stock";
import {
  createStockService,
  migrateStockSchema,
} from "@handijitcom/domain-stock/sqlite";
import type { StockService } from "@handijitcom/domain-stock/sqlite";

import type { SafekeepingEvent } from "../../lib";
import {
  createSafekeepingService,
  migrateSafekeepingSchema,
} from "../../lib/sqlite";
import type {
  SafekeepingService,
  SafekeepingServiceOptions,
  SubjectMover,
} from "../../lib/sqlite";

/** 13 November 2026, 12:00 in Istanbul. */
const NOW = Date.UTC(2026, 10, 13, 9, 0, 0);
const DAY = 86_400_000;

/** A fresh database with data's, the parties', the cards', the stock's and the module's tables. */
const openDb = (path = ":memory:"): DatabaseSync => {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migratePartySchema(db);
  migrateProductSchema(db);
  migrateStockSchema(db);
  migrateSafekeepingSchema(db);
  return db;
};

type BinOptions = {
  parentId?: LocationId | null;
  zone?: string;
  pickOrder?: number;
  status?: "active" | "passive";
};

type TestWorld = {
  db: DatabaseSync;
  data: DataContext;
  party: PartyStore;
  stock: StockService & SubjectMover;
  sk: SafekeepingService & SubjectMover;
  events: SafekeepingEvent[];
  /** Moves the clock. */
  advance: (milliseconds: number) => void;
  /** The clock's next instant (it moves one millisecond per read). */
  now: () => string;
  warehouse: (code: string, name?: string) => WarehouseId;
  bin: (
    warehouseId: WarehouseId,
    code: string,
    options?: BinOptions
  ) => LocationId;
  /** A customer contact with its TRY account; answers the account. */
  account: (name: string, phone?: string) => AccountId;
  /** The contact an account belongs to. */
  contactOf: (accountId: AccountId) => ContactId;
  close: () => void;
};

/**
 * The module beside the parties and the stock over a fresh database: the clock at `NOW` and one
 * millisecond later at each read, a user `u1`, the stock's removal events and the parties'
 * removal check answered by the module.
 */
const openWorld = (
  options: SafekeepingServiceOptions = {},
  {
    path,
    db: given,
    start = NOW,
  }: { path?: string; db?: DatabaseSync; start?: number } = {}
): TestWorld => {
  const db = given ?? openDb(path);
  let time = start;
  const data = createDataContext(db, {
    now: () => (time += 1),
    actor: () => "u1",
  });
  const events: SafekeepingEvent[] = [];
  let sk: (SafekeepingService & SubjectMover) | null = null;
  const product = createProductService(data);
  const stock = createStockService(data, {
    onEvent: (event) => sk?.onStockEvent(event),
  });
  void product;
  const party = createPartyStore(data, {
    isContactInUse: (contactId) => sk?.contactInUse(contactId) ?? null,
  });
  sk = createSafekeepingService(data, {
    timeZone: "Europe/Istanbul",
    ...options,
    onEvent: (event) => {
      events.push(event);
      options.onEvent?.(event);
    },
  });
  const service = sk;
  return {
    db,
    data,
    party,
    stock,
    sk: service,
    events,
    advance: (milliseconds) => {
      time += milliseconds;
    },
    now: () => data.now(),
    warehouse: (code, name = code) =>
      stock.warehouses.save({ id: null, code, name }),
    bin: (warehouseId, code, binOptions = {}) =>
      stock.locations.save({
        id: null,
        warehouseId,
        code,
        kind: "reserve",
        ...binOptions,
      }),
    account: (name, phone = "") => {
      const contact = party.contacts.save({ kind: "customer", name, phone });
      return party.accounts.ensure(contact.id).id;
    },
    contactOf: (accountId) => {
      const row = db
        .prepare("SELECT contact_id FROM party_account WHERE id = ?")
        .get(accountId) as { contact_id: string };
      return row.contact_id as ContactId;
    },
    close: () => db.close(),
  };
};

/** A tyre set's columns for tests. */
const tire = (size = "205/55 R16") => ({
  size,
  brand: "Michelin",
  season: "winter" as const,
  weekCode: "2324",
  treadDepth: 65_000 as never,
  withRim: true,
  loadIndex: "91V",
});

export { DAY, NOW, openDb, openWorld, tire };
export type { TestWorld };
