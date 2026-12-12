import { foldCustody, waitingSinceOf } from "@handijitcom/domain-safekeeping";
import type { CustodyKind } from "@handijitcom/domain-safekeeping";

import type { Internals } from "./context";
import { clearIndex, indexItem } from "./search";

/** An item's custody lines in ledger order, as the fold reads them. */
const linesOf = (internals: Internals, itemId: string) =>
  internals
    .all<{
      kind: CustodyKind;
      occurred_at: string;
      bin_location_id: string | null;
    }>(
      `SELECT kind, occurred_at, bin_location_id FROM safekeeping_custody
       WHERE item_id = ? ORDER BY occurred_at, created_at, id`,
      itemId
    )
    .map((line) => ({
      kind: line.kind,
      occurredAt: line.occurred_at,
      binId: line.bin_location_id,
    }));

/**
 * Writes an item's position from its custody lines and live periods (or drops it for an item
 * without lines, or a removed one): what every write calls in its own transaction and what a
 * rebuild calls for each item.
 */
const refreshPosition = (internals: Internals, itemId: string): void => {
  const item = internals.get<{ warehouse_id: string }>(
    "SELECT warehouse_id FROM safekeeping_item WHERE id = ? AND deleted_at IS NULL",
    itemId
  );
  const position =
    item === undefined ? null : foldCustody(linesOf(internals, itemId));
  if (item === undefined || position === null) {
    internals.run("DELETE FROM safekeeping_position WHERE item_id = ?", itemId);
    return;
  }
  const periodEndOn = internals.get<{ ends_on: string | null }>(
    "SELECT max(ends_on) AS ends_on FROM safekeeping_period WHERE item_id = ? AND deleted_at IS NULL",
    itemId
  )!.ends_on;
  const readyOn =
    position.readyAt === null ? null : internals.dayOf(position.readyAt);
  internals.run(
    `INSERT INTO safekeeping_position (item_id, warehouse_id, status, bin_location_id, status_at,
       received_at, ready_on, period_end_on, waiting_since, closed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (item_id) DO UPDATE SET warehouse_id = excluded.warehouse_id,
       status = excluded.status, bin_location_id = excluded.bin_location_id,
       status_at = excluded.status_at, received_at = excluded.received_at,
       ready_on = excluded.ready_on, period_end_on = excluded.period_end_on,
       waiting_since = excluded.waiting_since, closed_at = excluded.closed_at`,
    itemId,
    item.warehouse_id,
    position.status,
    position.binId,
    position.statusAt,
    position.receivedAt,
    readyOn,
    periodEndOn,
    waitingSinceOf(position.status, readyOn, periodEndOn),
    position.closedAt
  );
};

/**
 * Rebuilds the positions and the search index of the given items, or of every item (data
 * contract §11.6: a sync's apply step calls it for the items it touched; a restore, for all).
 * Answers how many items it went through.
 */
const rebuildPositions = (
  internals: Internals,
  itemIds?: readonly string[]
): number =>
  internals.data.transaction(() => {
    const ids =
      itemIds ??
      [
        // By creation, so the search index walks the items newest first again.
        ...internals.all<{ id: string }>(
          "SELECT id FROM safekeeping_item ORDER BY created_at, id"
        ),
        ...internals.all<{ id: string }>(
          "SELECT item_id AS id FROM safekeeping_position"
        ),
      ].map((row) => row.id);
    const unique = [...new Set(ids)];
    if (itemIds === undefined) clearIndex(internals);
    for (const id of unique) {
      refreshPosition(internals, id);
      indexItem(internals, id);
    }
    return unique.length;
  });

export { rebuildPositions, refreshPosition };
