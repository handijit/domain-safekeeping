import { isServiceError } from "@handijitcom/data";
import { afterEach, describe, expect, test } from "vitest";

import type { PeriodId } from "../../lib";
import { safekeepingInvariants } from "../../lib/testing";
import { DAY, openWorld, tire } from "../support/db";
import type { TestWorld } from "../support/db";
import { refusal, why } from "../support/refusal";

const LINE = {
  type: "workorder.line",
  id: "0193a3c4-7e21-7a3b-9c4d-0000000000c1",
};
const PLAN = {
  type: "billingschedule.plan",
  id: "0193a3c4-7e21-7a3b-9c4d-0000000000c2",
};
const MESSAGE = {
  type: "communication.message",
  id: "0193a3c4-7e21-7a3b-9c4d-0000000000c3",
};

let world: TestWorld;
afterEach(() => {
  expect(safekeepingInvariants(world.db)).toEqual([]);
  world.close();
});

const setup = () => {
  world = openWorld();
  const hotel = world.warehouse("LO");
  const owner = world.account("Mehmet Öz", "0532 999 88 77");
  const receive = (warehouseId = hotel) =>
    world.sk.receive({
      warehouseId,
      accountId: owner,
      type: "tire_set",
      tire: tire(),
    });
  return { sk: world.sk, hotel, owner, receive };
};

describe("notices", () => {
  test("logs a notice with its channel, recipient, body and message record, oldest first", () => {
    const { sk, receive } = setup();
    const item = receive();
    const sentAt = world.now();
    world.advance(DAY);
    const later = sk.recordNotice({
      itemId: item.id,
      channel: "whatsapp",
      recipient: " +905329998877 ",
      body: " Takımınız hazır. ",
      message: MESSAGE,
      note: "Şablon: lastik",
    });
    const earlier = sk.recordNotice({
      itemId: item.id,
      channel: "letter",
      body: "İadeli taahhütlü mektup",
      sentAt,
    });
    expect(later).toMatchObject({
      channel: "whatsapp",
      recipient: "+905329998877",
      body: "Takımınız hazır.",
      message: MESSAGE,
      note: "Şablon: lastik",
    });
    expect(earlier.message).toBeNull();
    expect(sk.notices(item.id).map((notice) => notice.id)).toEqual([
      earlier.id,
      later.id,
    ]);
    expect(world.events.at(-1)).toEqual({
      type: "safekeeping.notice.recorded",
      itemId: item.id,
      noticeId: earlier.id,
    });
  });

  test("refuses an unknown channel, an empty or long body, long texts and a wrong message record", () => {
    const { sk, receive } = setup();
    const item = receive();
    const base = { itemId: item.id, channel: "sms" as const, body: "Hazır" };
    expect(
      why(() => sk.recordNotice({ ...base, channel: "fax" as never }))
    ).toEqual(["INVALID", "channel"]);
    expect(why(() => sk.recordNotice({ ...base, body: " " }))).toEqual([
      "INVALID",
      "body",
    ]);
    expect(
      why(() => sk.recordNotice({ ...base, body: "x".repeat(4001) }))
    ).toEqual(["INVALID", "body"]);
    // A phone for SMS, WhatsApp and a call (E.164), an address for e-mail, anything else as written.
    expect(
      sk.recordNotice({ ...base, recipient: "0532 111 22 33" }).recipient
    ).toBe("+905321112233");
    expect(
      sk.recordNotice({ ...base, channel: "phone", recipient: "" }).recipient
    ).toBe("");
    expect(
      sk.recordNotice({ ...base, channel: "email", recipient: "ali@ornek.com" })
        .recipient
    ).toBe("ali@ornek.com");
    expect(
      sk.recordNotice({ ...base, channel: "in_person", recipient: "Ali Bey" })
        .recipient
    ).toBe("Ali Bey");
    for (const [channel, recipient] of [
      ["sms", "12345"],
      ["whatsapp", "ali@ornek.com"],
      ["email", "0532 111 22 33"],
    ] as const)
      expect(
        why(() => sk.recordNotice({ ...base, channel, recipient }))
      ).toEqual(["INVALID", "recipient"]);
    expect(
      why(() => sk.recordNotice({ ...base, recipient: "x".repeat(201) }))
    ).toEqual(["INVALID", "recipient"]);
    expect(
      why(() => sk.recordNotice({ ...base, note: "x".repeat(1001) }))
    ).toEqual(["INVALID", "note"]);
    expect(
      why(() => sk.recordNotice({ ...base, message: { type: "x", id: "y" } }))
    ).toEqual(["INVALID", "message"]);
    expect(why(() => sk.recordNotice({ ...base, sentAt: "dün" }))).toEqual([
      "INVALID",
      "sentAt",
    ]);
  });

  test("the notice log report: by warehouse, item and time, with the owner and the label", () => {
    const { sk, hotel, receive } = setup();
    const shop = world.warehouse("ATL");
    const a = receive();
    const b = receive(shop);
    const first = sk.recordNotice({ itemId: a.id, channel: "sms", body: "1" });
    world.advance(DAY);
    const middle = world.now();
    sk.recordNotice({ itemId: b.id, channel: "sms", body: "2" });
    world.advance(DAY);
    sk.recordNotice({ itemId: a.id, channel: "phone", body: "3" });
    const bodies = (query: Parameters<typeof sk.noticeLog>[0]) =>
      sk.noticeLog(query).map((row) => row.body);
    expect(bodies(undefined)).toEqual(["1", "2", "3"]);
    expect(bodies({ warehouseId: hotel })).toEqual(["1", "3"]);
    expect(bodies({ itemId: b.id })).toEqual(["2"]);
    expect(bodies({ from: middle })).toEqual(["2", "3"]);
    expect(bodies({ to: middle })).toEqual(["1"]);
    expect(sk.noticeLog({ itemId: a.id })[0]).toMatchObject({
      id: first.id,
      labelCode: a.labelCode,
      accountId: a.accountId,
      accountName: "Mehmet Öz",
    });
    expect(why(() => sk.noticeLog({ from: "x" }))).toEqual(["INVALID", "from"]);
    expect(why(() => sk.noticeLog({ to: "2026-13-01" }))).toEqual([
      "INVALID",
      "to",
    ]);
  });
});

describe("storage periods", () => {
  test("adds, changes, links and removes a period; the item waits from the day after its last period", () => {
    const { sk, receive } = setup();
    const item = receive();
    const winter = sk.savePeriod({
      id: null,
      itemId: item.id,
      startsOn: "2026-11-13",
      endsOn: "2027-04-15",
      seasonLabel: " 2026-2027 Kış ",
      charge: LINE,
      note: "Peşin",
    });
    expect(winter).toMatchObject({
      version: 1,
      itemId: item.id,
      seasonLabel: "2026-2027 Kış",
      charge: LINE,
      note: "Peşin",
    });
    expect(sk.get(item.id)).toMatchObject({
      periodEndOn: "2027-04-15",
      waitingSince: "2027-04-16",
      periods: [expect.objectContaining({ id: winter.id })],
    });
    expect(world.events.at(-1)).toEqual({
      type: "safekeeping.period.changed",
      itemId: item.id,
      periodId: winter.id,
    });
    const longer = sk.savePeriod({
      id: winter.id,
      version: 1,
      itemId: item.id,
      startsOn: "2026-11-13",
      endsOn: "2027-05-01",
    });
    expect([longer.version, longer.charge, longer.seasonLabel]).toEqual([
      2,
      null,
      "",
    ]);
    const linked = sk.linkCharge(winter.id, 2, PLAN);
    expect([linked.version, linked.charge]).toEqual([3, PLAN]);
    expect(sk.linkCharge(winter.id, 3, null).charge).toBeNull();
    const next = sk.savePeriod({
      id: null,
      itemId: item.id,
      startsOn: "2027-05-02",
      endsOn: "2027-10-31",
    });
    expect(sk.get(item.id)?.waitingSince).toBe("2027-11-01");
    sk.removePeriod(next.id, 1);
    expect(sk.periods(item.id).map((period) => period.id)).toEqual([winter.id]);
    expect(sk.get(item.id)?.waitingSince).toBe("2027-05-02");
    // A ready mark before the period ends starts the waiting earlier.
    expect(sk.markReady({ itemId: item.id }).waitingSince).toBe("2026-11-13");
  });

  test("refuses wrong days, overlaps, long texts, a wrong charge, a stale version and a period of another item", () => {
    const { sk, receive } = setup();
    const item = receive();
    const other = receive();
    const base = {
      id: null,
      itemId: item.id,
      startsOn: "2026-11-13",
      endsOn: "2027-04-15",
    };
    const period = sk.savePeriod(base);
    expect(
      why(() => sk.savePeriod({ ...base, startsOn: "2026-02-30" }))
    ).toEqual(["INVALID", "startsOn"]);
    expect(why(() => sk.savePeriod({ ...base, endsOn: "15.04.2027" }))).toEqual(
      ["INVALID", "endsOn"]
    );
    expect(why(() => sk.savePeriod({ ...base, endsOn: "2026-11-01" }))).toEqual(
      ["INVALID", "endsOn"]
    );
    const overlap = refusal(() =>
      sk.savePeriod({ ...base, startsOn: "2027-04-15", endsOn: "2027-06-01" })
    );
    expect([overlap.code, overlap.message]).toEqual([
      "CONFLICT",
      "Bu dönem emanetin 2026-11-13 – 2027-04-15 dönemiyle çakışıyor.",
    ]);
    expect(
      why(() =>
        sk.savePeriod({
          ...base,
          startsOn: "2027-05-01",
          endsOn: "2027-06-01",
          seasonLabel: "x".repeat(61),
        })
      )
    ).toEqual(["INVALID", "seasonLabel"]);
    expect(
      why(() =>
        sk.savePeriod({
          ...base,
          startsOn: "2027-05-01",
          endsOn: "2027-06-01",
          note: "x".repeat(1001),
        })
      )
    ).toEqual(["INVALID", "note"]);
    expect(
      why(() =>
        sk.savePeriod({
          ...base,
          startsOn: "2027-05-01",
          endsOn: "2027-06-01",
          charge: { type: "x", id: "1" },
        })
      )
    ).toEqual(["INVALID", "charge"]);
    expect(
      why(() =>
        sk.savePeriod({ ...base, id: period.id, version: 1, itemId: other.id })
      )
    ).toEqual(["CONFLICT", "itemId"]);
    expect(
      why(() =>
        sk.savePeriod({
          ...base,
          id: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" as PeriodId,
        })
      )
    ).toEqual(["NOT_FOUND", "id"]);
    expect(why(() => sk.removePeriod("x" as PeriodId, 1))).toEqual([
      "NOT_FOUND",
      "id",
    ]);
    expect(
      why(() => sk.linkCharge(period.id, 1, { type: "Bad", id: "1" }))
    ).toEqual(["INVALID", "charge"]);
    // The version is required on a change; a stale one is the data layer's conflict.
    for (const work of [
      () => sk.savePeriod({ ...base, id: period.id }),
      () => sk.removePeriod(period.id, undefined as never),
      () => sk.linkCharge(period.id, 0, PLAN),
    ])
      expect(why(work)).toEqual(["INVALID", "version"]);
    for (const work of [
      () => sk.savePeriod({ ...base, id: period.id, version: 7 }),
      () => sk.linkCharge(period.id, 7, PLAN),
    ]) {
      try {
        work();
        throw new Error("expected a conflict");
      } catch (error) {
        expect(isServiceError(error)).toBe(true);
        expect((error as { code: string }).code).toBe("VERSION_CONFLICT");
      }
    }
    // Its own days are no overlap when it is changed.
    expect(
      sk.savePeriod({
        ...base,
        id: period.id,
        version: 1,
        endsOn: "2027-04-30",
      }).version
    ).toBe(2);
  });

  test("a period ending on the calendar's last day leaves the item without a waiting day", () => {
    const { sk, receive } = setup();
    const item = receive();
    sk.savePeriod({
      id: null,
      itemId: item.id,
      startsOn: "2026-11-13",
      endsOn: "9999-12-31",
    });
    expect(sk.get(item.id)).toMatchObject({
      periodEndOn: "9999-12-31",
      waitingSince: null,
    });
  });

  test("the season's invitation list: periods ending in a range, open items only unless asked", () => {
    const { sk, hotel, receive } = setup();
    const shop = world.warehouse("ATL");
    const a = receive();
    const b = receive(shop);
    const c = receive();
    const pa = sk.savePeriod({
      id: null,
      itemId: a.id,
      startsOn: "2026-11-01",
      endsOn: "2027-04-10",
    });
    sk.savePeriod({
      id: null,
      itemId: b.id,
      startsOn: "2026-11-01",
      endsOn: "2027-04-20",
    });
    sk.savePeriod({
      id: null,
      itemId: c.id,
      startsOn: "2026-11-01",
      endsOn: "2027-04-05",
    });
    sk.savePeriod({
      id: null,
      itemId: a.id,
      startsOn: "2027-06-01",
      endsOn: "2027-09-01",
    });
    sk.release({ itemId: c.id, labelScan: c.labelCode });
    const labels = (query: Parameters<typeof sk.endingPeriods>[0]) =>
      sk.endingPeriods(query).map((row) => row.item.labelCode);
    expect(labels({ from: "2027-04-01", to: "2027-04-30" })).toEqual([
      a.labelCode,
      b.labelCode,
    ]);
    expect(
      labels({ from: "2027-04-01", to: "2027-04-30", includeClosed: true })
    ).toEqual([c.labelCode, a.labelCode, b.labelCode]);
    expect(
      labels({ from: "2027-04-01", to: "2027-04-30", warehouseId: hotel })
    ).toEqual([a.labelCode]);
    expect(labels({ from: "2027-04-01", to: "2027-04-30", limit: 1 })).toEqual([
      a.labelCode,
    ]);
    expect(
      sk.endingPeriods({ from: "2027-04-01", to: "2027-04-12" })[0]
    ).toMatchObject({
      period: { id: pa.id, endsOn: "2027-04-10" },
      accountPhone: "+905329998877",
    });
    expect(
      why(() => sk.endingPeriods({ from: "x", to: "2027-04-30" }))
    ).toEqual(["INVALID", "from"]);
    expect(
      why(() => sk.endingPeriods({ from: "2027-04-01", to: "x" }))
    ).toEqual(["INVALID", "to"]);
  });
});
