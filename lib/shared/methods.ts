// The service's methods as `@handijitcom/data`'s service bridge lists them: one list gives the
// page's client (`createServiceClient`) and main's dispatcher (`createServiceDispatcher`), and
// `SAFEKEEPING_WRITES` are the ones a read-only installation refuses (PLAN §8.6).

/**
 * Every method a screen may call across the bridge. `notifyDue` is not one: the program's
 * scheduler calls it in the data process with its sending function.
 */
const SAFEKEEPING_METHODS = [
  "receive",
  "update",
  "get",
  "list",
  "byLabel",
  "history",
  "place",
  "placeByScan",
  "takeOut",
  "markReady",
  "release",
  "releaseByScan",
  "undoRelease",
  "exchange",
  "swapBins",
  "cancel",
  "remove",
  "checkLabel",
  "resolveBin",
  "suggestBins",
  "binContents",
  "occupancy",
  "binGrid",
  "shelves",
  "weeklyFlow",
  "pickList",
  "recordNotice",
  "notices",
  "noticeLog",
  "savePeriod",
  "removePeriod",
  "linkCharge",
  "periods",
  "endingPeriods",
  "uncollected",
  "noticesDue",
  "openFor",
  "openForAsset",
  "jobCloseCheck",
] as const;

/** The methods that write. */
const SAFEKEEPING_WRITES = [
  "receive",
  "update",
  "place",
  "placeByScan",
  "takeOut",
  "markReady",
  "release",
  "releaseByScan",
  "undoRelease",
  "exchange",
  "swapBins",
  "cancel",
  "remove",
  "recordNotice",
  "savePeriod",
  "removePeriod",
  "linkCharge",
] as const satisfies readonly (typeof SAFEKEEPING_METHODS)[number][];

/** A method's name. */
type SafekeepingMethod = (typeof SAFEKEEPING_METHODS)[number];

export { SAFEKEEPING_METHODS, SAFEKEEPING_WRITES };
export type { SafekeepingMethod };
