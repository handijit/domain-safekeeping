import type { Qty4 } from "@handijitcom/decimal";
import type { AccountId } from "@handijitcom/domain-party";
import type { LocationId, WarehouseId } from "@handijitcom/domain-stock";

import type { ItemId, PeriodId } from "./ids";
import type {
  BinFit,
  ItemStatus,
  NoticeChannel,
  NoticeDueRow,
  NoticeStep,
  RecordRef,
  TireSeason,
  ZoneRule,
} from "./model";

/** A tyre set's columns to write. */
type TireInput = {
  size: string;
  brand?: string;
  season?: TireSeason | null;
  /** Four digits WWYY from the DOT marking, or `''`. */
  weekCode?: string;
  /** Millimetres as `Qty4`, 0 to 30 mm, or null. */
  treadDepth?: Qty4 | null;
  withRim?: boolean;
  loadIndex?: string;
};

/** An intake: the goods, their owner and where they are kept. */
type ReceiveInput = {
  warehouseId: WarehouseId;
  accountId: AccountId;
  type: string;
  /** A label of the program's (a pre-printed roll); else the next of the label series. */
  labelCode?: string | null;
  description?: string;
  pieceCount?: number;
  job?: RecordRef | null;
  asset?: RecordRef | null;
  /** Required for `tire_set`, refused for any other type. */
  tire?: TireInput | null;
  note?: string;
  /** When it was received (an import of a running list); default now, never in the future. */
  at?: string;
  /** Put it in this bin at once (an import); a counter places it by scanning instead. */
  binId?: LocationId | null;
  /** The company's day it is planned to leave, or null. */
  plannedOutOn?: string | null;
  /** The questions answered with yes (`details.accept` of the refusal): `same_asset`. */
  accept?: readonly string[];
};

/** Changes to an item's own columns, under its `version` (the optimistic lock, required). */
type ItemPatch = {
  id: ItemId;
  version: number;
  accountId?: AccountId;
  description?: string;
  pieceCount?: number;
  job?: RecordRef | null;
  asset?: RecordRef | null;
  /** The whole tyre set again (a `tire_set` only). */
  tire?: TireInput;
  note?: string;
  plannedOutOn?: string | null;
};

/** A placement chosen on screen (the suggested bin), without scanning. */
type PlaceInput = {
  itemId: ItemId;
  binId: LocationId;
  at?: string;
  note?: string;
};

/** A placement by scanning the bin's label first, then the item's. */
type PlaceByScanInput = {
  warehouseId: WarehouseId;
  binScan: string;
  labelScan: string;
  at?: string;
  note?: string;
};

/** The item leaves its bin but stays with the business (workshop, outside repairer). */
type TakeOutInput = {
  itemId: ItemId;
  reason: string;
  at?: string;
  note?: string;
};

/** The item is ready to be collected: its waiting starts. */
type ReadyInput = { itemId: ItemId; at?: string };

/**
 * A hand-back: the item's label scanned (`labelScan`), or, when the label is lost, an override
 * with its reason (the engine's permission decides who may).
 */
type ReleaseInput = {
  itemId: ItemId;
  labelScan?: string;
  override?: { reason: string };
  /** Who collected it. */
  handedTo?: string;
  at?: string;
  note?: string;
};

/**
 * A hand-back at a job's delivery: the label scanned is matched among the job's open items
 * (`labelMismatch` when it is none of them, and nothing is written).
 */
type ReleaseByScanInput = {
  job: RecordRef;
  labelScan: string;
  handedTo?: string;
  at?: string;
  note?: string;
};

/** The cancellation of an intake made by mistake. */
type CancelInput = { itemId: ItemId; reason?: string; at?: string };

/** A hand-back taken back: into `binId`, else the bin it left when that is still free. */
type UndoReleaseInput = {
  itemId: ItemId;
  binId?: LocationId | null;
  note?: string;
};

/** An intake deleted altogether, under its `version`. */
type RemoveInput = { itemId: ItemId; version: number; reason?: string };

/** A season change: the kept item is handed over and the one received takes its bin. */
type ExchangeInput = {
  /** The item handed over. */
  itemId: ItemId;
  handedTo?: string;
  /** What is received; without a `binId` it goes where the other lay. */
  incoming: ReceiveInput;
  /** The moment of both; default now. */
  at?: string;
};

/** A notice sent to the owner of a waiting item. */
type NoticeInput = {
  itemId: ItemId;
  channel: NoticeChannel;
  /**
   * Who it went to: a Turkish phone for `sms`, `whatsapp` and `phone` (kept in E.164), an
   * e-mail address for `email`, anything for the others; `''` when not given.
   */
  recipient?: string;
  body: string;
  /** When it went out; default now, never in the future. */
  sentAt?: string;
  message?: RecordRef | null;
  note?: string;
  /** The schedule's step it answers (one notice per step of a stint of waiting). */
  step?: NoticeStep | null;
};

/** A storage period to add (`id: null`) or change (`id` and its `version`, required). */
type PeriodInput = {
  id: PeriodId | null;
  version?: number;
  itemId: ItemId;
  startsOn: string;
  endsOn: string;
  seasonLabel?: string;
  charge?: RecordRef | null;
  note?: string;
};

/** A list of items: filters, then a page by the newest first. */
type ItemQuery = {
  warehouseId?: WarehouseId;
  /** `open` (default), `closed`, `all` or one status. */
  status?: "open" | "closed" | "all" | ItemStatus;
  accountId?: AccountId;
  job?: RecordRef;
  asset?: RecordRef;
  type?: string;
  /** Only items stored in a bin under this location (a block, a shelf). */
  within?: LocationId;
  /** Only open items already waiting for their owners (uncollected). */
  waiting?: boolean;
  /** Words matched at the start of words of the label, description, tyre size and brand. */
  search?: string;
  limit?: number;
  after?: string | null;
};

/** Where to look for a free bin. */
type SuggestQuery = {
  warehouseId: WarehouseId;
  /** Only bins under this location (a block, a shelf). */
  within?: LocationId | null;
  /** Only bins of these zones (a program maps a tyre size or a rim to its zones). */
  zones?: readonly string[];
  /** The item to place: its last bin comes first when it is still free and fits. */
  itemId?: ItemId;
  /** What the bin must suit, for `zoneRules`; the item's own (`itemId`) when not given. */
  fit?: BinFit;
  /**
   * The program's rules from an item to zones (`zonesFor`): without `zones`, the first rule
   * that suits `fit` names the zones; when none does, every zone is open.
   */
  zoneRules?: readonly ZoneRule[];
  limit?: number;
};

/** Items waiting for their owners. */
type UncollectedQuery = {
  warehouseId?: WarehouseId;
  /** Only those waiting at least this many days. Default 0. */
  minDays?: number;
  /** The notice interval in days, for `noticeDue`; none when not given. */
  everyDays?: number;
  /** The notice schedule's steps in days, for `dueStep` and `noticeDue` (not with `everyDays`). */
  steps?: readonly number[];
  /** The company's day to count from; default today. */
  today?: string;
  limit?: number;
  after?: string | null;
};

/** The items whose owners the notice schedule tells now. */
type NoticesDueQuery = {
  /** The run's moment; default now. Its company day counts the waiting. */
  at?: string;
  /** The steps in days, ascending; default `DEFAULT_NOTICE_STEPS` (7, 15, 30). */
  steps?: readonly number[];
  warehouseId?: WarehouseId;
  limit?: number;
  after?: string | null;
};

/** What a program sends for one item of the schedule (it sends it; the module logs it). */
type NoticeSend = {
  channel: NoticeChannel;
  recipient?: string;
  body: string;
  message?: RecordRef | null;
  note?: string;
};

/** A run of the notice schedule: each due item's notice sent by `send`, then logged. */
type NotifyDueInput = Omit<NoticesDueQuery, "limit" | "after"> & {
  /** Tells one item's owner in the program's own way and says what went out; null skips the item. */
  send: (row: NoticeDueRow) => NoticeSend | null;
};

/** The weekly intake and hand-back report of a warehouse between two days (inclusive). */
type FlowQuery = { warehouseId: WarehouseId; from: string; to: string };

/** Storage periods ending between two days (inclusive). */
type EndingQuery = {
  from: string;
  to: string;
  warehouseId?: WarehouseId;
  /** Include items already handed back. Default false. */
  includeClosed?: boolean;
  limit?: number;
};

/** The notice log report. */
type NoticeLogQuery = {
  warehouseId?: WarehouseId;
  itemId?: ItemId;
  /** Instants, inclusive. */
  from?: string;
  to?: string;
};

export type {
  CancelInput,
  EndingQuery,
  ExchangeInput,
  FlowQuery,
  ItemPatch,
  ItemQuery,
  NoticeInput,
  NoticeLogQuery,
  NoticesDueQuery,
  NoticeSend,
  NotifyDueInput,
  PeriodInput,
  PlaceByScanInput,
  PlaceInput,
  ReadyInput,
  ReceiveInput,
  ReleaseByScanInput,
  ReleaseInput,
  RemoveInput,
  SuggestQuery,
  TakeOutInput,
  TireInput,
  UncollectedQuery,
  UndoReleaseInput,
};
