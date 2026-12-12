import { isServiceError } from "@handijitcom/data";
import { setNumberPrefix } from "@handijitcom/data/sqlite";
import { afterEach, describe, expect, test } from "vitest";

import type { ItemId } from "../../lib";
import { createSafekeepingService } from "../../lib/sqlite";
import { safekeepingInvariants } from "../../lib/testing";
import { DAY, openWorld, tire } from "../support/db";
import type { TestWorld } from "../support/db";
import { refusal, why } from "../support/refusal";

const JOB = {
  type: "workorder.work_order",
  id: "0193a3c4-7e21-7a3b-9c4d-000000000001",
};
const ASSET = {
  type: "asset.object",
  id: "0193a3c4-7e21-7a3b-9c4d-0000000000a1",
};

let world: TestWorld;
afterEach(() => {
  expect(safekeepingInvariants(world.db)).toEqual([]);
  world.close();
});

const setup = (options = {}) => {
  world = openWorld(options);
  const shop = world.warehouse("ATL", "Atölye");
  const owner = world.account("Ayşe Işık");
  return { sk: world.sk, shop, owner };
};

describe("receive", () => {
  test("keeps what it is given, with the intake line and the item's position", () => {
    const { sk, shop, owner } = setup();
    const item = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
      description: "  Kahve makinesi ",
      pieceCount: 2,
      job: JOB,
      asset: ASSET,
      note: "Kutusuyla",
      labelCode: "  TS-1 ",
    });
    expect(item).toMatchObject({
      type: "general",
      warehouseId: shop,
      accountId: owner,
      accountName: "Ayşe Işık",
      labelCode: "TS-1",
      description: "Kahve makinesi",
      pieceCount: 2,
      job: JOB,
      asset: ASSET,
      tire: null,
      note: "Kutusuyla",
      status: "received",
      bin: null,
      readyOn: null,
      periodEndOn: null,
      waitingSince: null,
      closedAt: null,
      version: 1,
    });
    expect(item.statusAt).toBe(item.receivedAt);
    expect(sk.history(item.id).map((line) => line.kind)).toEqual(["intake"]);
    expect(world.events).toEqual([
      expect.objectContaining({
        type: "safekeeping.custody.recorded",
        kind: "intake",
        job: JOB,
      }),
    ]);
  });

  test("an import dates the intake and puts the item in its bin at once", () => {
    const { sk, shop, owner } = setup();
    const bin = world.bin(shop, "A-1");
    const at = "2026-10-01T08:00:00.000Z";
    const item = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
      at,
      binId: bin,
    });
    expect(item).toMatchObject({
      status: "stored",
      receivedAt: at,
      statusAt: at,
    });
    expect(item.bin?.id).toBe(bin);
    expect(
      sk.history(item.id).map((line) => [line.kind, line.verification])
    ).toEqual([
      ["intake", "none"],
      ["place", "none"],
    ]);
  });

  test("a first intake refused after its words were indexed leaves the next one working", () => {
    // Regression: the search index's temporary table was made once and then trusted; the first
    // write rolled back took it with it, and every later intake failed.
    const { sk, shop, owner } = setup();
    const passive = world.bin(shop, "P-1", { status: "passive" });
    const base = { warehouseId: shop, accountId: owner, type: "general" };
    expect(why(() => sk.receive({ ...base, binId: passive }))).toEqual([
      "WRONG_STATUS",
      "binId",
    ]);
    expect(sk.receive({ ...base, description: "Akü" }).labelCode).toBe(
      "E000001"
    );
    expect(sk.list({ search: "akü" }).rows).toHaveLength(1);
  });

  test("refuses what it cannot keep, field by field", () => {
    const { sk, shop, owner } = setup({ types: ["device"] });
    const base = { warehouseId: shop, accountId: owner, type: "general" };
    expect(why(() => sk.receive({ ...base, type: "araba" }))).toEqual([
      "INVALID",
      "type",
    ]);
    expect(why(() => sk.receive({ ...base, type: 3 as never }))).toEqual([
      "INVALID",
      "type",
    ]);
    expect(sk.receive({ ...base, type: "device" }).type).toBe("device");
    expect(
      why(() =>
        sk.receive({
          ...base,
          warehouseId: world.stock.warehouses.virtual("transit"),
        })
      )
    ).toEqual(["NOT_FOUND", "warehouseId"]);
    expect(
      why(() =>
        sk.receive({
          ...base,
          warehouseId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" as never,
        })
      )
    ).toEqual(["NOT_FOUND", "warehouseId"]);
    const passive = world.stock.warehouses.save({
      id: null,
      code: "ESK",
      name: "Eski",
      status: "passive",
    });
    const closed = refusal(() => sk.receive({ ...base, warehouseId: passive }));
    expect([closed.code, closed.message]).toEqual([
      "WRONG_STATUS",
      "Eski deposu pasif; önce depoyu etkinleştirin.",
    ]);
    expect(
      why(() =>
        sk.receive({
          ...base,
          accountId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" as never,
        })
      )
    ).toEqual(["NOT_FOUND", "accountId"]);
    expect(
      why(() => sk.receive({ ...base, description: "x".repeat(501) }))
    ).toEqual(["INVALID", "description"]);
    expect(why(() => sk.receive({ ...base, note: "x".repeat(1001) }))).toEqual([
      "INVALID",
      "note",
    ]);
    for (const pieceCount of [0, 1000, 1.5])
      expect(why(() => sk.receive({ ...base, pieceCount }))).toEqual([
        "INVALID",
        "pieceCount",
      ]);
    expect(
      why(() =>
        sk.receive({ ...base, job: { type: "workorder.work_order", id: "1" } })
      )
    ).toEqual(["INVALID", "job"]);
    expect(why(() => sk.receive({ ...base, asset: "x" as never }))).toEqual([
      "INVALID",
      "asset",
    ]);
    expect(
      why(() => sk.receive({ ...base, asset: { type: "Nesne", id: ASSET.id } }))
    ).toEqual(["INVALID", "asset"]);
    expect(
      why(() =>
        sk.receive({
          ...base,
          asset: { type: `a.${"b".repeat(70)}`, id: ASSET.id },
        })
      )
    ).toEqual(["INVALID", "asset"]);
    expect(why(() => sk.receive({ ...base, at: "dün" }))).toEqual([
      "INVALID",
      "at",
    ]);
    expect(
      why(() => sk.receive({ ...base, at: "2099-01-01T00:00:00.000Z" }))
    ).toEqual(["INVALID", "at"]);
    expect(
      why(() =>
        sk.receive({
          ...base,
          binId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" as never,
        })
      )
    ).toEqual(["NOT_FOUND", "binId"]);
    // A refused intake leaves nothing behind.
    expect(sk.list({ status: "all" }).rows).toHaveLength(1);
  });

  test("a tyre set needs its columns, and no other type may carry them", () => {
    const { sk, shop, owner } = setup();
    const base = { warehouseId: shop, accountId: owner, type: "tire_set" };
    expect(why(() => sk.receive(base))).toEqual(["INVALID", "tire.size"]);
    expect(why(() => sk.receive({ ...base, tire: {} as never }))).toEqual([
      "INVALID",
      "tire.size",
    ]);
    expect(
      why(() => sk.receive({ ...base, type: "general", tire: tire() }))
    ).toEqual(["INVALID", "tire"]);
    const issues = refusal(() =>
      sk.receive({
        ...base,
        tire: {
          size: " ",
          brand: "x".repeat(61),
          season: "spring" as never,
          weekCode: "5524",
          treadDepth: 300_001 as never,
          loadIndex: "x".repeat(13),
        },
      })
    );
    expect(issues.fields.map((issue) => issue.field)).toEqual([
      "tire.size",
      "tire.brand",
      "tire.season",
      "tire.weekCode",
      "tire.treadDepth",
      "tire.loadIndex",
    ]);
    const bare = sk.receive({ ...base, tire: { size: "185/65 R15" } });
    expect(bare.tire).toEqual({
      size: "185/65 R15",
      brand: "",
      season: null,
      weekCode: "",
      treadDepth: null,
      withRim: false,
      loadIndex: "",
    });
  });

  test("labels: the program's own, checked and unique; else the next free one of the series", () => {
    const { sk, shop, owner } = setup();
    const base = { warehouseId: shop, accountId: owner, type: "general" };
    sk.receive({ ...base, labelCode: "E000002" });
    expect(sk.receive(base).labelCode).toBe("E000001");
    // The series skips a label the program already used.
    expect(sk.receive(base).labelCode).toBe("E000003");
    expect(why(() => sk.receive({ ...base, labelCode: "e000002" }))).toEqual([
      "CONFLICT",
      "labelCode",
    ]);
    for (const labelCode of ["", "x".repeat(41), "ŞEKER", "A B"])
      expect(why(() => sk.receive({ ...base, labelCode }))).toEqual([
        "INVALID",
        "labelCode",
      ]);
    expect(why(() => sk.receive({ ...base, labelCode: 5 as never }))).toEqual([
      "INVALID",
      "labelCode",
    ]);
  });

  test("the label series takes the program's prefix and width after the node's number prefix", () => {
    const { shop, owner } = setup();
    setNumberPrefix(world.db, "B2");
    const sk = createSafekeepingService(world.data, {
      labels: { prefix: "LO-", width: 4 },
    });
    expect(
      sk.receive({ warehouseId: shop, accountId: owner, type: "general" })
        .labelCode
    ).toBe("B2LO-0001");
  });

  test("a program's configuration mistakes are TypeErrors", () => {
    setup();
    for (const options of [
      { labels: { prefix: "UZUN-ONEK" } },
      { labels: { prefix: "A B" } },
      { labels: { prefix: 1 as never } },
      { labels: { width: 0 } },
      { labels: { width: 13 } },
      { labels: { width: 2.5 } },
      { types: ["Cihaz"] },
      { types: [3 as never] },
    ])
      expect(() => createSafekeepingService(world.data, options)).toThrow(
        TypeError
      );
  });
});

describe("update", () => {
  test("changes an open item's columns under its version and tells the program", () => {
    const { sk, shop, owner } = setup();
    const other = world.account("Mehmet Öz");
    const item = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "tire_set",
      tire: tire(),
      job: JOB,
    });
    const changed = sk.update({
      id: item.id,
      version: item.version,
      accountId: other,
      description: "Kışlık takım",
      pieceCount: 4,
      note: "Bijon dahil",
      job: null,
      asset: ASSET,
      tire: { size: "195/65 R15", withRim: false },
    });
    expect(changed).toMatchObject({
      version: 2,
      accountId: other,
      accountName: "Mehmet Öz",
      description: "Kışlık takım",
      pieceCount: 4,
      note: "Bijon dahil",
      job: null,
      asset: ASSET,
      tire: { size: "195/65 R15", brand: "", withRim: false },
    });
    expect(world.events.at(-1)).toEqual({
      type: "safekeeping.item.changed",
      itemId: item.id,
      job: null,
    });
    const again = sk.update({ id: item.id, version: 2, job: JOB, asset: null });
    expect([again.job, again.asset]).toEqual([JOB, null]);
    // Nothing to change writes nothing.
    expect(sk.update({ id: item.id, version: 3 }).version).toBe(3);
  });

  test("refuses a stale version, a missing item, a closed one and wrong values", () => {
    const { sk, shop, owner } = setup();
    const item = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
    });
    try {
      sk.update({ id: item.id, version: 9, description: "x" });
      throw new Error("expected a conflict");
    } catch (error) {
      expect(isServiceError(error)).toBe(true);
      expect((error as { code: string }).code).toBe("VERSION_CONFLICT");
    }
    expect(
      why(() =>
        sk.update({
          id: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" as ItemId,
          version: 1,
        })
      )
    ).toEqual(["NOT_FOUND", "itemId"]);
    expect(
      why(() => sk.update({ id: item.id, version: 1, tire: tire() }))
    ).toEqual(["INVALID", "tire"]);
    expect(
      why(() =>
        sk.update({
          id: item.id,
          version: 1,
          accountId: "0193a3c4-7e21-7a3b-9c4d-0000000000ff" as never,
        })
      )
    ).toEqual(["NOT_FOUND", "accountId"]);
    sk.cancel({ itemId: item.id, reason: "Yanlış kayıt" });
    const closed = refusal(() =>
      sk.update({ id: item.id, version: 1, note: "x" })
    );
    expect([closed.code, closed.message]).toEqual([
      "WRONG_STATUS",
      "Bu emanet iptal edildi; değiştirilemez.",
    ]);
  });
});

describe("byLabel, get and list", () => {
  test("a scanned label finds its item whatever its case and spaces; nothing finds nothing", () => {
    const { sk, shop, owner } = setup();
    const item = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
    });
    expect(sk.byLabel(" e000001 ")?.id).toBe(item.id);
    expect(sk.byLabel("E9")).toBeNull();
    expect(sk.byLabel("  ")).toBeNull();
    expect(sk.byLabel(7 as never)).toBeNull();
    expect(sk.get(item.id)).toMatchObject({
      id: item.id,
      history: [expect.objectContaining({ kind: "intake" })],
      notices: [],
      periods: [],
    });
    expect(sk.get("0193a3c4-7e21-7a3b-9c4d-0000000000ff" as ItemId)).toBeNull();
  });

  test("filters by warehouse, owner, type, job, object, status and words, the newest first in pages", () => {
    const { sk, shop, owner } = setup();
    const store = world.warehouse("DPO");
    const other = world.account("Mehmet Öz");
    const a = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "tire_set",
      tire: tire("205/55 R16"),
      job: JOB,
    });
    world.advance(DAY);
    const b = sk.receive({
      warehouseId: store,
      accountId: other,
      type: "general",
      description: "Şişe ısıtıcı",
      asset: ASSET,
    });
    world.advance(DAY);
    const c = sk.receive({
      warehouseId: shop,
      accountId: owner,
      type: "general",
    });
    sk.release({ itemId: c.id, labelScan: c.labelCode });
    const ids = (query: Parameters<typeof sk.list>[0]) =>
      sk.list(query).rows.map((item) => item.id);
    expect(ids({})).toEqual([b.id, a.id]);
    expect(ids({ status: "all" })).toEqual([c.id, b.id, a.id]);
    expect(ids({ status: "closed" })).toEqual([c.id]);
    expect(ids({ status: "released" })).toEqual([c.id]);
    expect(ids({ warehouseId: store })).toEqual([b.id]);
    expect(ids({ accountId: owner, status: "all" })).toEqual([c.id, a.id]);
    expect(ids({ type: "tire_set" })).toEqual([a.id]);
    expect(ids({ job: JOB })).toEqual([a.id]);
    expect(ids({ asset: ASSET })).toEqual([b.id]);
    expect(ids({ search: "SISE" })).toEqual([b.id]);
    expect(ids({ search: "michelin 205" })).toEqual([a.id]);
    expect(ids({ search: "ısıtıcı yok" })).toEqual([]);
    expect(ids({ search: " - " })).toEqual([b.id, a.id]);
    // A search pages through the index from its newest entry down.
    const hits = sk.list({ status: "all", search: "e0", limit: 2 });
    expect(hits.rows.map((item) => item.id)).toEqual([c.id, b.id]);
    expect(hits.next).toMatch(/^\d+\|/);
    const rest = sk.list({
      status: "all",
      search: "e0",
      limit: 2,
      after: hits.next,
    });
    expect([rest.rows.map((item) => item.id), rest.next]).toEqual([
      [a.id],
      null,
    ]);
    expect(why(() => sk.list({ search: "e0", after: `x|${a.id}` }))).toEqual([
      "INVALID",
      "after",
    ]);
    const first = sk.list({ status: "all", limit: 2 });
    expect(first.rows.map((item) => item.id)).toEqual([c.id, b.id]);
    const second = sk.list({ status: "all", limit: 2, after: first.next });
    expect([second.rows.map((item) => item.id), second.next]).toEqual([
      [a.id],
      null,
    ]);
  });

  test("refuses a wrong status, page size or cursor", () => {
    const { sk } = setup();
    expect(why(() => sk.list({ status: "lost" as never }))).toEqual([
      "INVALID",
      "status",
    ]);
    for (const limit of [0, 501, 1.5])
      expect(why(() => sk.list({ limit }))).toEqual(["INVALID", "limit"]);
    for (const after of [
      "x",
      "2026-11-13T09:00:00.000Z|x",
      "a|0193a3c4-7e21-7a3b-9c4d-0000000000ff",
      5 as never,
    ])
      expect(why(() => sk.list({ after }))).toEqual(["INVALID", "after"]);
  });
});
