import { expect, test } from "vitest";

import { openWorld } from "../support/db";

test("many items indexed again and taken out, without a rowid Node cannot report", () => {
  // Regression: a row taken out of the index left the connection's last rowid past 2^53, and
  // Node 26 threw "Value is too large to be represented as a JavaScript number".
  const world = openWorld();
  const { sk } = world;
  const warehouseId = world.warehouse("ATL");
  const accountId = world.account("Ali Veli");
  const ITEMS = 200;
  const ids = Array.from(
    { length: ITEMS },
    () => sk.receive({ warehouseId, accountId, type: "general", job: null }).id
  );
  for (const id of ids) expect(sk.rebuild([id])).toBe(1);
  expect(sk.rebuild()).toBe(ITEMS);
  expect(
    world.db.prepare("SELECT rowid FROM safekeeping_item_fts").all()
  ).toHaveLength(ITEMS);
  // Removed elsewhere (a sync's apply): each leaves the index at its own rebuild.
  world.db
    .prepare(
      "UPDATE safekeeping_item SET deleted_at = ?, version = version + 1"
    )
    .run(world.now());
  for (const id of ids) expect(sk.rebuild([id])).toBe(1);
  expect(
    world.db.prepare("SELECT rowid FROM safekeeping_item_fts").all()
  ).toEqual([]);
  world.close();
});
