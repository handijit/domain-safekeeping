import type { DataContext } from "@handijitcom/data/sqlite";
import type { ContactId } from "@handijitcom/domain-party";
import type {
  LocationId,
  StockEvent,
  WarehouseId,
} from "@handijitcom/domain-stock";

import { LIMITS } from "@handijitcom/domain-safekeeping";
import type {
  Bin,
  BinGrid,
  CancelInput,
  CustodyEvent,
  EndingPeriodRow,
  EndingQuery,
  ExchangeInput,
  ExchangeResult,
  FlowQuery,
  FlowWeek,
  Item,
  ItemDetail,
  ItemId,
  ItemPatch,
  ItemQuery,
  LabelCheck,
  Notice,
  NoticeDueRow,
  NoticeInput,
  NoticeLogQuery,
  NoticeLogRow,
  NoticesDueQuery,
  NotifyDueInput,
  NotifyDueResult,
  Occupancy,
  Page,
  Period,
  PeriodId,
  PeriodInput,
  PlaceByScanInput,
  PlaceInput,
  ReadyInput,
  ReceiveInput,
  RecordRef,
  ReleaseByScanInput,
  ReleaseInput,
  RemoveInput,
  ShelfOccupancy,
  SuggestQuery,
  TakeOutInput,
  UncollectedQuery,
  UncollectedRow,
  UndoReleaseInput,
} from "@handijitcom/domain-safekeeping";

import {
  binContents,
  binGrid,
  occupancy,
  resolveBin,
  shelves,
  suggestBins,
} from "./bins";
import { makeInternals } from "./context";
import type { SafekeepingServiceOptions } from "./context";
import {
  cancel,
  checkLabel,
  exchange,
  history,
  markReady,
  place,
  placeByScan,
  release,
  releaseByScan,
  swapBins,
  takeOut,
  undoRelease,
} from "./custody";
import { rebuildPositions } from "./derived";
import { byLabel, list, receive, remove, update } from "./items";
import {
  assertNoneOpen,
  contactInUse,
  endingPeriods,
  jobCloseCheck,
  noticeLog,
  noticesDue,
  notifyDue,
  onStockEvent,
  openFor,
  openForAsset,
  pickList,
  uncollected,
  weeklyFlow,
} from "./queries";
import {
  linkCharge,
  notices,
  periods,
  recordNotice,
  removePeriod,
  savePeriod,
} from "./records";
import { createSubjectMover } from "./subject-move";
import type { SubjectMover } from "./subject-move";

/** The module's service face over one company file. */
type SafekeepingService = {
  /** An intake: the record, its intake line and, with `binId`, its placement. */
  receive: (input: ReceiveInput) => Item;
  /** Changes an open item's own columns under its version. */
  update: (patch: ItemPatch) => Item;
  /** An item with its ledger, notices and periods, or null. */
  get: (itemId: ItemId) => ItemDetail | null;
  list: (query?: ItemQuery) => Page<Item>;
  /** The item a scanned label names (the global search), or null. */
  byLabel: (scan: string) => Item | null;
  history: (itemId: ItemId) => CustodyEvent[];
  /** Into a bin chosen on screen (also a move); `BIN_OCCUPIED` when it holds another item. */
  place: (input: PlaceInput) => Item;
  /** The bin's label scanned first, then the item's. */
  placeByScan: (input: PlaceByScanInput) => Item;
  takeOut: (input: TakeOutInput) => Item;
  markReady: (input: ReadyInput) => Item;
  /** The hand-back: the label must match (`LABEL_MISMATCH`) or an override names why not. */
  release: (input: ReleaseInput) => Item;
  /** The hand-back at a job's delivery: the scanned label must be one of the job's open items. */
  releaseByScan: (input: ReleaseByScanInput) => Item;
  /** A hand-back taken back: open again, in its old bin when that is free, else out of the bins. */
  undoRelease: (input: UndoReleaseInput) => Item;
  /** A season change: one item handed over, the goods received put in its bin, in one write. */
  exchange: (input: ExchangeInput) => ExchangeResult;
  /** Two stored items of a warehouse change bins. */
  swapBins: (itemId: ItemId, otherItemId: ItemId) => [Item, Item];
  cancel: (input: CancelInput) => Item;
  /** Deletes an intake with its periods, whatever its status; answers it as it was. */
  remove: (input: RemoveInput) => Item;
  /** What a scanned label says before the hand-back is confirmed (the screen's red or green). */
  checkLabel: (itemId: ItemId, scan: string) => LabelCheck;
  resolveBin: (warehouseId: WarehouseId, scan: string) => Bin | null;
  suggestBins: (query: SuggestQuery) => Bin[];
  binContents: (binId: LocationId) => Item | null;
  occupancy: (
    warehouseId: WarehouseId,
    within?: LocationId | null
  ) => Occupancy;
  /** The occupancy grid of a warehouse or a block: each bin with the item it holds. */
  binGrid: (warehouseId: WarehouseId, within?: LocationId | null) => BinGrid;
  shelves: (warehouseId: WarehouseId) => ShelfOccupancy[];
  /** Intakes and hand-backs per week between two days. */
  weeklyFlow: (query: FlowQuery) => FlowWeek[];
  /** Items to bring out, in pick order. */
  pickList: (itemIds: readonly ItemId[]) => Item[];
  recordNotice: (input: NoticeInput) => Notice;
  notices: (itemId: ItemId) => Notice[];
  noticeLog: (query?: NoticeLogQuery) => NoticeLogRow[];
  savePeriod: (input: PeriodInput) => Period;
  removePeriod: (id: PeriodId, version: number) => Period;
  linkCharge: (
    id: PeriodId,
    version: number,
    charge: RecordRef | null
  ) => Period;
  periods: (itemId: ItemId) => Period[];
  endingPeriods: (query: EndingQuery) => EndingPeriodRow[];
  uncollected: (query?: UncollectedQuery) => Page<UncollectedRow>;
  /** The items the notice schedule tells now (default steps 7, 15, 30 days). */
  noticesDue: (query?: NoticesDueQuery) => Page<NoticeDueRow>;
  /** A run of the notice schedule: sends through `send`, logs each notice with its step. */
  notifyDue: (input: NotifyDueInput) => NotifyDueResult;
  /** A job's open items. */
  openFor: (job: RecordRef) => Item[];
  /** An object's open items (the tyre sets of a car), the oldest first. */
  openForAsset: (asset: RecordRef) => Item[];
  /** True, or the sentence that keeps the job from closing. */
  jobCloseCheck: (job: RecordRef) => true | string;
  /** Refuses with `OPEN_SAFEKEEPING` while the job has open items. */
  assertNoneOpen: (job: RecordRef) => void;
  /** For `@handijitcom/domain-party`'s `isContactInUse`. */
  contactInUse: (contactId: ContactId) => string | null;
  /** For `@handijitcom/domain-stock`'s `onEvent`: refuses removing an occupied location. */
  onStockEvent: (event: StockEvent) => void;
  /** Rebuilds the derived positions of some items, or of all (after a sync's apply). */
  rebuild: (itemIds?: readonly ItemId[]) => number;
};

const assertLabels = (options: SafekeepingServiceOptions): void => {
  const prefix = options.labels?.prefix ?? "E";
  const width = options.labels?.width ?? 6;
  if (
    typeof prefix !== "string" ||
    prefix.length > LIMITS.labelPrefix ||
    !/^[\x21-\x7e]*$/.test(prefix)
  )
    throw new TypeError(
      "createSafekeepingService: labels.prefix is up to 8 printable ASCII characters without spaces"
    );
  if (
    !Number.isSafeInteger(width) ||
    width < LIMITS.labelWidth.min ||
    width > LIMITS.labelWidth.max
  )
    throw new TypeError(
      "createSafekeepingService: labels.width is a whole number from 1 to 12"
    );
  for (const type of options.types ?? [])
    if (typeof type !== "string" || !/^[a-z][a-z0-9_]{0,39}$/.test(type))
      throw new TypeError(
        `createSafekeepingService: ${JSON.stringify(type)} is not an item type (lower-case letters, digits and _)`
      );
};

/**
 * The module's service over the host's data context: every write in one transaction of the
 * file (the host's, or data's savepoints), journaled through `@handijitcom/data`'s stores. Needs
 * `migrateDataTables`, `migratePartySchema`, `migrateProductSchema`, `migrateStockSchema` and
 * `migrateSafekeepingSchema` done.
 */
const createSafekeepingService = (
  data: DataContext,
  options: SafekeepingServiceOptions = {}
): SafekeepingService & SubjectMover => {
  assertLabels(options);
  const internals = makeInternals(data, options);
  return {
    ...createSubjectMover(data),
    receive: (input) => receive(internals, input),
    update: (patch) => update(internals, patch),
    get: (itemId) => {
      const item = internals.findItem(itemId);
      return item === undefined
        ? null
        : {
            ...item,
            history: history(internals, item.id),
            notices: notices(internals, item.id),
            periods: periods(internals, item.id),
          };
    },
    list: (query) => list(internals, query),
    byLabel: (scan) => byLabel(internals, scan),
    history: (itemId) => history(internals, itemId),
    place: (input) => place(internals, input),
    placeByScan: (input) => placeByScan(internals, input),
    takeOut: (input) => takeOut(internals, input),
    markReady: (input) => markReady(internals, input),
    release: (input) => release(internals, input),
    releaseByScan: (input) => releaseByScan(internals, input),
    undoRelease: (input) => undoRelease(internals, input),
    exchange: (input) => exchange(internals, input),
    swapBins: (itemId, otherItemId) => swapBins(internals, itemId, otherItemId),
    cancel: (input) => cancel(internals, input),
    remove: (input) => remove(internals, input),
    checkLabel: (itemId, scan) => checkLabel(internals, itemId, scan),
    resolveBin: (warehouseId, scan) => resolveBin(internals, warehouseId, scan),
    suggestBins: (query) => suggestBins(internals, query),
    binContents: (binId) => binContents(internals, binId),
    occupancy: (warehouseId, within) =>
      occupancy(internals, warehouseId, within ?? null),
    binGrid: (warehouseId, within) =>
      binGrid(internals, warehouseId, within ?? null),
    shelves: (warehouseId) => shelves(internals, warehouseId),
    weeklyFlow: (query) => weeklyFlow(internals, query),
    pickList: (itemIds) => pickList(internals, itemIds),
    recordNotice: (input) => recordNotice(internals, input),
    notices: (itemId) => notices(internals, itemId),
    noticeLog: (query) => noticeLog(internals, query),
    savePeriod: (input) => savePeriod(internals, input),
    removePeriod: (id, version) => removePeriod(internals, id, version),
    linkCharge: (id, version, charge) =>
      linkCharge(internals, id, version, charge),
    periods: (itemId) => periods(internals, itemId),
    endingPeriods: (query) => endingPeriods(internals, query),
    uncollected: (query) => uncollected(internals, query),
    noticesDue: (query) => noticesDue(internals, query),
    notifyDue: (input) => notifyDue(internals, input),
    openFor: (job) => openFor(internals, job),
    openForAsset: (asset) => openForAsset(internals, asset),
    jobCloseCheck: (job) => jobCloseCheck(internals, job),
    assertNoneOpen: (job) => assertNoneOpen(internals, job),
    contactInUse: (contactId) => contactInUse(internals, contactId),
    onStockEvent: (event) => onStockEvent(internals, event),
    rebuild: (itemIds) => rebuildPositions(internals, itemIds),
  };
};

export { createSafekeepingService };
export type { SafekeepingService };
