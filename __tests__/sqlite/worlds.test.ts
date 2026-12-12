import { describe, expect, test } from "vitest";

import { isSafekeepingError } from "../../lib";
import type { Item } from "../../lib";
import { safekeepingInvariants } from "../../lib/testing";
import { DAY, openWorld } from "../support/db";

// Random worlds: a seeded run of intakes, placements, moves, take-outs, ready marks, hand-backs
// (right and wrong labels), cancellations and periods. After every step the module's invariants
// hold, a refusal writes nothing, a bin holds at most one item, and a rebuild from the ledger
// gives the same positions.

const random = (seed: number) => {
  let state = seed >>> 0;
  return (): number => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
};

const JOB = {
  type: "workorder.work_order",
  id: "0193a3c4-7e21-7a3b-9c4d-000000000001",
};

describe("random worlds", () => {
  test("24 seeded worlds keep every promise after every step", () => {
    for (let seed = 1; seed <= 24; seed += 1) {
      const next = random(seed);
      const pick = <T>(list: readonly T[]): T =>
        list[Math.floor(next() * list.length)]!;
      const world = openWorld();
      const { sk, db } = world;
      const shop = world.warehouse("ATL");
      const owner = world.account("Ali Veli", "0532 111 22 33");
      const shelf = world.bin(shop, "R1");
      const bins = Array.from({ length: 6 }, (_, index) =>
        world.bin(shop, `R1-0${String(index)}`, { parentId: shelf })
      );
      const items: Item[] = [];
      const lines = () =>
        (
          db.prepare("SELECT count(*) AS n FROM safekeeping_custody").get() as {
            n: number;
          }
        ).n;
      for (let step = 0; step < 40; step += 1) {
        world.advance(Math.floor(next() * DAY));
        const open = items
          .map((item) => sk.get(item.id)!)
          .filter((item) => item.closedAt === null);
        const item = open.length === 0 ? null : pick(open);
        const before = lines();
        try {
          const action = Math.floor(next() * 8);
          if (action === 0 || item === null)
            items.push(
              sk.receive({
                warehouseId: shop,
                accountId: owner,
                type: next() < 0.5 ? "general" : "tire_set",
                ...(next() < 0.5 ? { job: JOB } : {}),
                ...(next() < 0.5 ? {} : { tire: null }),
              } as never)
            );
          else if (action === 1)
            sk.place({ itemId: item.id, binId: pick(bins) });
          else if (action === 2)
            sk.takeOut({ itemId: item.id, reason: "Atölye" });
          else if (action === 3) sk.markReady({ itemId: item.id });
          else if (action === 4)
            sk.release({
              itemId: item.id,
              labelScan: next() < 0.7 ? item.labelCode : pick(items).labelCode,
            });
          else if (action === 5)
            sk.cancel({ itemId: item.id, reason: "Yanlış kayıt" });
          else if (action === 6)
            sk.savePeriod({
              id: null,
              itemId: item.id,
              startsOn: "2026-11-01",
              endsOn: "2026-11-20",
            });
          else if (open.some((each) => each.job !== null))
            sk.releaseByScan({ job: JOB, labelScan: item.labelCode });
        } catch (error) {
          if (!isSafekeepingError(error)) throw error;
          expect(lines(), `seed ${String(seed)} step ${String(step)}`).toBe(
            before
          );
        }
        expect(
          safekeepingInvariants(db),
          `seed ${String(seed)} step ${String(step)}`
        ).toEqual([]);
      }
      const positions = () =>
        db.prepare("SELECT * FROM safekeeping_position ORDER BY item_id").all();
      const kept = positions();
      sk.rebuild();
      expect(positions()).toEqual(kept);
      expect(sk.occupancy(shop).occupied).toBe(
        items.filter((item) => sk.get(item.id)!.status === "stored").length
      );
      world.close();
    }
  }, 60_000);
});
