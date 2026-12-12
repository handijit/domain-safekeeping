import { afterEach, describe, expect, test } from "vitest";

import type { ItemId } from "../../lib";
import { safekeepingInvariants } from "../../lib/testing";
import { DAY, openWorld } from "../support/db";
import type { TestWorld } from "../support/db";
import { why } from "../support/refusal";

const JOB = {
  type: "workorder.work_order",
  id: "0193a3c4-7e21-7a3b-9c4d-000000000001",
};

let world: TestWorld;
afterEach(() => {
  expect(safekeepingInvariants(world.db)).toEqual([]);
  world.close();
});

const setup = () => {
  world = openWorld();
  const shop = world.warehouse("ATL");
  const owner = world.account("Ali Veli");
  const receive = (warehouseId = shop, job: typeof JOB | null = null) =>
    world.sk.receive({ warehouseId, accountId: owner, type: "general", job });
  return { sk: world.sk, shop, owner, receive };
};

describe("uncollected items", () => {
  test("the longest waiting first, by warehouse and days, in pages", () => {
    const { sk, shop, receive } = setup();
    const store = world.warehouse("DPO");
    const a = receive();
    sk.markReady({ itemId: a.id });
    world.advance(5 * DAY);
    const b = receive(store);
    sk.markReady({ itemId: b.id });
    world.advance(5 * DAY);
    const c = receive();
    sk.markReady({ itemId: c.id });
    receive(); // never ready: not waiting
    const labels = (query: Parameters<typeof sk.uncollected>[0]) =>
      sk.uncollected(query).rows.map((row) => row.item.labelCode);
    expect(labels(undefined)).toEqual([a.labelCode, b.labelCode, c.labelCode]);
    expect(labels({ warehouseId: shop })).toEqual([a.labelCode, c.labelCode]);
    expect(labels({ minDays: 5 })).toEqual([a.labelCode, b.labelCode]);
    expect(labels({ minDays: 6 })).toEqual([a.labelCode]);
    expect(labels({ today: "2026-11-15" })).toEqual([a.labelCode]);
    const first = sk.uncollected({ limit: 2 });
    expect(
      first.rows.map((row) => [row.item.labelCode, row.waitingDays])
    ).toEqual([
      [a.labelCode, 10],
      [b.labelCode, 5],
    ]);
    expect(first.rows[0]).toMatchObject({
      noticeCount: 0,
      lastNoticeAt: null,
      noticeDue: false,
      accountPhone: "",
    });
    const second = sk.uncollected({ limit: 2, after: first.next });
    expect([second.rows.map((row) => row.item.labelCode), second.next]).toEqual(
      [[c.labelCode], null]
    );
    // A day near the calendar's start lists nothing rather than failing.
    expect(sk.uncollected({ today: "0001-01-05", minDays: 10 }).rows).toEqual(
      []
    );
  });

  test("notices due by the interval, and the last one sent", () => {
    const { sk, receive } = setup();
    const item = receive();
    sk.markReady({ itemId: item.id });
    world.advance(20 * DAY);
    expect(sk.uncollected({ everyDays: 10 }).rows[0]?.noticeDue).toBe(true);
    const notice = sk.recordNotice({
      itemId: item.id,
      channel: "sms",
      body: "Hazır",
    });
    sk.recordNotice({
      itemId: item.id,
      channel: "sms",
      body: "Hazır",
      sentAt: item.receivedAt,
    });
    expect(sk.uncollected({ everyDays: 10 }).rows[0]).toMatchObject({
      noticeCount: 2,
      lastNoticeAt: notice.sentAt,
      noticeDue: false,
    });
  });

  test("refuses a wrong day, day count, interval, page size or cursor", () => {
    const { sk } = setup();
    expect(why(() => sk.uncollected({ today: "2026-02-30" }))).toEqual([
      "INVALID",
      "today",
    ]);
    for (const minDays of [-1, 3651, 1.5])
      expect(why(() => sk.uncollected({ minDays }))).toEqual([
        "INVALID",
        "minDays",
      ]);
    for (const everyDays of [0, 3651])
      expect(why(() => sk.uncollected({ everyDays }))).toEqual([
        "INVALID",
        "everyDays",
      ]);
    expect(why(() => sk.uncollected({ limit: 0 }))).toEqual([
      "INVALID",
      "limit",
    ]);
    expect(why(() => sk.uncollected({ after: "2026-11-13|x" }))).toEqual([
      "INVALID",
      "after",
    ]);
  });
});

describe("the job close guard and the contacts' removal check", () => {
  test("a job with open goods may not close until they are handed back or cancelled", () => {
    const { sk, shop, receive } = setup();
    const a = receive(shop, JOB);
    const b = receive(shop, JOB);
    receive(); // another job's
    expect(sk.openFor(JOB).map((item) => item.id)).toEqual([a.id, b.id]);
    expect(sk.jobCloseCheck(JOB)).toBe(
      `Bu işte teslim edilmemiş 2 emanet var (${a.labelCode}, ${b.labelCode}); önce emanetleri teslim edin.`
    );
    sk.release({ itemId: a.id, labelScan: a.labelCode });
    sk.cancel({ itemId: b.id, reason: "Müşteri vazgeçti" });
    expect(sk.jobCloseCheck(JOB)).toBe(true);
    expect(() => sk.assertNoneOpen(JOB)).not.toThrow();
    expect(why(() => sk.openFor({ type: "isemri", id: "x" }))).toEqual([
      "INVALID",
      "job",
    ]);
  });

  test("a contact with open items is not removed; one whose items are all closed is", () => {
    const { sk, owner, receive } = setup();
    const item = receive();
    const contact = world.contactOf(owner);
    expect(sk.contactInUse(contact)).toBe(
      "Bu kişinin teslim edilmemiş 1 emaneti var."
    );
    const card = world.party.contacts.get(contact)!;
    expect(() => world.party.contacts.remove(contact, card.version)).toThrow(
      "Bu kişinin teslim edilmemiş 1 emaneti var."
    );
    sk.release({ itemId: item.id, labelScan: item.labelCode });
    expect(sk.contactInUse(contact)).toBeNull();
    world.party.contacts.remove(contact, card.version);
    // The closed item keeps its owner's name though the card is gone.
    expect(sk.get(item.id)?.accountName).toBe("Ali Veli");
  });
});

describe("rebuild", () => {
  test("rebuilds every position from the ledger and drops those of removed items", () => {
    const { sk, receive } = setup();
    const a = receive();
    const b = receive();
    sk.markReady({ itemId: a.id });
    const before = world.db
      .prepare("SELECT * FROM safekeeping_position ORDER BY item_id")
      .all();
    world.db.exec("DELETE FROM safekeeping_position");
    expect(sk.rebuild()).toBe(2);
    expect(
      world.db
        .prepare("SELECT * FROM safekeeping_position ORDER BY item_id")
        .all()
    ).toEqual(before);
    // A record removed by a sync's apply (soft-deleted elsewhere) loses its position.
    world.db
      .prepare(
        "UPDATE safekeeping_item SET deleted_at = ?, version = version + 1 WHERE id = ?"
      )
      .run(world.now(), b.id);
    expect(sk.rebuild([b.id])).toBe(1);
    expect(sk.get(b.id)).toBeNull();
    expect(sk.rebuild([a.id, a.id])).toBe(1);
    // An item without a line (a sync that brought the record before its ledger) has none either.
    world.db.exec("DELETE FROM safekeeping_position");
    world.db
      .prepare("DELETE FROM safekeeping_custody WHERE item_id = ?")
      .run(a.id);
    world.db
      .prepare("UPDATE safekeeping_item SET deleted_at = ? WHERE id = ?")
      .run(world.now(), a.id);
    expect(sk.rebuild()).toBe(2);
    expect(sk.get(a.id as ItemId)).toBeNull();
  });
});
