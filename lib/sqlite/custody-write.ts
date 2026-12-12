import type {
  CustodyKind,
  Item,
  Verification,
} from "@handijitcom/domain-safekeeping";

import type { Internals } from "./context";
import { refreshPosition } from "./derived";

/** A custody line to add. */
type CustodyLine = {
  kind: CustodyKind;
  at: string;
  binId?: string | null;
  scannedBin?: string;
  scannedLabel?: string;
  verification?: Verification;
  handedTo?: string;
  reason?: string;
  note?: string;
};

/** The moment of an item's last custody line: no new line may be dated before it. */
const lastLineAt = (internals: Internals, itemId: string): string | null =>
  internals.get<{ at: string | null }>(
    "SELECT max(occurred_at) AS at FROM safekeeping_custody WHERE item_id = ?",
    itemId
  )!.at;

/**
 * Adds a custody line, then the item's position in the same transaction, then tells the
 * program. Answers the line's id.
 */
const writeCustody = (
  internals: Internals,
  item: Pick<Item, "id" | "job">,
  line: CustodyLine
): string => {
  const row = internals.stores.custody.insert({
    item_id: item.id,
    kind: line.kind,
    occurred_at: line.at,
    bin_location_id: line.binId ?? null,
    scanned_bin: line.scannedBin ?? "",
    scanned_label: line.scannedLabel ?? "",
    verification: line.verification ?? "none",
    handed_to: line.handedTo ?? "",
    reason: line.reason ?? "",
    note: line.note ?? "",
  });
  refreshPosition(internals, item.id);
  internals.emit({
    type: "safekeeping.custody.recorded",
    itemId: item.id,
    custodyId: row.id as never,
    kind: line.kind,
    job: item.job,
  });
  return row.id as string;
};

export { lastLineAt, writeCustody };
export type { CustodyLine };
