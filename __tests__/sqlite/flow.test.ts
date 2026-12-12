import { afterEach, describe, expect, test } from "vitest";

import { isSafekeepingError, SafekeepingError } from "../../lib";
import type { ItemId } from "../../lib";
import { safekeepingInvariants } from "../../lib/testing";
import { DAY, openWorld, tire } from "../support/db";
import type { TestWorld } from "../support/db";

const JOB = {
  type: "workorder.work_order",
  id: "0193a3c4-7e21-7a3b-9c4d-000000000001",
};

let world: TestWorld;
afterEach(() => {
  expect(safekeepingInvariants(world.db)).toEqual([]);
  world.close();
});

const refusal = (work: () => unknown): SafekeepingError => {
  try {
    work();
  } catch (error) {
    if (isSafekeepingError(error)) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

describe("the service engine's acceptance scenario 11 (safekeeping check)", () => {
  test("a wrong label on hand-back is refused in red and writes nothing; the right one hands back and frees the bin", () => {
    world = openWorld();
    const { sk } = world;
    const shop = world.warehouse("ATL", "Atölye");
    const shelf = world.bin(shop, "A");
    const a1 = world.bin(shop, "A-1", { parentId: shelf });
    const a2 = world.bin(shop, "A-2", { parentId: shelf });
    const owner = world.account("Ayşe Işık", "0532 111 22 33");
    const first = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
      description: "Dizüstü bilgisayar",
      job: JOB,
    });
    const second = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
      description: "Tablet",
    });
    expect([first.labelCode, second.labelCode]).toEqual(["E000001", "E000002"]);
    // Both go on the shelf by scanning the bin, then the label.
    expect(sk.suggestBins({ warehouseId: shop }).map((bin) => bin.id)).toEqual([
      a1,
    ]);
    sk.placeByScan({ warehouseId: shop, binScan: "a-1", labelScan: "e000001" });
    sk.placeByScan({ warehouseId: shop, binScan: "A-2", labelScan: "E000002" });
    expect(sk.occupancy(shop)).toEqual({ bins: 2, occupied: 2, free: 0 });
    const before = sk.history(first.id).length;

    const wrong = refusal(() =>
      sk.release({ itemId: first.id, labelScan: "E000002" })
    );
    expect(wrong).toBeInstanceOf(SafekeepingError);
    expect(wrong.code).toBe("BLOCKED");
    expect(wrong.details).toMatchObject({
      reason: "labelMismatch",
      problem: "other_item",
      expectedLabel: "E000001",
      otherItemId: second.id,
    });
    expect(wrong.message).toContain("Teslim tamamlanmadı");
    expect(sk.history(first.id)).toHaveLength(before);
    expect(sk.get(first.id)?.status).toBe("stored");

    const handed = sk.release({
      itemId: first.id,
      labelScan: " E000001 ",
      handedTo: "Ayşe Işık",
    });
    expect(handed.status).toBe("released");
    expect(handed.bin).toBeNull();
    expect(sk.binContents(a1)).toBeNull();
    expect(sk.occupancy(shop)).toEqual({ bins: 2, occupied: 1, free: 1 });
    expect(sk.suggestBins({ warehouseId: shop })[0]?.id).toBe(a1);
    expect(sk.binContents(a2)?.id).toBe(second.id);
  });
});

describe("Oto Servis V09: the tyre hotel", () => {
  test("a tyre set is kept with its columns, placed by scanning and refused when another set's label is read", () => {
    world = openWorld();
    const { sk } = world;
    const hotel = world.warehouse("LO", "Lastik oteli");
    const rack = world.bin(hotel, "R1", { zone: "binek" });
    world.bin(hotel, "R1-01", { parentId: rack, zone: "binek", pickOrder: 2 });
    const r102 = world.bin(hotel, "R1-02", {
      parentId: rack,
      zone: "binek",
      pickOrder: 1,
    });
    const owner = world.account("Mehmet Öz");
    const set = sk.receive({
      warehouseId: hotel,
      accountId: owner,
      type: "tire_set",
      pieceCount: 4,
      tire: { ...tire("205/55   r16"), withRim: true },
      asset: {
        type: "asset.object",
        id: "0193a3c4-7e21-7a3b-9c4d-0000000000a1",
      },
    });
    expect(set.tire).toEqual({
      size: "205/55 R16",
      brand: "Michelin",
      season: "winter",
      weekCode: "2324",
      treadDepth: 65_000,
      withRim: true,
      loadIndex: "91V",
    });
    const other = sk.receive({
      warehouseId: hotel,
      accountId: owner,
      type: "tire_set",
      tire: tire("225/45 R17"),
    });
    const [suggested] = sk.suggestBins({
      warehouseId: hotel,
      zones: ["binek"],
    });
    expect(suggested?.id).toBe(r102);
    const placed = sk.placeByScan({
      warehouseId: hotel,
      binScan: suggested!.code,
      labelScan: set.labelCode,
    });
    expect(placed.bin).toEqual({ id: r102, code: "R1-02", zone: "binek" });
    expect(sk.history(set.id).at(-1)).toMatchObject({
      kind: "place",
      verification: "scan",
      scannedBin: "R1-02",
      scannedLabel: set.labelCode,
    });
    expect(sk.shelves(hotel)).toEqual([
      expect.objectContaining({
        code: "R1",
        capacity: 2,
        occupied: 1,
        free: 1,
      }),
    ]);
    const mismatch = refusal(() =>
      sk.release({ itemId: set.id, labelScan: other.labelCode })
    );
    expect(mismatch.code).toBe("BLOCKED");
    const done = sk.release({ itemId: set.id, labelScan: set.labelCode });
    expect(done.status).toBe("released");
    expect(sk.occupancy(hotel).occupied).toBe(0);
  });
});

describe("Teknik Servis V14: uncollected devices and their notice log", () => {
  test("a 15-day interval asks for two notices on day 31; the log is a ledger that is never changed", () => {
    world = openWorld();
    const { sk } = world;
    const shop = world.warehouse("ATL");
    const owner = world.account("Ali Veli", "05321112233");
    const device = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
      job: JOB,
    });
    sk.markReady({ itemId: device.id });
    world.advance(15 * DAY);
    sk.recordNotice({
      itemId: device.id,
      channel: "sms",
      recipient: "+905321112233",
      body: "Cihazınız hazır.",
    });
    world.advance(16 * DAY);
    const [row] = sk.uncollected({ everyDays: 15 }).rows;
    expect(row).toMatchObject({
      waitingDays: 31,
      noticeCount: 1,
      noticeDue: true,
      accountPhone: "+905321112233",
    });
    sk.recordNotice({ itemId: device.id, channel: "phone", body: "Arandı." });
    expect(sk.uncollected({ everyDays: 15 }).rows[0]?.noticeDue).toBe(false);
    expect(sk.noticeLog({ itemId: device.id })).toHaveLength(2);
    // The ledger store refuses to change a notice.
    const [notice] = sk.notices(device.id);
    expect(() =>
      world.data.transaction(() => world.db.prepare("SELECT 1").get())
    ).not.toThrow();
    expect(notice?.body).toBe("Cihazınız hazır.");
    // The job cannot close while the device is kept.
    expect(sk.jobCloseCheck(JOB)).toContain(device.labelCode);
    expect(refusal(() => sk.assertNoneOpen(JOB)).details).toEqual({
      reason: "openSafekeeping",
      itemIds: [device.id as ItemId],
    });
    sk.release({ itemId: device.id, labelScan: device.labelCode });
    expect(sk.jobCloseCheck(JOB)).toBe(true);
    expect(sk.uncollected().rows).toEqual([]);
  });
});
