import { addDays } from "@handijitcom/date";
import { afterEach, describe, expect, test } from "vitest";

import type { ItemId, ZoneRule } from "../../lib";
import { safekeepingInvariants } from "../../lib/testing";
import { DAY, NOW, openWorld, tire } from "../support/db";
import type { TestWorld } from "../support/db";
import { refusal, why } from "../support/refusal";

// The service engine's wave 1 requests: the planned day out, the block and uncollected filters,
// the suggestion by size and rim, the occupancy grid and the weekly report, the pick list, the
// hand-back by a job's scan, and the notice schedule with one notice per step.

const JOB = {
  type: "workorder.work_order",
  id: "0193a3c4-7e21-7a3b-9c4d-000000000001",
};
const OTHER_JOB = { ...JOB, id: "0193a3c4-7e21-7a3b-9c4d-000000000002" };

let world: TestWorld;
afterEach(() => {
  expect(safekeepingInvariants(world.db)).toEqual([]);
  world.close();
});

const setup = () => {
  world = openWorld();
  const shop = world.warehouse("ATL");
  const owner = world.account("Ali Veli", "0532 111 22 33");
  const receive = (extra: Record<string, unknown> = {}) =>
    world.sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
      ...extra,
    });
  return { sk: world.sk, shop, owner, receive };
};

/** Moves the clock to an instant (it reads one millisecond later each time). */
const clockTo = (instant: string) => {
  world.advance(Date.parse(instant) - Date.parse(world.now()));
};

describe("the planned day out", () => {
  test("given on intake, changed and cleared under the version, refused when not a day", () => {
    const { sk, receive } = setup();
    const item = receive({ plannedOutOn: "2027-04-15" });
    expect(item.plannedOutOn).toBe("2027-04-15");
    const moved = sk.update({
      id: item.id,
      version: item.version,
      plannedOutOn: "2027-05-01",
    });
    expect(moved.plannedOutOn).toBe("2027-05-01");
    expect(
      sk.update({ id: item.id, version: moved.version, plannedOutOn: null })
        .plannedOutOn
    ).toBeNull();
    expect(receive().plannedOutOn).toBeNull();
    expect(why(() => receive({ plannedOutOn: "15.04.2027" }))).toEqual([
      "INVALID",
      "plannedOutOn",
    ]);
  });
});

describe("the list's block and uncollected filters", () => {
  test("items stored under a block; items already waiting", () => {
    const { sk, shop, receive } = setup();
    const blockA = world.bin(shop, "A");
    const a1 = world.bin(shop, "A-01", { parentId: blockA });
    const blockB = world.bin(shop, "B");
    const b1 = world.bin(shop, "B-01", { parentId: blockB });
    const inA = receive({ binId: a1, description: "matkap" });
    const inB = receive({ binId: b1 });
    const loose = receive();
    sk.markReady({ itemId: inB.id });
    const labels = (query: Parameters<typeof sk.list>[0]) =>
      sk.list(query).rows.map((row) => row.labelCode);
    expect(labels({ within: blockA })).toEqual([inA.labelCode]);
    expect(labels({ within: a1 })).toEqual([inA.labelCode]);
    expect(labels({ within: blockA, search: "matkap" })).toEqual([
      inA.labelCode,
    ]);
    expect(labels({ within: blockB, search: "matkap" })).toEqual([]);
    expect(labels({ waiting: true })).toEqual([inB.labelCode]);
    expect(labels({ waiting: false })).toHaveLength(3);
    // A period ending next week does not make an item wait yet.
    sk.savePeriod({
      id: null,
      itemId: loose.id,
      startsOn: "2026-11-01",
      endsOn: "2026-11-20",
    });
    expect(labels({ waiting: true })).toEqual([inB.labelCode]);
    world.advance(8 * DAY);
    expect(labels({ waiting: true })).toEqual([loose.labelCode, inB.labelCode]);
  });
});

describe("the suggestion by the item's size, rim and type", () => {
  const rules: ZoneRule[] = [
    { type: "tire_set", withRim: true, zones: ["jant"] },
    { type: "tire_set", sizes: ["R17"], zones: ["buyuk"] },
  ];

  test("the item's own fit, a fit given, zones given before rules, no rule suiting", () => {
    const { sk, shop, owner } = setup();
    world.bin(shop, "N-01", { zone: "binek", pickOrder: 1 });
    world.bin(shop, "J-01", { zone: "jant", pickOrder: 2 });
    world.bin(shop, "G-01", { zone: "buyuk", pickOrder: 3 });
    const set = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "tire_set",
      tire: tire(),
    });
    const codes = (
      query: Omit<Parameters<typeof sk.suggestBins>[0], "warehouseId">
    ) =>
      sk
        .suggestBins({ warehouseId: shop, limit: 5, ...query })
        .map((bin) => bin.code);
    expect(codes({ itemId: set.id, zoneRules: rules })).toEqual(["J-01"]);
    expect(
      codes({
        zoneRules: rules,
        fit: { type: "tire_set", size: "225/45 r17", withRim: false },
      })
    ).toEqual(["G-01"]);
    expect(codes({ zoneRules: rules, fit: { type: "general" } })).toEqual([
      "N-01",
      "J-01",
      "G-01",
    ]);
    expect(
      codes({ zones: ["binek"], zoneRules: rules, itemId: set.id })
    ).toEqual(["N-01"]);
    // A device has no tyre columns: its fit has no size and no rim.
    const device = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
    });
    expect(codes({ itemId: device.id, zoneRules: rules })).toHaveLength(3);
    // A rule that names zones with spaces around them still finds them.
    expect(
      codes({ zoneRules: [{ zones: [" jant "] }], fit: { type: "general" } })
    ).toEqual(["J-01"]);
  });

  test("refuses rules of the wrong shape and rules with nothing to fit", () => {
    const { sk, shop } = setup();
    const bad: unknown[] = [
      "jant",
      [null],
      [{ type: 1, zones: [] }],
      [{ withRim: "yes", zones: [] }],
      [{ sizes: "R17", zones: [] }],
      [{ sizes: [17], zones: [] }],
      [{}],
      [{ zones: ["x".repeat(41)] }],
      Array.from({ length: 101 }, () => ({ zones: [] })),
    ];
    for (const zoneRules of bad)
      expect(
        why(() =>
          sk.suggestBins({
            warehouseId: shop,
            zoneRules: zoneRules as ZoneRule[],
            fit: { type: "general" },
          })
        ),
        JSON.stringify(zoneRules).slice(0, 40)
      ).toEqual(["INVALID", "zoneRules"]);
    expect(
      why(() => sk.suggestBins({ warehouseId: shop, zoneRules: [] }))
    ).toEqual(["INVALID", "fit"]);
    expect(
      why(() =>
        sk.suggestBins({
          warehouseId: shop,
          zoneRules: [],
          fit: {} as never,
        })
      )
    ).toEqual(["INVALID", "fit"]);
  });
});

describe("the occupancy grid", () => {
  test("each bin with the item it holds, by block, with the counts", () => {
    const { sk, shop, receive } = setup();
    const r1 = world.bin(shop, "R1");
    const r101 = world.bin(shop, "R1-01", { parentId: r1, pickOrder: 1 });
    world.bin(shop, "R1-02", { parentId: r1, pickOrder: 2 });
    world.bin(shop, "R1-03", { parentId: r1, status: "passive" });
    const r2 = world.bin(shop, "R2");
    world.bin(shop, "R2-01", { parentId: r2, pickOrder: 3 });
    const item = receive({ binId: r101 });
    const grid = sk.binGrid(shop);
    expect([grid.bins, grid.occupied, grid.free]).toEqual([3, 1, 2]);
    expect(
      grid.cells.map((cell) => [cell.code, cell.item?.labelCode ?? null])
    ).toEqual([
      ["R1-01", item.labelCode],
      ["R1-02", null],
      ["R2-01", null],
    ]);
    expect(grid.cells[0]).toMatchObject({ parentId: r1, isLeaf: true });
    const block = sk.binGrid(shop, r1);
    expect(block.cells.map((cell) => cell.code)).toEqual(["R1-01", "R1-02"]);
    expect(sk.occupancy(shop, r1)).toEqual({
      bins: block.bins,
      occupied: block.occupied,
      free: block.free,
    });
    const store = world.warehouse("DPO");
    expect(why(() => sk.binGrid(store, r1))).toEqual(["NOT_FOUND", "within"]);
    expect(sk.binGrid(store).cells).toEqual([]);
  });
});

describe("the weekly intake and hand-back report", () => {
  test("weeks from Monday on the company's clock, cancelled intakes aside", () => {
    const { sk, shop, owner, receive } = setup();
    world.advance(7 * DAY); // Friday 20 November 2026
    const a = receive({ at: "2026-11-13T09:00:00.000Z" });
    // Sunday 23:59:59.999 in Istanbul is still the first week.
    sk.release({
      itemId: a.id,
      override: { reason: "Etiket kayıp" },
      at: "2026-11-15T20:59:59.999Z",
    });
    receive({ at: "2026-11-15T21:00:00.000Z" }); // Monday 00:00 in Istanbul
    const mistake = receive({ at: "2026-11-10T08:00:00.000Z" });
    sk.cancel({ itemId: mistake.id, reason: "Yanlış kayıt" });
    receive({ at: "2026-11-08T20:59:59.999Z" }); // Sunday before the range
    receive({ at: "2026-11-08T21:00:00.000Z" }); // Monday 9 November, 00:00
    const store = world.warehouse("DPO");
    sk.receive({
      warehouseId: store,
      accountId: owner,
      type: "general",
      at: "2026-11-12T08:00:00.000Z",
    });
    expect(
      sk.weeklyFlow({ warehouseId: shop, from: "2026-11-09", to: "2026-11-22" })
    ).toEqual([
      { weekStart: "2026-11-09", intakes: 2, releases: 1 },
      { weekStart: "2026-11-16", intakes: 1, releases: 0 },
    ]);
    // A range cut in mid-week counts only its own days.
    expect(
      sk.weeklyFlow({ warehouseId: shop, from: "2026-11-11", to: "2026-11-16" })
    ).toEqual([
      { weekStart: "2026-11-09", intakes: 1, releases: 1 },
      { weekStart: "2026-11-16", intakes: 1, releases: 0 },
    ]);
    // A Sunday starts in the week of the Monday before it.
    expect(
      sk.weeklyFlow({ warehouseId: shop, from: "2026-11-15", to: "2026-11-15" })
    ).toEqual([{ weekStart: "2026-11-09", intakes: 0, releases: 1 }]);
  });

  test("a range of at most 1,100 days, the end not before the start", () => {
    const { sk, shop } = setup();
    const from = "2026-11-09";
    expect(
      sk.weeklyFlow({ warehouseId: shop, from, to: addDays(from, 1099) })
    ).toHaveLength(158);
    for (const to of [addDays(from, 1100), "2026-11-08"])
      expect(why(() => sk.weeklyFlow({ warehouseId: shop, from, to }))).toEqual(
        ["INVALID", "to"]
      );
    expect(
      why(() => sk.weeklyFlow({ warehouseId: shop, from: "dün", to: from }))
    ).toEqual(["INVALID", "from"]);
  });
});

describe("the pick list", () => {
  test("stored items by their bins' pick order, then the others by label", () => {
    const { sk, shop, receive } = setup();
    const late = world.bin(shop, "Z-01", { pickOrder: 9 });
    const early = world.bin(shop, "B-01", { pickOrder: 1 });
    const second = world.bin(shop, "A-01", { pickOrder: 5 });
    const z = receive({ binId: late });
    const b = receive({ binId: early });
    const a = receive({ binId: second });
    const loose2 = receive({ labelCode: "Y-2" });
    const loose1 = receive({ labelCode: "X-1" });
    expect(
      sk
        .pickList([loose2.id, z.id, a.id, b.id, loose1.id, z.id])
        .map((item) => item.labelCode)
    ).toEqual([
      b.labelCode,
      a.labelCode,
      z.labelCode,
      loose1.labelCode,
      loose2.labelCode,
    ]);
    expect(sk.pickList([])).toEqual([]);
    expect(
      why(() => sk.pickList(["0193a3c4-7e21-7a3b-9c4d-0000000000ff" as ItemId]))
    ).toEqual(["NOT_FOUND", "itemIds"]);
    expect(why(() => sk.pickList(["x" as ItemId]))).toEqual([
      "INVALID",
      "itemIds",
    ]);
    expect(
      why(() => sk.pickList(Array.from({ length: 501 }, () => z.id)))
    ).toEqual(["INVALID", "itemIds"]);
    expect(why(() => sk.pickList("x" as never))).toEqual([
      "INVALID",
      "itemIds",
    ]);
  });
});

describe("the hand-back by a job's scan", () => {
  test("the scanned label must be one of the job's open items; a wrong one writes nothing", () => {
    const { sk, receive } = setup();
    const front = receive({ job: JOB, labelCode: "ON-1" });
    const back = receive({ job: JOB, labelCode: "ARKA-1" });
    const other = receive({ job: OTHER_JOB, labelCode: "BASKA-1" });
    const lines = () =>
      world.db.prepare("SELECT count(*) AS n FROM safekeeping_custody").get();
    const before = lines();
    const wrong = refusal(() =>
      sk.releaseByScan({ job: JOB, labelScan: "baska-1" })
    );
    expect(wrong.code).toBe("BLOCKED");
    expect(wrong.message).toBe(
      "Yanlış etiket: okutulan baska-1 bu işin emanetlerinden değil (bu işin emanetleri: ON-1, ARKA-1). Teslim tamamlanmadı."
    );
    expect(wrong.details).toEqual({
      reason: "labelMismatch",
      problem: "other_item",
      expectedLabels: ["ON-1", "ARKA-1"],
      scannedLabel: "baska-1",
      otherItemId: other.id,
      otherLabel: "BASKA-1",
    });
    expect(
      refusal(() => sk.releaseByScan({ job: JOB, labelScan: "YOK-9" })).details
    ).toMatchObject({
      problem: "unknown",
      otherItemId: null,
      otherLabel: null,
    });
    const empty = refusal(() =>
      sk.releaseByScan({ job: JOB, labelScan: "  " })
    );
    expect([empty.code, empty.message, empty.details?.problem]).toEqual([
      "BLOCKED",
      "Teslim için emanetin etiketini okutun.",
      "empty",
    ]);
    expect(
      refusal(() => sk.releaseByScan({ job: JOB, labelScan: 7 as never }))
        .details
    ).toMatchObject({ problem: "empty" });
    expect(lines()).toEqual(before);
    const released = sk.releaseByScan({
      job: JOB,
      labelScan: " on-1 ",
      handedTo: "Ali Veli",
      note: "Ön takım",
    });
    expect([released.id, released.status]).toEqual([front.id, "released"]);
    expect(sk.history(front.id).at(-1)).toMatchObject({
      kind: "release",
      scannedLabel: "on-1",
      verification: "scan",
      handedTo: "Ali Veli",
      note: "Ön takım",
    });
    // An item already handed back is not the job's open item any more.
    expect(
      refusal(() => sk.releaseByScan({ job: JOB, labelScan: "ON-1" })).details
    ).toMatchObject({ problem: "other_item", expectedLabels: ["ARKA-1"] });
    expect(
      sk.releaseByScan({ job: JOB, labelScan: "ARKA-1", at: world.now() }).id
    ).toBe(back.id);
    expect(
      why(() => sk.releaseByScan({ job: JOB, labelScan: "ARKA-1" }))
    ).toEqual(["WRONG_STATUS", "job"]);
    expect(sk.jobCloseCheck(JOB)).toBe(true);
    expect(
      why(() =>
        sk.releaseByScan({ job: { type: "x", id: "y" }, labelScan: "A" })
      )
    ).toEqual(["INVALID", "job"]);
  });
});

describe("notices by step", () => {
  test("a step is logged once per stint of waiting; uncollected tells the step due", () => {
    const { sk, receive } = setup();
    const item = receive();
    sk.markReady({ itemId: item.id });
    const since = world.sk.get(item.id)!.waitingSince!;
    expect(since).toBe("2026-11-13");
    world.advance(16 * DAY);
    const row = () => sk.uncollected({ steps: [7, 15, 30] }).rows[0]!;
    expect([row().dueStep, row().noticeDue]).toEqual([15, true]);
    expect(sk.uncollected().rows[0]!.dueStep).toBeNull();
    const notice = sk.recordNotice({
      itemId: item.id,
      channel: "sms",
      body: "Hazır",
      step: { days: 15, since },
    });
    expect(notice.step).toEqual({ days: 15, since });
    expect([row().dueStep, row().noticeDue]).toEqual([null, false]);
    const taken = refusal(() =>
      sk.recordNotice({
        itemId: item.id,
        channel: "sms",
        body: "Hazır",
        step: { days: 15, since },
      })
    );
    expect([taken.code, taken.message]).toEqual([
      "CONFLICT",
      "Bu emanetin 15. gün bildirimi bu bekleme için zaten kaydedilmiş.",
    ]);
    for (const step of [
      { days: 0, since },
      { days: 3651, since },
      { days: 1.5, since },
      { days: 7, since: "dün" },
      "7",
    ])
      expect(
        why(() =>
          sk.recordNotice({
            itemId: item.id,
            channel: "sms",
            body: "x",
            step: step as never,
          })
        )
      ).toEqual(["INVALID", "step"]);
    expect(why(() => sk.uncollected({ steps: [7], everyDays: 7 }))).toEqual([
      "INVALID",
      "steps",
    ]);
    for (const steps of [[], [15, 7], "7"])
      expect(why(() => sk.uncollected({ steps: steps as never }))).toEqual([
        "INVALID",
        "steps",
      ]);
  });

  test("notifyDue tells each item once per step, skips what the program skips, starts again on a new stint", () => {
    const { sk, shop, owner, receive } = setup();
    const item = receive();
    const store = world.warehouse("DPO");
    const elsewhere = sk.receive({
      warehouseId: store,
      accountId: owner,
      type: "general",
    });
    const fresh = receive();
    sk.markReady({ itemId: item.id });
    sk.markReady({ itemId: elsewhere.id });
    world.advance(6 * DAY);
    sk.markReady({ itemId: fresh.id });
    const sent: string[] = [];
    const send = (
      row: Parameters<Parameters<typeof sk.notifyDue>[0]["send"]>[0]
    ) => {
      sent.push(`${row.item.labelCode}@${String(row.step.days)}`);
      return {
        channel: "sms" as const,
        recipient: row.accountPhone,
        body: `${row.item.labelCode} ${String(row.waitingDays)} gündür hazır.`,
        message: {
          type: "communication.message",
          id: "0193a3c4-7e21-7a3b-9c4d-0000000000c1",
        },
        note: "Zamanlayıcı",
      };
    };
    expect(sk.notifyDue({ send }).notified).toEqual([]); // day 6: nothing yet
    world.advance(1 * DAY); // day 7
    expect(sk.noticesDue({ warehouseId: shop }).rows).toEqual([
      expect.objectContaining({
        waitingDays: 7,
        step: { days: 7, since: "2026-11-13" },
        accountPhone: "+905321112233",
        noticeCount: 0,
        lastNoticeAt: null,
      }),
    ]);
    const run = sk.notifyDue({ send, warehouseId: shop });
    expect(run.notified.map((notice) => [notice.itemId, notice.step])).toEqual([
      [item.id, { days: 7, since: "2026-11-13" }],
    ]);
    expect(run.notified[0]).toMatchObject({
      channel: "sms",
      recipient: "+905321112233",
      note: "Zamanlayıcı",
      message: { type: "communication.message" },
    });
    // Steps of the program's own: the item was told at 7, so a schedule of 3 and 5 tells nothing.
    expect(
      sk.notifyDue({ send, warehouseId: shop, steps: [3, 5], at: world.now() })
        .notified
    ).toEqual([]);
    expect(sk.notifyDue({ send, warehouseId: shop })).toEqual({
      notified: [],
      skipped: [],
    });
    // Day 20, a run that skips one item: it stays due; a run late by days tells step 15 only.
    world.advance(13 * DAY);
    const skip = sk.notifyDue({
      send: (row) => (row.item.id === elsewhere.id ? null : send(row)),
    });
    expect(skip.skipped).toEqual([elsewhere.id]);
    expect(sent.slice(-2)).toEqual([
      `${item.labelCode}@15`,
      `${fresh.labelCode}@7`,
    ]);
    expect(
      sk.noticesDue().rows.map((row) => [row.item.id, row.step.days])
    ).toEqual([[elsewhere.id, 15]]);
    sk.notifyDue({
      send: (row) => ({
        channel: "phone",
        body: `Arandı ${row.item.labelCode}`,
      }),
    });
    expect(sk.noticesDue().rows).toEqual([]);
    // Ready again: a new stint of waiting is told again from its first step.
    sk.markReady({ itemId: item.id });
    world.advance(7 * DAY);
    const again = sk
      .noticesDue({ at: world.now() })
      .rows.find((row) => row.item.id === item.id);
    expect(again?.step).toEqual({ days: 7, since: "2026-12-03" });
    expect(again?.noticeCount).toBe(2);
    // A run dated in the past counts the waiting from its own day.
    expect(
      sk.noticesDue({ at: new Date(NOW + 3 * DAY).toISOString() }).rows
    ).toEqual([]);
    expect(
      sk
        .noticesDue({ steps: [1], at: new Date(NOW + 22 * DAY).toISOString() })
        .rows.map((row) => row.item.id)
    ).toEqual([item.id]);
    expect(why(() => sk.noticesDue({ at: "dün" }))).toEqual(["INVALID", "at"]);
    expect(why(() => sk.noticesDue({ steps: [0] }))).toEqual([
      "INVALID",
      "steps",
    ]);
    expect(() => sk.notifyDue({ send: null as never })).toThrow(TypeError);
    // A send that throws undoes its item and stops the run.
    expect(() =>
      sk.notifyDue({
        send: () => {
          throw new Error("hat yok");
        },
      })
    ).toThrow("hat yok");
    expect(sk.noticesDue().rows.length).toBeGreaterThan(0);
  });

  test("pages of due items, and a run that goes through more than one page", () => {
    const { sk, receive } = setup();
    const items = Array.from({ length: 502 }, () => receive());
    for (const item of items) sk.markReady({ itemId: item.id });
    world.advance(7 * DAY);
    const first = sk.noticesDue({ limit: 500 });
    expect(first.rows).toHaveLength(500);
    const second = sk.noticesDue({ limit: 500, after: first.next });
    expect([second.rows.length, second.next]).toEqual([2, null]);
    expect(why(() => sk.noticesDue({ after: "x" }))).toEqual([
      "INVALID",
      "after",
    ]);
    const run = sk.notifyDue({
      send: () => ({ channel: "sms", body: "Hazır" }),
      steps: [5, 7],
    });
    expect(run.notified).toHaveLength(502);
    expect(new Set(run.notified.map((notice) => notice.itemId)).size).toBe(502);
    expect(sk.noticesDue({ steps: [5, 7] }).rows).toEqual([]);
    clockTo(new Date(NOW + 30 * DAY).toISOString());
    expect(sk.noticesDue({ steps: [5, 7] }).rows).toEqual([]);
  });
});
