import type { Qty4 } from "@handijitcom/decimal";
import type { AccountId } from "@handijitcom/domain-party";
import type { LocationId, WarehouseId } from "@handijitcom/domain-stock";

import type {
  CUSTODY_KINDS,
  ITEM_STATUSES,
  LABEL_REFUSALS,
  NOTICE_CHANNELS,
  TIRE_SEASONS,
  VERIFICATIONS,
} from "../shared/constants";
import type { CustodyId, ItemId, NoticeId, PeriodId } from "./ids";

type TireSeason = (typeof TIRE_SEASONS)[number];
type CustodyKind = (typeof CUSTODY_KINDS)[number];
type ItemStatus = (typeof ITEM_STATUSES)[number];
type Verification = (typeof VERIFICATIONS)[number];
type NoticeChannel = (typeof NOTICE_CHANNELS)[number];
type LabelRefusal = (typeof LABEL_REFUSALS)[number];

/**
 * A record of another package (ORTAK §2): its type (`<short name>.<entity>`:
 * `workorder.work_order`, `asset.object`, `workorder.line`) and its UUIDv7 id.
 */
type RecordRef = { readonly type: string; readonly id: string };

/** A tyre set's columns (`tire_set`). */
type TireDetails = {
  /** As written, spaces collapsed and in capitals: `205/55 R16`. */
  size: string;
  brand: string;
  season: TireSeason | null;
  /** The production week code of the DOT marking, four digits WWYY (`2324`), or `''`. */
  weekCode: string;
  /** The tread depth in millimetres (`Qty4`: 6,5 mm → `65000`), or null when not measured. */
  treadDepth: Qty4 | null;
  /** Whether the tyres are kept on their rims. */
  withRim: boolean;
  /** Load index and speed symbol as written (`91V`), or `''`. */
  loadIndex: string;
};

/** A bin as the module sees a location of `@handijitcom/domain-stock`'s tree. */
type Bin = {
  id: LocationId;
  warehouseId: WarehouseId;
  code: string;
  zone: string;
  parentId: LocationId | null;
  pickOrder: number;
  /** `active` or `passive` (`stock_location.status`). */
  status: string;
  /** A location without live children: only a leaf takes an item. */
  isLeaf: boolean;
};

/** Where an item lies: its bin's id, code and zone. */
type BinRef = { id: LocationId; code: string; zone: string };

/** A safekeeping record with where it stands. */
type Item = {
  id: ItemId;
  version: number;
  /** `tire_set`, `general` or a program's own type. */
  type: string;
  warehouseId: WarehouseId;
  /** The owner's account (`party_account` of `@handijitcom/domain-party`). */
  accountId: AccountId;
  /** The account's name as `@handijitcom/domain-party` keeps it (a display copy). */
  accountName: string;
  labelCode: string;
  description: string;
  pieceCount: number;
  /** The job it came with (`workorder.work_order`), or null. */
  job: RecordRef | null;
  /** The object it is (`asset.object`: a vehicle, a device), or null. */
  asset: RecordRef | null;
  /** The tyre columns of a `tire_set`, else null. */
  tire: TireDetails | null;
  note: string;
  /** The company's day it is planned to leave (planlanan çıkış), or null. */
  plannedOutOn: string | null;
  status: ItemStatus;
  /** The bin it lies in while `stored`, else null. */
  bin: BinRef | null;
  /** When its status last changed (ISO 8601 UTC). */
  statusAt: string;
  receivedAt: string;
  /** The company's day it was last marked ready to be collected, or null. */
  readyOn: string | null;
  /** The last day of its latest storage period, or null. */
  periodEndOn: string | null;
  /**
   * While open: the day it started waiting for its owner (the day it was ready, or the day
   * after its storage period ended, whichever is earlier), or null. Null once closed.
   */
  waitingSince: string | null;
  /** When it was handed back or cancelled, or null. */
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** One line of the custody ledger. */
type CustodyEvent = {
  id: CustodyId;
  itemId: ItemId;
  kind: CustodyKind;
  occurredAt: string;
  /** The bin of a placement, else null. */
  bin: BinRef | null;
  /** What was scanned for the bin and the label, `''` when nothing was. */
  scannedBin: string;
  scannedLabel: string;
  verification: Verification;
  /** Who collected it, on a hand-back. */
  handedTo: string;
  /** Why: a take-out, an override, a cancellation. */
  reason: string;
  note: string;
  createdAt: string;
};

/**
 * The step of the notice schedule a notice answered: the day of waiting it was due at and the
 * day the waiting started (so a stint of waiting that starts again is told again). An item has
 * at most one notice per step (`notifyDue` runs again without telling twice).
 */
type NoticeStep = { days: number; since: string };

/** One line of the notice log. */
type Notice = {
  id: NoticeId;
  itemId: ItemId;
  sentAt: string;
  channel: NoticeChannel;
  /** A phone in E.164 for SMS, WhatsApp and a call; an address or a name otherwise; or `''`. */
  recipient: string;
  body: string;
  /** The message record it went out as (`communication.message`), or null. */
  message: RecordRef | null;
  note: string;
  /** The schedule's step it answered, or null for a notice sent by hand. */
  step: NoticeStep | null;
  createdAt: string;
};

/** A seasonal storage period. */
type Period = {
  id: PeriodId;
  version: number;
  itemId: ItemId;
  startsOn: string;
  endsOn: string;
  seasonLabel: string;
  /**
   * Where its fee is charged (the storage contract's fee, a work order's line `workorder.line`);
   * null until one is linked.
   */
  charge: RecordRef | null;
  note: string;
};

/** An item with its ledger, notices and periods. */
type ItemDetail = Item & {
  history: CustodyEvent[];
  notices: Notice[];
  periods: Period[];
};

/** What a scanned label says about an item on hand-back. */
type LabelCheck =
  | { ok: true; itemId: ItemId }
  | {
      ok: false;
      reason: LabelRefusal;
      /** The item the label belongs to, when it is another one. */
      otherItemId: ItemId | null;
      otherLabel: string | null;
    };

/** One page of a list, and the cursor of the next one (null on the last). */
type Page<Row> = { rows: Row[]; next: string | null };

/** The bins of a warehouse (or of a part of its tree) and how many hold an item. */
type Occupancy = { bins: number; occupied: number; free: number };

/** A location with bins under it (a shelf, a block) and how many of them hold an item. */
type ShelfOccupancy = {
  locationId: LocationId;
  code: string;
  zone: string;
  parentId: LocationId | null;
  /** Its active leaf bins, at any depth below it. */
  capacity: number;
  occupied: number;
  free: number;
};

/** An open item waiting for its owner. */
type UncollectedRow = {
  item: Item;
  /** The phone of the account's contact as `@handijitcom/domain-party` keeps it (E.164), or `''`. */
  accountPhone: string;
  waitingDays: number;
  noticeCount: number;
  lastNoticeAt: string | null;
  /** Fewer notices than the interval asks by now (`expectedNotices`), or a step is due. */
  noticeDue: boolean;
  /** With `steps`: the schedule's step due now (`dueNoticeStep`), else null. */
  dueStep: number | null;
};

/** An item whose owner is to be told now, by the notice schedule. */
type NoticeDueRow = {
  item: Item;
  /** The phone of the account's contact (E.164), or `''`. */
  accountPhone: string;
  waitingDays: number;
  /** The step due: the latest one reached that this stint of waiting has not been told. */
  step: NoticeStep;
  noticeCount: number;
  lastNoticeAt: string | null;
};

/** What a run of the notice schedule did. */
type NotifyDueResult = {
  /** The notices logged, one per item told. */
  notified: Notice[];
  /** The items the program chose not to tell this time (`send` answered null). */
  skipped: ItemId[];
};

/**
 * Which bins suit an item (`suggestBins`' zone rules): its type, its tyre size as written and
 * whether the tyres are on their rims.
 */
type BinFit = { type: string; size?: string | null; withRim?: boolean | null };

/**
 * A program's rule from an item to the zones its bins are in (the tyre hotel's "ebat ve janta
 * göre göz"): every condition given must hold. `sizes` match when the item's size, as kept
 * (capitals, single spaces), contains one of them as written (`R16`, `225/45`).
 */
type ZoneRule = {
  type?: string;
  withRim?: boolean;
  sizes?: readonly string[];
  zones: readonly string[];
};

/** A bin of the occupancy grid with the item it holds. */
type GridBin = Bin & { item: Item | null };

/** The occupancy grid of a warehouse or a block: its bins, and how many hold an item. */
type BinGrid = Occupancy & { cells: GridBin[] };

/** What a season change answers: the item handed over and the one received. */
type ExchangeResult = { released: Item; received: Item };

/** One week of the intake and hand-back report (weeks start on Monday, company days). */
type FlowWeek = {
  /** The Monday of the week; a week cut by the range counts only its days inside. */
  weekStart: string;
  intakes: number;
  releases: number;
};

/** A line of the notice log report. */
type NoticeLogRow = Notice & {
  labelCode: string;
  accountId: AccountId;
  accountName: string;
};

/** A storage period ending in a range, with its item (the season's invitation list). */
type EndingPeriodRow = { period: Period; item: Item; accountPhone: string };

export type {
  Bin,
  BinFit,
  BinGrid,
  BinRef,
  CustodyEvent,
  CustodyKind,
  EndingPeriodRow,
  ExchangeResult,
  FlowWeek,
  GridBin,
  Item,
  ItemDetail,
  ItemStatus,
  LabelCheck,
  LabelRefusal,
  Notice,
  NoticeChannel,
  NoticeDueRow,
  NoticeLogRow,
  NoticeStep,
  NotifyDueResult,
  Occupancy,
  Page,
  Period,
  RecordRef,
  ShelfOccupancy,
  TireDetails,
  TireSeason,
  UncollectedRow,
  Verification,
  ZoneRule,
};
