import { newId } from "@handijitcom/data";
import { describe, expect, test } from "vitest";

import { DAY, openWorld } from "../support/db";

// PLAN §8.3 on 100,000 records: a save within 30 ms, a search within 50 ms. The file holds
// 100,000 items over 2,000 bins (1,900 of them taken), every item with its intake line and
// position, written in one transaction with the module's own columns; then the service's reads
// and writes are timed (the best of five, so a garbage collection does not decide).

const ITEMS = 100_000;
const BINS = 2_000;

const best = (work: () => unknown): number => {
  let fastest = Infinity;
  for (let round = 0; round < 5; round += 1) {
    const start = performance.now();
    work();
    fastest = Math.min(fastest, performance.now() - start);
  }
  return fastest;
};

describe("speed on 100,000 items (PLAN §8.3)", () => {
  test("saves within 30 ms and finds within 50 ms", () => {
    const world = openWorld();
    const { sk, db } = world;
    const shop = world.warehouse("LO");
    const owner = world.account("Mehmet Öz");
    const bins: string[] = [];
    world.data.transaction(() => {
      for (let shelf = 0; shelf < BINS / 20; shelf += 1) {
        const parent = world.bin(shop, `R${String(shelf)}`);
        for (let slot = 0; slot < 20; slot += 1)
          bins.push(
            world.bin(shop, `R${String(shelf)}-${String(slot)}`, {
              parentId: parent,
              pickOrder: shelf,
            })
          );
      }
    });
    const at = "2026-01-01T00:00:00.000Z";
    const item = db.prepare(
      `INSERT INTO safekeeping_item (id, version, created_at, updated_at, type, warehouse_id, account_id,
         label_code, label_key, description, search) VALUES (?, 1, ?, ?, 'general', ?, ?, ?, ?, ?, ?)`
    );
    const line = db.prepare(
      `INSERT INTO safekeeping_custody (id, version, created_at, updated_at, item_id, kind, occurred_at)
       VALUES (?, 1, ?, ?, ?, 'intake', ?)`
    );
    const position = db.prepare(
      `INSERT INTO safekeeping_position (item_id, warehouse_id, status, bin_location_id, status_at,
         received_at, ready_on, waiting_since, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const searchRow = db.prepare(
      "INSERT INTO safekeeping_search_row (item_id) VALUES (?) RETURNING rowid"
    );
    const fts = db.prepare(
      "INSERT INTO safekeeping_item_fts (rowid, text) VALUES (?, ?)"
    );
    db.exec("BEGIN");
    for (let index = 0; index < ITEMS; index += 1) {
      const id = newId();
      const label = `P${String(index).padStart(6, "0")}`;
      const closed = index >= 1_900;
      item.run(
        id,
        at,
        at,
        shop,
        owner,
        label,
        label,
        `Takım ${String(index)}`,
        `${label.toLowerCase()} takim ${String(index)}`
      );
      line.run(newId(), at, at, id, at);
      const { rowid } = searchRow.get(id) as { rowid: number };
      fts.run(rowid, `${label.toLowerCase()} takim ${String(index)}`);
      position.run(
        id,
        shop,
        closed ? "released" : "stored",
        closed ? null : bins[index]!,
        at,
        at,
        closed ? null : "2026-01-02",
        closed ? null : "2026-01-02",
        closed ? at : null
      );
    }
    db.exec("COMMIT");
    world.advance(DAY);

    const timings = {
      receive: best(() =>
        sk.receive({ warehouseId: shop, accountId: owner, type: "general" })
      ),
      byLabel: best(() => sk.byLabel("P054321")),
      search: best(() => sk.list({ status: "all", search: "takim 54321" })),
      list: best(() => sk.list({ status: "all" })),
      suggest: best(() => sk.suggestBins({ warehouseId: shop })),
      occupancy: best(() => sk.occupancy(shop)),
      uncollected: best(() => sk.uncollected({ minDays: 30 })),
    };
    expect(sk.byLabel("P054321")?.description).toBe("Takım 54321");
    expect(sk.list({ status: "all", search: "takim 54321" }).rows).toHaveLength(
      1
    );
    expect(sk.suggestBins({ warehouseId: shop })[0]?.code).toBe("R95-0");
    expect(sk.occupancy(shop)).toEqual({
      bins: BINS,
      occupied: 1_900,
      free: 100,
    });
    expect(timings.receive).toBeLessThan(30);
    for (const read of [
      "byLabel",
      "search",
      "list",
      "suggest",
      "occupancy",
      "uncollected",
    ] as const)
      expect(timings[read], read).toBeLessThan(50);
    world.close();
  }, 60_000);
});
