import { describe, expect, test } from "vitest";

import { safekeepingInvariants } from "../../lib/testing";
import { openWorld } from "../support/db";

describe("safekeepingInvariants", () => {
  test("a sound file has no broken promise; each kind of break is named", () => {
    const world = openWorld();
    const { sk, db } = world;
    const shop = world.warehouse("ATL");
    const other = world.warehouse("DPO");
    const a1 = world.bin(shop, "A-1");
    const a2 = world.bin(shop, "A-2");
    const foreign = world.bin(other, "X-1");
    const owner = world.account("Ayşe Işık");
    const receive = () =>
      sk.receive({ warehouseId: shop, accountId: owner, type: "general" });
    const first = receive();
    const second = receive();
    const third = receive();
    const fourth = receive();
    sk.place({ itemId: first.id, binId: a1 });
    sk.place({ itemId: second.id, binId: a2 });
    expect(safekeepingInvariants(db)).toEqual([]);

    // A position that its lines do not replay to, and two items in one bin.
    db.prepare(
      "UPDATE safekeeping_position SET bin_location_id = ? WHERE item_id = ?"
    ).run(a1, second.id);
    // A position without its item's lines' intake, and one missing.
    db.prepare("DELETE FROM safekeeping_position WHERE item_id = ?").run(
      third.id
    );
    db.prepare(
      "UPDATE safekeeping_custody SET kind = 'ready' WHERE item_id = ? AND kind = 'intake'"
    ).run(fourth.id);
    // A stored item in a bin of another warehouse.
    db.prepare(
      "UPDATE safekeeping_position SET status = 'stored', bin_location_id = ? WHERE item_id = ?"
    ).run(foreign, fourth.id);
    const broken = safekeepingInvariants(db);
    expect(broken).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          new RegExp(`^${second.id}: the position .* is not what`)
        ),
        `${third.id}: no position`,
        `${fourth.id}: the first custody line is not the intake`,
        `bin ${a1}: holds 2 items`,
        `${fourth.id}: stored in a bin of another warehouse`,
      ])
    );
    world.close();
  });

  test("a removed location, a location with children, and a position whose item is gone", () => {
    const world = openWorld();
    const { sk, db } = world;
    const shop = world.warehouse("ATL");
    const a1 = world.bin(shop, "A-1");
    const owner = world.account("Ayşe Işık");
    const item = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
      binId: a1,
    });
    const gone = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
    });
    db.prepare("UPDATE safekeeping_item SET deleted_at = ? WHERE id = ?").run(
      world.now(),
      gone.id
    );
    world.bin(shop, "A-1-a", { parentId: a1 });
    expect(safekeepingInvariants(db)).toEqual([
      `${gone.id}: a position without a live item`,
      `${item.id}: stored in a location with children`,
    ]);
    db.prepare("UPDATE stock_location SET deleted_at = ? WHERE id = ?").run(
      world.now(),
      a1
    );
    expect(safekeepingInvariants(db)).toContain(
      `${item.id}: stored in a removed location`
    );
    // An item with neither lines nor a position is only missing its intake.
    db.prepare("DELETE FROM safekeeping_position").run();
    db.prepare("DELETE FROM safekeeping_custody").run();
    expect(safekeepingInvariants(db)).toEqual([
      `${item.id}: the first custody line is not the intake`,
    ]);
    world.close();
  });
});
