import type { Id } from "@handijitcom/data";

// The ids of the module's records: UUIDv7 text (data contract §2.3), branded with the record
// type (`<short name>.<entity>`, catalog §2.6) so one cannot be passed for another. The brand
// lives only in the type checker. An account's id comes from @handijitcom/domain-party, a bin's and a
// warehouse's from @handijitcom/domain-stock.

/** A safekeeping record: one customer's goods kept by the business (`safekeeping_item`). */
type ItemId = Id<"safekeeping.item">;
/** One line of the intake and hand-back ledger (`safekeeping_custody`). */
type CustodyId = Id<"safekeeping.custody">;
/** One line of the immutable notice log of an uncollected item (`safekeeping_notice`). */
type NoticeId = Id<"safekeeping.notice">;
/** A seasonal storage period of an item (`safekeeping_period`). */
type PeriodId = Id<"safekeeping.period">;

export type { CustodyId, ItemId, NoticeId, PeriodId };
