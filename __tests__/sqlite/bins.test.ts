import { isServiceError } from "@handijitcom/data";
import { afterEach, describe, expect, test } from "vitest";

import { isSafekeepingError } from "../../lib";
import { safekeepingInvariants } from "../../lib/testing";
import { openWorld } from "../support/db";
import type { TestWorld } from "../support/db";
import { refusal, why } from "../support/refusal";

let world: TestWorld;
afterEach(() => {
  expect(safekeepingInvariants(world.db)).toEqual([]);
  world.close();
});

/** A warehouse with a block, two shelves of bins and a loose bin. */
const yard = () => {
  world = openWorld();
  const shop = world.warehouse("LO");
  const block = world.bin(shop, "B");
  const s1 = world.bin(shop, "S1", { parentId: block, zone: "binek" });
  const s2 = world.bin(shop, "S2", {
    parentId: block,
    zone: "suv",
    pickOrder: 5,
  });
  const bins = {
    a: world.bin(shop, "S1-1", { parentId: s1, zone: "binek", pickOrder: 1 }),
    b: world.bin(shop, "S1-2", { parentId: s1, zone: "binek", pickOrder: 2 }),
    c: world.bin(shop, "S2-1", { parentId: s2, zone: "suv", pickOrder: 3 }),
    d: world.bin(shop, "S2-2", {
      parentId: s2,
      zone: "suv",
      pickOrder: 3,
      status: "passive",
    }),
    loose: world.bin(shop, "Ş-01", { zone: "binek", pickOrder: 9 }),
  };
  const owner = world.account("Ayşe Işık");
  const receive = () =>
    world.sk.receive({ warehouseId: shop, accountId: owner, type: "general" });
  return { sk: world.sk, shop, block, s1, s2, bins, receive };
};

describe("bins from the stock location tree", () => {
  test("a scan finds a location of the warehouse by its folded code", () => {
    const { sk, shop, s1, bins } = yard();
    expect(sk.resolveBin(shop, "s-01")).toMatchObject({
      id: bins.loose,
      code: "Ş-01",
      isLeaf: true,
      parentId: null,
    });
    expect(sk.resolveBin(shop, "S1")).toMatchObject({ id: s1, isLeaf: false });
    expect(sk.resolveBin(shop, "S9")).toBeNull();
    expect(sk.resolveBin(shop, "")).toBeNull();
    expect(sk.resolveBin(shop, 4 as never)).toBeNull();
    expect(sk.resolveBin(world.warehouse("BAŞKA"), "S1")).toBeNull();
  });

  test("suggests free active leaves in pick order, under a location, in zones, the item's last bin first", () => {
    const { sk, shop, s2, bins, receive } = yard();
    const ids = (
      query: Omit<Parameters<typeof sk.suggestBins>[0], "warehouseId">
    ) => sk.suggestBins({ warehouseId: shop, ...query }).map((bin) => bin.id);
    expect(ids({ limit: 10 })).toEqual([bins.a, bins.b, bins.c, bins.loose]);
    expect(ids({ within: s2, limit: 10 })).toEqual([bins.c]);
    expect(ids({ zones: ["suv"], limit: 10 })).toEqual([bins.c]);
    expect(ids({ zones: [" binek "], limit: 10 })).toEqual([
      bins.a,
      bins.b,
      bins.loose,
    ]);
    const item = receive();
    sk.place({ itemId: item.id, binId: bins.b });
    expect(ids({ limit: 10 })).toEqual([bins.a, bins.c, bins.loose]);
    sk.takeOut({ itemId: item.id, reason: "Dış servis" });
    // Back from the outside repairer: its bin comes first while it is free and fits.
    expect(ids({ itemId: item.id, limit: 2 })).toEqual([bins.b, bins.a]);
    expect(ids({ itemId: item.id })).toEqual([bins.b]);
    expect(ids({ itemId: item.id, zones: ["suv"] })).toEqual([bins.c]);
    // An item never placed has no last bin.
    expect(ids({ itemId: receive().id })).toEqual([bins.a]);
  });

  test("refuses a wrong page size, a location outside the warehouse and a long zone", () => {
    const { sk, shop } = yard();
    for (const limit of [0, 51])
      expect(why(() => sk.suggestBins({ warehouseId: shop, limit }))).toEqual([
        "INVALID",
        "limit",
      ]);
    const elsewhere = world.bin(world.warehouse("DPO"), "X");
    expect(
      why(() => sk.suggestBins({ warehouseId: shop, within: elsewhere }))
    ).toEqual(["NOT_FOUND", "within"]);
    expect(
      why(() =>
        sk.suggestBins({
          warehouseId: shop,
          within: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" as never,
        })
      )
    ).toEqual(["NOT_FOUND", "within"]);
    expect(
      why(() => sk.suggestBins({ warehouseId: shop, zones: ["x".repeat(41)] }))
    ).toEqual(["INVALID", "zones.0"]);
  });

  test("counts bins and occupied bins for the warehouse, a part of its tree and each shelf", () => {
    const { sk, shop, block, s1, s2, bins, receive } = yard();
    expect(sk.occupancy(shop)).toEqual({ bins: 4, occupied: 0, free: 4 });
    const one = receive();
    sk.place({ itemId: one.id, binId: bins.a });
    const two = receive();
    sk.place({ itemId: two.id, binId: bins.c });
    // A bin set passive with an item in it still counts: the item is there.
    world.stock.locations.save({
      id: bins.c,
      version: 1,
      warehouseId: shop,
      code: "S2-1",
      zone: "suv",
      pickOrder: 3,
      parentId: s2,
      status: "passive",
      kind: "reserve",
    });
    expect(sk.occupancy(shop)).toEqual({ bins: 4, occupied: 2, free: 2 });
    expect(sk.occupancy(shop, s1)).toEqual({ bins: 2, occupied: 1, free: 1 });
    expect(sk.occupancy(shop, block)).toEqual({
      bins: 3,
      occupied: 2,
      free: 1,
    });
    expect(sk.occupancy(shop, bins.loose)).toEqual({
      bins: 1,
      occupied: 0,
      free: 1,
    });
    expect(sk.shelves(shop)).toEqual([
      {
        locationId: block,
        code: "B",
        zone: "",
        parentId: null,
        capacity: 3,
        occupied: 2,
        free: 1,
      },
      {
        locationId: s1,
        code: "S1",
        zone: "binek",
        parentId: block,
        capacity: 2,
        occupied: 1,
        free: 1,
      },
      {
        locationId: s2,
        code: "S2",
        zone: "suv",
        parentId: block,
        capacity: 1,
        occupied: 1,
        free: 0,
      },
    ]);
    expect(sk.binContents(bins.a)?.id).toBe(one.id);
    expect(sk.binContents(bins.b)).toBeNull();
  });

  test("refuses a bin an item cannot go into", () => {
    const { sk, s1, bins, receive } = yard();
    const item = receive();
    const other = receive();
    sk.place({ itemId: other.id, binId: bins.a });
    expect(why(() => sk.place({ itemId: item.id, binId: s1 }))).toEqual([
      "INVALID",
      "binId",
    ]);
    expect(why(() => sk.place({ itemId: item.id, binId: bins.d }))).toEqual([
      "WRONG_STATUS",
      "binId",
    ]);
    const occupied = refusal(() =>
      sk.place({ itemId: item.id, binId: bins.a })
    );
    expect([occupied.code, occupied.details]).toEqual([
      "CONFLICT",
      {
        reason: "binOccupied",
        occupantId: other.id,
        occupantLabel: other.labelCode,
      },
    ]);
    expect(
      refusal(() => sk.place({ itemId: other.id, binId: bins.a })).details
    ).toEqual({
      reason: "sameBin",
    });
    const foreign = world.bin(world.warehouse("DPO"), "X");
    expect(why(() => sk.place({ itemId: item.id, binId: foreign }))).toEqual([
      "CONFLICT",
      "binId",
    ]);
    expect(
      why(() =>
        sk.place({
          itemId: item.id,
          binId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" as never,
        })
      )
    ).toEqual(["NOT_FOUND", "binId"]);
    // A move to another free bin frees the first.
    const moved = sk.place({ itemId: other.id, binId: bins.b });
    expect(moved.bin?.id).toBe(bins.b);
    expect(sk.binContents(bins.a)).toBeNull();
  });

  test("the stock ledger may not remove a location holding an item or a warehouse with open items", () => {
    const { sk, shop, s1, bins, receive } = yard();
    const item = receive();
    sk.place({ itemId: item.id, binId: bins.a });
    for (const remove of [
      () => world.stock.locations.remove(bins.a),
      () => world.stock.locations.remove(s1),
      () => world.stock.warehouses.remove(shop),
    ]) {
      try {
        remove();
        throw new Error("expected a refusal");
      } catch (error) {
        expect(isSafekeepingError(error)).toBe(false);
        expect(isServiceError(error)).toBe(true);
      }
    }
    // The stock's refusal carries the module's sentence (a shelf with bins is the stock's own).
    const fields = (work: () => void) => {
      try {
        work();
      } catch (error) {
        return (error as { fields: { message: string }[] }).fields.map(
          (f) => f.message
        );
      }
      return [];
    };
    expect(fields(() => world.stock.locations.remove(bins.a))).toEqual([
      "Bu konumda teslim edilmemiş 1 emanet var; önce emanetleri başka göze taşıyın.",
    ]);
    expect(fields(() => world.stock.warehouses.remove(shop)).join()).toMatch(
      /emanet var/
    );
    // An empty location goes; other events pass through.
    world.stock.locations.remove(bins.b);
    // An empty warehouse goes too.
    world.stock.warehouses.remove(world.warehouse("BOS"));
    sk.onStockEvent({
      type: "stock.lot.status_changed",
      lotIds: [],
      status: "released",
    });
    sk.release({ itemId: item.id, labelScan: item.labelCode });
    world.stock.locations.remove(bins.a);
  });
});
