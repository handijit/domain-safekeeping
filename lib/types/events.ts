import type { CustodyId, ItemId, NoticeId, PeriodId } from "./ids";
import type { CustodyKind, RecordRef } from "./model";

/**
 * What the module tells the program inside each write's transaction (`@handijitcom/engine-kit`'s
 * event hooks): the engine follows a job's goods, a message trigger fires, a dashboard refreshes.
 * A hook that throws undoes the whole write.
 */
type SafekeepingEvent =
  /** A custody line was written: an intake, a placement, a take-out, ready, a hand-back. */
  | {
      readonly type: "safekeeping.custody.recorded";
      readonly itemId: ItemId;
      readonly custodyId: CustodyId;
      readonly kind: CustodyKind;
      readonly job: RecordRef | null;
    }
  /** An item's own columns changed. */
  | {
      readonly type: "safekeeping.item.changed";
      readonly itemId: ItemId;
      readonly job: RecordRef | null;
    }
  /** An intake was deleted with its storage periods. */
  | {
      readonly type: "safekeeping.item.removed";
      readonly itemId: ItemId;
      readonly job: RecordRef | null;
    }
  /** A notice was logged. */
  | {
      readonly type: "safekeeping.notice.recorded";
      readonly itemId: ItemId;
      readonly noticeId: NoticeId;
    }
  /** A storage period was added, changed, linked to its charge or removed. */
  | {
      readonly type: "safekeeping.period.changed";
      readonly itemId: ItemId;
      readonly periodId: PeriodId;
    };

/** The type names of `SafekeepingEvent`. */
type SafekeepingEventType = SafekeepingEvent["type"];

export type { SafekeepingEvent, SafekeepingEventType };
