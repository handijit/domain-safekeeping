import { isInstant } from "@handijitcom/data";
import type { FieldIssue, JsonValue } from "@handijitcom/data";
import { createStore, readCompany } from "@handijitcom/data/sqlite";
import type {
  DataContext,
  SqlConnection,
  SqlValue,
  Store,
} from "@handijitcom/data/sqlite";
import { instantToZonedTime, zonedTimeToInstant } from "@handijitcom/date";

import {
  fillText,
  LIMITS,
  mergeSafekeepingTexts,
  safekeepingError,
} from "@handijitcom/domain-safekeeping";
import type {
  Item,
  ItemStatus,
  RecordRef,
  SafekeepingEvent,
  SafekeepingRefusal,
  SafekeepingTextOverrides,
  SafekeepingTexts,
  TireSeason,
} from "@handijitcom/domain-safekeeping";

import { SAFEKEEPING_TABLES } from "./tables";

/** Options of `createSafekeepingService`. */
type SafekeepingServiceOptions = {
  /** The company's time zone for business days; default the company record's, else Istanbul. */
  timeZone?: string;
  /**
   * Told of every write inside its transaction (`@handijitcom/engine-kit`'s `events.emit` fits);
   * a hook that throws undoes the write.
   */
  onEvent?: (event: SafekeepingEvent) => void;
  /** The program's words over `SAFEKEEPING_TEXTS`. */
  texts?: SafekeepingTextOverrides;
  /** The program's item types besides the built-in ones (`device`). */
  types?: readonly string[];
  /**
   * The label series: `E000001`, `E000002` … by default (`prefix` "E", `width` 6), after the
   * node's number prefix so two branches never print the same label.
   */
  labels?: { prefix?: string; width?: number };
  /** Questions an intake asks before it writes; none by default. */
  ask?: {
    /**
     * The object (a car) already has open goods of the type kept: `sameAsset`, answered with
     * `accept: ["same_asset"]`.
     */
    sameAsset?: boolean;
  };
};

/** An item row joined with its position, its bin and its owner's account. */
type ItemRow = {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  type: string;
  warehouse_id: string;
  account_id: string;
  account_name: string;
  label_code: string;
  description: string;
  piece_count: number;
  job_type: string | null;
  job_id: string | null;
  asset_type: string | null;
  asset_id: string | null;
  tire_size: string | null;
  tire_brand: string;
  tire_season: string | null;
  tire_week: string;
  tire_tread: number | null;
  tire_with_rim: number | null;
  tire_load_index: string;
  note: string;
  planned_out_on: string | null;
  status: ItemStatus;
  bin_location_id: string | null;
  bin_code: string;
  bin_zone: string;
  status_at: string;
  received_at: string;
  ready_on: string | null;
  period_end_on: string | null;
  waiting_since: string | null;
  closed_at: string | null;
};

/** The select every item read starts from; `WHERE` and `ORDER BY` follow. */
const ITEM_SELECT = `SELECT i.id, i.version, i.created_at, i.updated_at, i.type, i.warehouse_id,
    i.account_id, COALESCE(a.name, '') AS account_name, i.label_code, i.description,
    i.piece_count, i.job_type, i.job_id, i.asset_type, i.asset_id, i.tire_size,
    COALESCE(i.tire_brand, '') AS tire_brand, i.tire_season, COALESCE(i.tire_week, '') AS tire_week,
    i.tire_tread, i.tire_with_rim, COALESCE(i.tire_load_index, '') AS tire_load_index, i.note, i.planned_out_on,
    p.status, p.bin_location_id, COALESCE(l.code, '') AS bin_code, COALESCE(l.zone, '') AS bin_zone,
    p.status_at, p.received_at, p.ready_on,
    p.period_end_on, p.waiting_since, p.closed_at
  FROM safekeeping_item i
  JOIN safekeeping_position p ON p.item_id = i.id
  LEFT JOIN stock_location l ON l.id = p.bin_location_id
  LEFT JOIN party_account a ON a.id = i.account_id`;

const refOf = (type: string | null, id: string | null): RecordRef | null =>
  type === null || id === null ? null : { type, id };

/** An item as the API answers it. */
const toItem = (row: ItemRow): Item => ({
  id: row.id as Item["id"],
  version: row.version,
  type: row.type,
  warehouseId: row.warehouse_id as Item["warehouseId"],
  accountId: row.account_id as Item["accountId"],
  accountName: row.account_name,
  labelCode: row.label_code,
  description: row.description,
  pieceCount: row.piece_count,
  job: refOf(row.job_type, row.job_id),
  asset: refOf(row.asset_type, row.asset_id),
  tire:
    row.tire_size === null
      ? null
      : {
          size: row.tire_size,
          brand: row.tire_brand,
          season: row.tire_season as TireSeason | null,
          weekCode: row.tire_week,
          treadDepth: row.tire_tread as never,
          withRim: row.tire_with_rim === 1,
          loadIndex: row.tire_load_index,
        },
  note: row.note,
  plannedOutOn: row.planned_out_on,
  status: row.status,
  bin:
    row.bin_location_id === null
      ? null
      : {
          id: row.bin_location_id as never,
          code: row.bin_code,
          zone: row.bin_zone,
        },
  statusAt: row.status_at,
  receivedAt: row.received_at,
  readyOn: row.ready_on,
  periodEndOn: row.period_end_on,
  waitingSince: row.waiting_since,
  closedAt: row.closed_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** What every part of the service shares. */
type Internals = {
  readonly data: DataContext;
  readonly db: SqlConnection;
  readonly texts: SafekeepingTexts;
  readonly types: ReadonlySet<string>;
  readonly labels: { prefix: string; width: number };
  readonly asksSameAsset: boolean;
  readonly stores: {
    readonly item: Store;
    readonly custody: Store;
    readonly notice: Store;
    readonly period: Store;
  };
  readonly emit: (event: SafekeepingEvent) => void;
  /** The company's business day of an instant (`YYYY-MM-DD`). */
  readonly dayOf: (instant: string) => string;
  /** The company's business day now. */
  readonly today: () => string;
  /** The first millisecond of a company day, as an instant. */
  readonly dayStart: (day: string) => string;
  readonly get: <T>(sql: string, ...params: SqlValue[]) => T | undefined;
  readonly all: <T>(sql: string, ...params: SqlValue[]) => T[];
  readonly run: (sql: string, ...params: SqlValue[]) => void;
  /** A refusal with its sentence, the field it belongs to and its details. */
  readonly fail: (
    reason: SafekeepingRefusal,
    message: string,
    field?: string,
    details?: Readonly<Record<string, JsonValue>>
  ) => never;
  /** Throws the issues as one `INVALID` refusal, when there are any. */
  readonly refuse: (issues: readonly FieldIssue[]) => void;
  /** A record's `version` for the optimistic lock: required, a whole number from 1. */
  readonly version: (value: unknown, message: string) => number;
  /** A text no longer than `max`, trimmed; refused on `field` with `message` otherwise. */
  readonly text: (
    value: unknown,
    max: number,
    field: string,
    message: string
  ) => string;
  /** The moment of a write: `at` checked (an instant, not ahead of now, not before `after`). */
  readonly moment: (
    at: string | undefined,
    after: string | null,
    field?: string
  ) => string;
  /** The item with its position, or a `NOT_FOUND` refusal. */
  readonly requireItem: (id: string) => Item;
  readonly findItem: (id: string) => Item | undefined;
};

const DEFAULT_TIME_ZONE = "Europe/Istanbul";

const makeInternals = (
  data: DataContext,
  options: SafekeepingServiceOptions
): Internals => {
  const texts = mergeSafekeepingTexts(options.texts);
  const { db } = data;
  const timeZone =
    options.timeZone ?? readCompany(data)?.time_zone ?? DEFAULT_TIME_ZONE;
  const dayOf = (instant: string): string =>
    instantToZonedTime(Date.parse(instant), { timeZone }).date;
  const get = <T>(sql: string, ...params: SqlValue[]) =>
    db.prepare(sql).get(...params) as T | undefined;
  const fail: Internals["fail"] = (reason, message, field, details) => {
    throw safekeepingError(reason, message, {
      ...(field === undefined ? {} : { field }),
      ...(details === undefined ? {} : { details }),
    });
  };
  const findItem = (id: string): Item | undefined => {
    const row = get<ItemRow>(
      `${ITEM_SELECT} WHERE i.id = ? AND i.deleted_at IS NULL`,
      id
    );
    return row === undefined ? undefined : toItem(row);
  };
  const labels = options.labels ?? {};
  return {
    data,
    db,
    texts,
    types: new Set(options.types ?? []),
    labels: { prefix: labels.prefix ?? "E", width: labels.width ?? 6 },
    asksSameAsset: options.ask?.sameAsset === true,
    stores: {
      item: createStore(data, SAFEKEEPING_TABLES.item),
      custody: createStore(data, SAFEKEEPING_TABLES.custody),
      notice: createStore(data, SAFEKEEPING_TABLES.notice),
      period: createStore(data, SAFEKEEPING_TABLES.period),
    },
    emit: (event) => options.onEvent?.(event),
    dayOf,
    today: () => dayOf(data.now()),
    dayStart: (day) =>
      new Date(zonedTimeToInstant(day, "00:00", { timeZone })).toISOString(),
    get,
    all: <T>(sql: string, ...params: SqlValue[]) =>
      db.prepare(sql).all(...params) as T[],
    run: (sql, ...params) => {
      db.prepare(sql).run(...params);
    },
    fail,
    refuse: (issues) => {
      if (issues.length > 0)
        throw safekeepingError("invalid", issues[0]!.message, {
          fields: issues,
        });
    },
    version: (value, message) =>
      typeof value === "number" && Number.isSafeInteger(value) && value >= 1
        ? value
        : fail("invalid", message, "version"),
    text: (value, max, field, message) => {
      const text = typeof value === "string" ? value.trim() : "";
      if (text.length > max) fail("invalid", fillText(message, { max }), field);
      return text;
    },
    moment: (at, after, field = "at") => {
      const now = data.now();
      if (at === undefined) return now;
      if (!isInstant(at)) fail("invalid", texts.items.atInvalid, field);
      if (at > now) fail("invalid", texts.items.atFuture, field);
      if (after !== null && at < after)
        fail(
          "invalid",
          fillText(texts.items.atBeforeLast, { last: after }),
          field
        );
      return at;
    },
    requireItem: (id) =>
      findItem(id) ?? fail("notFound", texts.items.notFound, "itemId"),
    findItem,
  };
};

/** The text limits every write shares. */
const NOTE_MAX = LIMITS.note;

export { ITEM_SELECT, makeInternals, NOTE_MAX, toItem };
export type { Internals, ItemRow, SafekeepingServiceOptions };
