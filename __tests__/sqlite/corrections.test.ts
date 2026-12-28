import { afterEach, describe, expect, test } from "vitest";

import type { ItemId, ReceiveInput, RecordRef } from "../../lib";
import type { SafekeepingServiceOptions } from "../../lib/sqlite";
import { safekeepingInvariants } from "../../lib/testing";
import { DAY, openWorld, tire } from "../support/db";
import type { TestWorld } from "../support/db";
import { refusal, why } from "../support/refusal";

// A mistake at the counter is put right in a step: a hand-back taken back, a wrong intake
// deleted, two sets' bins changed, a season change written at once.

let world: TestWorld;
afterEach(() => {
  expect(safekeepingInvariants(world.db)).toEqual([]);
  world.close();
});

const CAR: RecordRef = {
  type: "asset.object",
  id: "01900000-0000-7000-8000-000000000001",
};

const setup = (options: SafekeepingServiceOptions = {}) => {
  world = openWorld(options);
  const shop = world.warehouse("ATL");
  const a = world.bin(shop, "A-1");
  const b = world.bin(shop, "A-2");
  const owner = world.account("Ayşe Işık");
  const input = (more: Partial<ReceiveInput> = {}): ReceiveInput => ({
    warehouseId: shop,
    accountId: owner,
    type: "tire_set",
    tire: tire(),
    ...more,
  });
  const receive = (more?: Partial<ReceiveInput>) =>
    world.sk.receive(input(more));
  const handOver = (itemId: ItemId) =>
    world.sk.release({ itemId, override: { reason: "Etiket kayıp" } });
  /** Closes the bin A-2 to new goods. */
  const setPassive = (id: typeof b) => {
    const row = world.stock.locations.get(id)!;
    world.stock.locations.save({
      id,
      version: row.version,
      warehouseId: shop,
      code: "A-2",
      kind: "reserve",
      status: "passive",
    });
  };
  return {
    sk: world.sk,
    shop,
    a,
    b,
    owner,
    input,
    receive,
    handOver,
    setPassive,
  };
};

describe("a hand-back taken back", () => {
  test("puts the item in the bin it left, open again, and keeps the hand-back in the history", () => {
    const { sk, a, receive, handOver } = setup();
    const item = receive({ binId: a });
    sk.markReady({ itemId: item.id });
    handOver(item.id);
    const back = sk.undoRelease({ itemId: item.id, note: "Yanlış müşteri" });
    expect(back).toMatchObject({
      status: "stored",
      bin: { id: a },
      closedAt: null,
      waitingSince: "2026-11-13",
    });
    expect(sk.history(item.id).map(({ kind }) => kind)).toEqual([
      "intake",
      "place",
      "ready",
      "release",
      "place",
    ]);
    expect(sk.history(item.id).at(-1)).toMatchObject({
      reason: "Teslim geri alındı",
      note: "Yanlış müşteri",
    });
    // It is an open item in every way: it can be handed over again.
    expect(handOver(item.id).status).toBe("released");
  });

  test("leaves it out of the bins when its bin is taken, passive, gone, or it was in none", () => {
    const { sk, shop, a, b, receive, handOver, setPassive } = setup();
    const taken = receive({ binId: a });
    handOver(taken.id);
    receive({ binId: a });
    const passive = receive({ binId: b });
    handOver(passive.id);
    setPassive(b);
    const shelf = world.bin(shop, "C");
    const split = receive({ binId: shelf });
    handOver(split.id);
    world.bin(shop, "C-1", { parentId: shelf });
    const loose = receive();
    handOver(loose.id);
    for (const { id } of [taken, passive, split, loose])
      expect(sk.undoRelease({ itemId: id })).toMatchObject({
        status: "out",
        bin: null,
        closedAt: null,
      });
  });

  test("goes into the bin chosen, which must be free", () => {
    const { sk, a, b, receive, handOver } = setup();
    const item = receive({ binId: a });
    handOver(item.id);
    const other = receive({ binId: a });
    expect(
      refusal(() => sk.undoRelease({ itemId: item.id, binId: a })).details
    ).toMatchObject({ reason: "binOccupied", occupantId: other.id });
    expect(
      why(() => sk.undoRelease({ itemId: item.id, binId: item.id as never }))
    ).toEqual(["NOT_FOUND", "binId"]);
    expect(sk.undoRelease({ itemId: item.id, binId: b }).bin?.id).toBe(b);
  });

  test("is refused for an item not handed over, and for an owner removed since", () => {
    const { sk, owner, receive, handOver } = setup();
    const item = receive();
    expect(
      refusal(() => sk.undoRelease({ itemId: item.id })).details
    ).toMatchObject({ reason: "notReleased" });
    handOver(item.id);
    const card = world.party.contacts.get(world.contactOf(owner))!;
    world.party.contacts.remove(card.id, card.version);
    expect(why(() => sk.undoRelease({ itemId: item.id }))).toEqual([
      "NOT_FOUND",
      "accountId",
    ]);
  });

  test("is no hand-back in the weekly report", () => {
    const { sk, shop, receive, handOver } = setup();
    const item = receive();
    const week = () =>
      sk.weeklyFlow({
        warehouseId: shop,
        from: "2026-11-09",
        to: "2026-11-15",
      })[0];
    handOver(item.id);
    expect(week()).toMatchObject({ intakes: 1, releases: 1 });
    sk.undoRelease({ itemId: item.id });
    expect(week()).toMatchObject({ intakes: 1, releases: 0 });
    handOver(item.id);
    expect(week()).toMatchObject({ intakes: 1, releases: 1 });
  });
});

describe("a wrong intake", () => {
  test("is deleted with its periods: the bin and the label are free, a closed one too", () => {
    const { sk, a, receive, handOver } = setup();
    const item = receive({ binId: a, labelCode: "K-7" });
    sk.savePeriod({
      id: null,
      itemId: item.id,
      startsOn: "2026-11-13",
      endsOn: "2027-04-15",
    });
    expect(why(() => sk.remove({ itemId: item.id, version: 0 }))).toEqual([
      "INVALID",
      "version",
    ]);
    expect(
      why(() =>
        sk.remove({ itemId: item.id, version: 1, reason: "x".repeat(501) })
      )
    ).toEqual(["INVALID", "reason"]);
    expect(
      sk.remove({ itemId: item.id, version: item.version, reason: "Mükerrer" })
    ).toMatchObject({ id: item.id, status: "stored" });
    expect(world.events.at(-1)).toEqual({
      type: "safekeeping.item.removed",
      itemId: item.id,
      job: null,
    });
    expect(sk.get(item.id)).toBeNull();
    expect(sk.binContents(a)).toBeNull();
    expect(sk.list({ status: "all", search: "michelin" }).rows).toEqual([]);
    expect(sk.periods(item.id)).toEqual([]);
    const again = receive({ binId: a, labelCode: "K-7" });
    handOver(again.id);
    sk.remove({ itemId: again.id, version: again.version });
    expect(sk.get(again.id)).toBeNull();
  });
});

describe("two items' bins", () => {
  test("change places, even while a bin is passive", () => {
    const { sk, a, b, receive, setPassive } = setup();
    const one = receive({ binId: a });
    const other = receive({ binId: b });
    setPassive(b);
    const [first, second] = sk.swapBins(one.id, other.id);
    expect([first.bin?.id, second.bin?.id]).toEqual([b, a]);
    expect(sk.binContents(a)?.id).toBe(other.id);
  });

  test("need two items stored in one warehouse", () => {
    const { sk, a, receive, handOver } = setup();
    const one = receive({ binId: a });
    const loose = receive();
    expect(why(() => sk.swapBins(one.id, one.id))).toEqual([
      "INVALID",
      "otherItemId",
    ]);
    expect(why(() => sk.swapBins(one.id, loose.id))).toEqual([
      "WRONG_STATUS",
      "otherItemId",
    ]);
    const store = world.warehouse("DPO");
    const far = receive({ warehouseId: store, binId: world.bin(store, "Z-1") });
    expect(why(() => sk.swapBins(one.id, far.id))).toEqual([
      "CONFLICT",
      "otherItemId",
    ]);
    handOver(one.id);
    expect(why(() => sk.swapBins(one.id, far.id))).toEqual([
      "WRONG_STATUS",
      "itemId",
    ]);
    expect(sk.binContents(a)).toBeNull();
  });
});

describe("a season change", () => {
  test("hands the kept set over and puts the one received in its bin", () => {
    const { sk, a, input, receive } = setup();
    const winter = receive({ binId: a, asset: CAR });
    world.advance(DAY);
    const at = "2026-11-14T08:00:00.000Z";
    const { released, received } = sk.exchange({
      itemId: winter.id,
      handedTo: "Ali Işık",
      incoming: input({ asset: CAR, tire: tire("205/60 R16") }),
      at,
    });
    expect(released).toMatchObject({ status: "released", closedAt: at });
    expect(sk.history(winter.id).at(-1)).toMatchObject({
      handedTo: "Ali Işık",
      verification: "none",
    });
    expect(received).toMatchObject({
      status: "stored",
      bin: { id: a },
      receivedAt: at,
    });
  });

  test("takes another bin when one is given, and none when the first lay in none", () => {
    const { sk, a, b, input, receive } = setup();
    const kept = receive({ binId: a });
    expect(
      sk.exchange({ itemId: kept.id, incoming: input({ binId: b }) }).received
        .bin?.id
    ).toBe(b);
    const loose = receive();
    expect(
      sk.exchange({ itemId: loose.id, incoming: input() }).received
    ).toMatchObject({ status: "received", bin: null });
  });

  test("writes neither when the intake is refused", () => {
    const { sk, a, input, receive } = setup();
    const kept = receive({ binId: a });
    expect(
      why(() =>
        sk.exchange({ itemId: kept.id, incoming: input({ tire: null }) })
      )
    ).toEqual(["INVALID", "tire.size"]);
    expect(sk.get(kept.id)).toMatchObject({ status: "stored", bin: { id: a } });
  });
});

describe("the goods of one car", () => {
  test("are listed while open; a second set is asked about when the program wants it", () => {
    const { sk, receive, handOver } = setup({ ask: { sameAsset: true } });
    const first = receive({ asset: CAR });
    expect(sk.openForAsset(CAR).map(({ id }) => id)).toEqual([first.id]);
    expect(why(() => sk.openForAsset({} as never))).toEqual([
      "INVALID",
      "asset",
    ]);
    const asked = refusal(() => receive({ asset: CAR }));
    expect([asked.code, asked.message]).toEqual([
      "BLOCKED",
      `Bunun rafta zaten bir emaneti var (${first.labelCode}). Yine de yeni kayıt açılsın mı?`,
    ]);
    expect(asked.details).toEqual({
      reason: "sameAsset",
      accept: "same_asset",
      labels: [first.labelCode],
    });
    // Another kind of goods, or goods of no car, are not the same set twice.
    receive({ asset: CAR, type: "general", tire: null });
    receive();
    const second = receive({ asset: CAR, accept: ["same_asset"] });
    handOver(first.id);
    handOver(second.id);
    expect(receive({ asset: CAR }).status).toBe("received");
  });

  test("are not asked about by default", () => {
    const { receive } = setup();
    receive({ asset: CAR });
    expect(receive({ asset: CAR }).status).toBe("received");
  });
});
