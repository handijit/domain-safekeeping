// The module's closed lists and limits. Values are stored as they are written here (code
// identifiers in English); a program shows them through its own words.

/**
 * The built-in item types. `tire_set` (lastik takımı) carries the tyre columns (size, brand,
 * production week code, tread depth, rim, load index) and serves the tyre hotel; `general` is
 * any other good. A program adds its own types (`device`) through the service's `types` option.
 */
const BUILT_IN_TYPES = ["tire_set", "general"] as const;

/** The type whose items carry the tyre columns. */
const TIRE_TYPE = "tire_set";

/**
 * The days of waiting at which an uncollected item's owner is told by default (the service
 * engine's nightly `safekeeping.uncollected.scan`: 7, 15 and 30 days); a program's setting
 * replaces them.
 */
const DEFAULT_NOTICE_STEPS = [7, 15, 30] as const;

/** A tyre set's season. */
const TIRE_SEASONS = ["summer", "winter", "all_season"] as const;

/**
 * What a line of the custody ledger records: the intake, a placement into a bin (also a move
 * to another bin), a taking out of the bin while the item stays with the business (to the
 * workshop, to an outside repairer), the moment the item is ready to be collected, the
 * hand-back, and the cancellation of an intake made by mistake.
 */
const CUSTODY_KINDS = [
  "intake",
  "place",
  "take_out",
  "ready",
  "release",
  "cancel",
] as const;

/** Where an item stands, as its ledger tells it (`safekeeping_position`, derived). */
const ITEM_STATUSES = [
  "received",
  "stored",
  "out",
  "released",
  "cancelled",
] as const;

/** The statuses of an item still with the business. */
const OPEN_STATUSES = ["received", "stored", "out"] as const;

/** How a placement or a hand-back was confirmed. */
const VERIFICATIONS = ["none", "scan", "override"] as const;

/** How the business told the owner that an item is waiting. */
const NOTICE_CHANNELS = [
  "sms",
  "whatsapp",
  "email",
  "phone",
  "letter",
  "in_person",
  "other",
] as const;

/**
 * Why a scanned label is refused on hand-back (`labelMismatch`'s `details.problem`): nothing
 * was scanned, the code is no item's, or it is another item's.
 */
const LABEL_REFUSALS = ["empty", "unknown", "other_item"] as const;

/** Lengths and ranges the module holds every write to. */
const LIMITS = {
  /** A label code: printable ASCII without spaces, so every scanner and Code 128 reads it. */
  label: 40,
  labelPrefix: 8,
  labelWidth: { min: 1, max: 12 },
  type: 40,
  description: 500,
  note: 1000,
  reason: 500,
  handedTo: 120,
  pieces: 999,
  tireSize: 40,
  tireBrand: 60,
  loadIndex: 12,
  /** The deepest tread recorded: 30 mm (`Qty4`). */
  tread: 300_000,
  recipient: 200,
  body: 4000,
  seasonLabel: 60,
  zone: 40,
  /** Rows of one page of a list. */
  page: { default: 100, max: 500 },
  /** Bins one suggestion answers. */
  suggestions: { default: 1, max: 50 },
  /** Days an uncollected item may wait before it is listed, and a notice interval. */
  days: 3650,
  /** Notice steps one schedule may have. */
  noticeSteps: 10,
  /** Zone rules one suggestion may carry. */
  zoneRules: 100,
  /** Days one weekly intake and hand-back report may span (three years: two seasons and more). */
  flowDays: 1100,
  /** Items one pick list may hold. */
  pickList: 500,
} as const;

export {
  BUILT_IN_TYPES,
  CUSTODY_KINDS,
  DEFAULT_NOTICE_STEPS,
  ITEM_STATUSES,
  LABEL_REFUSALS,
  LIMITS,
  NOTICE_CHANNELS,
  OPEN_STATUSES,
  TIRE_SEASONS,
  TIRE_TYPE,
  VERIFICATIONS,
};
