import type { SqlConnection } from "@handijitcom/data/sqlite";

import { foldCustody } from "@handijitcom/domain-safekeeping";
import type { CustodyKind } from "@handijitcom/domain-safekeeping";

type Line = {
  item_id: string;
  kind: CustodyKind;
  occurred_at: string;
  bin_location_id: string | null;
};

type PositionRow = {
  item_id: string;
  warehouse_id: string;
  status: string;
  bin_location_id: string | null;
  status_at: string;
  received_at: string;
  closed_at: string | null;
};

/**
 * Every broken promise of the module in a file, with SQL of its own: an item without its
 * position or a position without its item, a position that its custody lines do not replay to,
 * an item whose first line is not its intake, a bin holding two items, a stored item in a bin
 * of another warehouse, a removed location or a location with children. An empty list is a
 * sound file; a program's tests run it after a scenario or a sync.
 */
const safekeepingInvariants = (db: SqlConnection): string[] => {
  const broken: string[] = [];
  const all = <T>(sql: string): T[] => db.prepare(sql).all() as T[];
  const lines = new Map<string, Line[]>();
  for (const line of all<Line>(
    "SELECT item_id, kind, occurred_at, bin_location_id FROM safekeeping_custody ORDER BY item_id, occurred_at, created_at, id"
  ))
    lines.set(line.item_id, [...(lines.get(line.item_id) ?? []), line]);
  const positions = new Map(
    all<PositionRow>(
      "SELECT item_id, warehouse_id, status, bin_location_id, status_at, received_at, closed_at FROM safekeeping_position"
    ).map((row) => [row.item_id, row])
  );
  const items = all<{ id: string; warehouse_id: string }>(
    "SELECT id, warehouse_id FROM safekeeping_item WHERE deleted_at IS NULL"
  );
  for (const item of items) {
    const own = lines.get(item.id) ?? [];
    const position = positions.get(item.id);
    positions.delete(item.id);
    if (own[0]?.kind !== "intake")
      broken.push(`${item.id}: the first custody line is not the intake`);
    const replay = foldCustody(
      own.map((line) => ({
        kind: line.kind,
        occurredAt: line.occurred_at,
        binId: line.bin_location_id,
      }))
    );
    if (position === undefined) {
      if (replay !== null) broken.push(`${item.id}: no position`);
      continue;
    }
    const expected = replay && {
      warehouse_id: item.warehouse_id,
      status: replay.status,
      bin_location_id: replay.binId,
      status_at: replay.statusAt,
      received_at: replay.receivedAt,
      closed_at: replay.closedAt,
    };
    const actual = {
      warehouse_id: position.warehouse_id,
      status: position.status,
      bin_location_id: position.bin_location_id,
      status_at: position.status_at,
      received_at: position.received_at,
      closed_at: position.closed_at,
    };
    if (JSON.stringify(expected) !== JSON.stringify(actual))
      broken.push(
        `${item.id}: the position ${JSON.stringify(actual)} is not what its custody lines replay to (${JSON.stringify(expected)})`
      );
  }
  for (const id of positions.keys())
    broken.push(`${id}: a position without a live item`);
  for (const row of all<{ bin: string; n: number }>(
    "SELECT bin_location_id AS bin, count(*) AS n FROM safekeeping_position WHERE status = 'stored' GROUP BY bin_location_id HAVING count(*) > 1"
  ))
    broken.push(`bin ${row.bin}: holds ${String(row.n)} items`);
  for (const row of all<{ item_id: string; problem: string }>(
    `SELECT p.item_id,
       CASE WHEN l.id IS NULL OR l.deleted_at IS NOT NULL THEN 'a removed location'
            WHEN l.warehouse_id <> p.warehouse_id THEN 'a bin of another warehouse'
            ELSE 'a location with children' END AS problem
     FROM safekeeping_position p LEFT JOIN stock_location l ON l.id = p.bin_location_id
     WHERE p.status = 'stored' AND (l.id IS NULL OR l.deleted_at IS NOT NULL
       OR l.warehouse_id <> p.warehouse_id
       OR EXISTS (SELECT 1 FROM stock_location c WHERE c.parent_id = l.id AND c.deleted_at IS NULL))`
  ))
    broken.push(`${row.item_id}: stored in ${row.problem}`);
  return broken;
};

export { safekeepingInvariants };
