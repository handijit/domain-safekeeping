import { afterEach, describe, expect, test } from "vitest";

import { safekeepingInvariants } from "../../lib/testing";
import { DAY, openWorld } from "../support/db";
import type { TestWorld } from "../support/db";
import { refusal, why } from "../support/refusal";

let world: TestWorld;
afterEach(() => {
  expect(safekeepingInvariants(world.db)).toEqual([]);
  world.close();
});

const setup = () => {
  world = openWorld();
  const shop = world.warehouse("ATL");
  const bin = world.bin(shop, "A-1");
  const spare = world.bin(shop, "A-2");
  const owner = world.account("Ayşe Işık");
  const receive = () =>
    world.sk.receive({ warehouseId: shop, accountId: owner, type: "general" });
  return { sk: world.sk, shop, bin, spare, receive };
};

describe("placement by scanning", () => {
  test("refuses an empty or unknown bin, an empty or unknown label, another warehouse's item and a closed one", () => {
    const { sk, shop, receive } = setup();
    const item = receive();
    const scan = (binScan: unknown, labelScan: unknown) =>
      why(() =>
        sk.placeByScan({
          warehouseId: shop,
          binScan: binScan as string,
          labelScan: labelScan as string,
        })
      );
    expect(scan(" ", item.labelCode)).toEqual(["INVALID", "binScan"]);
    expect(scan(1, item.labelCode)).toEqual(["INVALID", "binScan"]);
    expect(scan("Z-9", item.labelCode)).toEqual(["NOT_FOUND", "binScan"]);
    expect(scan("A-1", "")).toEqual(["INVALID", "labelScan"]);
    expect(scan("A-1", 1)).toEqual(["INVALID", "labelScan"]);
    expect(scan("A-1", "E999")).toEqual(["NOT_FOUND", "labelScan"]);
    const elsewhere = world.warehouse("DPO");
    world.bin(elsewhere, "A-1");
    expect(
      why(() =>
        sk.placeByScan({
          warehouseId: elsewhere,
          binScan: "A-1",
          labelScan: item.labelCode,
        })
      )
    ).toEqual(["CONFLICT", "labelScan"]);
    sk.cancel({ itemId: item.id, reason: "Yanlış kayıt" });
    expect(scan("A-1", item.labelCode)).toEqual(["WRONG_STATUS", "itemId"]);
  });
});

describe("take-out, ready and cancellation", () => {
  test("a stored item leaves its bin with a reason and stays open; ready starts its waiting", () => {
    const { sk, bin, receive } = setup();
    const item = receive();
    expect(
      why(() => sk.takeOut({ itemId: item.id, reason: "Montaj" }))
    ).toEqual(["WRONG_STATUS", "itemId"]);
    sk.place({ itemId: item.id, binId: bin, note: "Üst raf" });
    expect(why(() => sk.takeOut({ itemId: item.id, reason: " " }))).toEqual([
      "INVALID",
      "reason",
    ]);
    expect(
      why(() => sk.takeOut({ itemId: item.id, reason: "x".repeat(501) }))
    ).toEqual(["INVALID", "reason"]);
    expect(
      why(() =>
        sk.takeOut({
          itemId: item.id,
          reason: "Montaj",
          note: "x".repeat(1001),
        })
      )
    ).toEqual(["INVALID", "note"]);
    const out = sk.takeOut({
      itemId: item.id,
      reason: "Dış servise gönderildi",
      note: "Sevk 12",
    });
    expect(out).toMatchObject({ status: "out", bin: null });
    expect(sk.binContents(bin)).toBeNull();
    world.advance(2 * DAY);
    const ready = sk.markReady({ itemId: item.id });
    expect(ready.readyOn).toBe("2026-11-15");
    expect(ready.waitingSince).toBe("2026-11-15");
    expect(ready.status).toBe("out");
    expect(
      sk.history(item.id).map((line) => [line.kind, line.reason, line.note])
    ).toEqual([
      ["intake", "", ""],
      ["place", "", "Üst raf"],
      ["take_out", "Dış servise gönderildi", "Sevk 12"],
      ["ready", "", ""],
    ]);
    expect(sk.history(item.id)[1]?.bin).toEqual({
      id: bin,
      code: "A-1",
      zone: "",
    });
  });

  test("the company's day of a ready mark follows its time zone", () => {
    const { sk, receive } = setup();
    const item = receive();
    // 22:30 UTC on 13 November is 01:30 on 14 November in Istanbul.
    world.advance(
      Date.UTC(2026, 10, 13, 22, 30) - Date.UTC(2026, 10, 13, 9, 0)
    );
    expect(
      sk.markReady({ itemId: item.id, at: "2026-11-13T22:30:00.000Z" }).readyOn
    ).toBe("2026-11-14");
  });

  test("a line may not be dated before the item's last one, nor ahead of now", () => {
    const { sk, bin, receive } = setup();
    const item = receive();
    expect(
      why(() =>
        sk.place({
          itemId: item.id,
          binId: bin,
          at: "2026-11-01T00:00:00.000Z",
        })
      )
    ).toEqual(["INVALID", "at"]);
    const message = refusal(() =>
      sk.markReady({ itemId: item.id, at: "2026-11-01T00:00:00.000Z" })
    ).message;
    expect(message).toContain(item.receivedAt);
    expect(
      why(() =>
        sk.cancel({
          itemId: item.id,
          reason: "x",
          at: "2099-01-01T00:00:00.000Z",
        })
      )
    ).toEqual(["INVALID", "at"]);
    // The same moment as the last line is fine.
    expect(sk.markReady({ itemId: item.id, at: item.receivedAt }).readyOn).toBe(
      "2026-11-13"
    );
  });

  test("a cancelled intake frees its bin, closes the item and accepts no other line", () => {
    const { sk, bin, receive } = setup();
    const item = receive();
    sk.place({ itemId: item.id, binId: bin });
    expect(
      why(() => sk.cancel({ itemId: item.id, reason: "x".repeat(501) }))
    ).toEqual(["INVALID", "reason"]);
    // The reason is not asked for: a program may leave it out.
    const plain = receive();
    expect(sk.cancel({ itemId: plain.id }).status).toBe("cancelled");
    const cancelled = sk.cancel({ itemId: item.id, reason: "Yanlış müşteri" });
    expect(cancelled).toMatchObject({
      status: "cancelled",
      bin: null,
      waitingSince: null,
    });
    expect(cancelled.closedAt).not.toBeNull();
    const closed = refusal(() => sk.markReady({ itemId: item.id }));
    expect([closed.code, closed.message]).toEqual([
      "WRONG_STATUS",
      "Bu emanet iptal edildi.",
    ]);
    expect(
      why(() =>
        sk.markReady({
          itemId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" as never,
        })
      )
    ).toEqual(["NOT_FOUND", "itemId"]);
  });
});

describe("hand-back", () => {
  test("checks a scanned label before the hand-back: its own, another item's, nobody's, nothing", () => {
    const { sk, receive } = setup();
    const item = receive();
    const other = receive();
    expect(sk.checkLabel(item.id, "e000001")).toEqual({
      ok: true,
      itemId: item.id,
    });
    expect(sk.checkLabel(item.id, other.labelCode)).toEqual({
      ok: false,
      reason: "other_item",
      otherItemId: other.id,
      otherLabel: other.labelCode,
    });
    expect(sk.checkLabel(item.id, "X1")).toEqual({
      ok: false,
      reason: "unknown",
      otherItemId: null,
      otherLabel: null,
    });
    expect(sk.checkLabel(item.id, " ")).toMatchObject({
      ok: false,
      reason: "empty",
    });
    expect(sk.checkLabel(item.id, 3 as never)).toMatchObject({
      ok: false,
      reason: "empty",
    });
  });

  test("refuses an unknown or empty label with its reason, and takes an override with its reason", () => {
    const { sk, bin, receive } = setup();
    const item = receive();
    sk.place({ itemId: item.id, binId: bin });
    const unknown = refusal(() =>
      sk.release({ itemId: item.id, labelScan: "X1" })
    );
    expect([unknown.code, unknown.details.problem, unknown.message]).toEqual([
      "BLOCKED",
      "unknown",
      "Yanlış etiket: okutulan X1, bu emanetin etiketi E000001. Teslim tamamlanmadı.",
    ]);
    const empty = refusal(() => sk.release({ itemId: item.id, labelScan: "" }));
    expect([empty.code, empty.details.problem, empty.message]).toEqual([
      "BLOCKED",
      "empty",
      "Teslim için emanetin etiketini okutun.",
    ]);
    expect(why(() => sk.release({ itemId: item.id }))).toEqual([
      "INVALID",
      "labelScan",
    ]);
    expect(
      why(() =>
        sk.release({
          itemId: item.id,
          labelScan: "E000001",
          override: { reason: "x" },
        })
      )
    ).toEqual(["INVALID", "labelScan"]);
    expect(
      why(() => sk.release({ itemId: item.id, override: { reason: "" } }))
    ).toEqual(["INVALID", "reason"]);
    expect(
      why(() =>
        sk.release({
          itemId: item.id,
          labelScan: "E000001",
          handedTo: "x".repeat(121),
        })
      )
    ).toEqual(["INVALID", "handedTo"]);
    const handed = sk.release({
      itemId: item.id,
      override: { reason: "Etiket yırtılmış; kimlik görüldü" },
      handedTo: "Ayşe Işık",
      note: "Fiş ile",
    });
    expect(handed.status).toBe("released");
    expect(sk.history(item.id).at(-1)).toMatchObject({
      kind: "release",
      verification: "override",
      reason: "Etiket yırtılmış; kimlik görüldü",
      handedTo: "Ayşe Işık",
      scannedLabel: "",
      note: "Fiş ile",
    });
    const again = refusal(() =>
      sk.release({ itemId: item.id, labelScan: "E000001" })
    );
    expect([again.code, again.message]).toEqual([
      "WRONG_STATUS",
      "Bu emanet teslim edildi.",
    ]);
  });

  test("an item never placed is handed back from the counter", () => {
    const { sk, receive } = setup();
    const item = receive();
    expect(
      sk.release({ itemId: item.id, labelScan: item.labelCode }).status
    ).toBe("released");
  });
});
