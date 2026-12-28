import { ftsQuery, isCalendarDate, isId, isInstant } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import { createSequences } from "@handijitcom/data/sqlite";

import {
  BUILT_IN_TYPES,
  fillText,
  isOpenStatus,
  isRecordRef,
  labelKey,
  labelProblem,
  LIMITS,
  normalizeTireSize,
  TIRE_TYPE,
  tireProblems,
} from "@handijitcom/domain-safekeeping";
import type {
  Item,
  ItemPatch,
  ItemQuery,
  ItemStatus,
  Page,
  ReceiveInput,
  RecordRef,
  RemoveInput,
  TireInput,
} from "@handijitcom/domain-safekeeping";

import { assertPlaceable, binById, SUBTREE } from "./bins";
import { ITEM_SELECT, NOTE_MAX, toItem } from "./context";
import type { Internals, ItemRow } from "./context";
import { writeCustody } from "./custody-write";
import { refreshPosition } from "./derived";
import { indexItem, SEARCH_SELECT } from "./search";

/** The tyre columns of an item row, or all null for another type. */
const tireColumns = (tire: TireInput | null) => ({
  tire_size: tire === null ? null : normalizeTireSize(tire.size),
  tire_brand: tire === null ? null : (tire.brand ?? "").trim(),
  tire_season: tire === null ? null : (tire.season ?? null),
  tire_week: tire === null ? null : (tire.weekCode ?? "").trim(),
  tire_tread: tire === null ? null : (tire.treadDepth ?? null),
  tire_with_rim: tire === null ? null : tire.withRim === true ? 1 : 0,
  tire_load_index: tire === null ? null : (tire.loadIndex ?? "").trim(),
});

/** Checks a tyre set against the item's type: required for a tyre set, refused otherwise. */
const checkTire = (
  internals: Internals,
  type: string,
  tire: TireInput | null | undefined
): TireInput | null => {
  const t = internals.texts.items;
  if (type !== TIRE_TYPE) {
    if (tire != null) internals.fail("invalid", t.tireNotAllowed, "tire");
    return null;
  }
  if (tire == null || typeof tire.size !== "string")
    internals.fail("invalid", t.tireRequired, "tire.size");
  const year = Number(internals.today().slice(0, 4));
  internals.refuse(tireProblems(tire, internals.texts, year));
  return tire;
};

const checkRef = (
  internals: Internals,
  ref: RecordRef | null | undefined,
  field: string
): RecordRef | null => {
  if (ref == null) return null;
  if (!isRecordRef(ref))
    internals.fail("invalid", internals.texts.items.refInvalid, field);
  return { type: ref.type, id: ref.id };
};

const checkPieces = (
  internals: Internals,
  value: number | undefined
): number => {
  const pieces = value ?? 1;
  if (!Number.isSafeInteger(pieces) || pieces < 1 || pieces > LIMITS.pieces)
    internals.fail(
      "invalid",
      fillText(internals.texts.items.pieces, { max: LIMITS.pieces }),
      "pieceCount"
    );
  return pieces;
};

/** A planned day out: a calendar day or null. */
const checkPlanned = (
  internals: Internals,
  value: string | null | undefined
): string | null => {
  if (value == null) return null;
  if (!isCalendarDate(value))
    internals.fail(
      "invalid",
      internals.texts.items.plannedInvalid,
      "plannedOutOn"
    );
  return value;
};

/** The owner's account: a live `party_account` of `@handijitcom/domain-party`. */
const checkAccount = (internals: Internals, accountId: string): void => {
  if (
    internals.get(
      "SELECT 1 AS found FROM party_account WHERE id = ? AND deleted_at IS NULL",
      accountId
    ) === undefined
  )
    internals.fail(
      "notFound",
      internals.texts.items.accountMissing,
      "accountId"
    );
};

const checkWarehouse = (internals: Internals, warehouseId: string): void => {
  const t = internals.texts.items;
  const row = internals.get<{ name: string; kind: string; status: string }>(
    "SELECT name, kind, status FROM stock_warehouse WHERE id = ? AND deleted_at IS NULL",
    warehouseId
  );
  if (row === undefined || row.kind === "virtual")
    internals.fail("notFound", t.warehouseMissing, "warehouseId");
  if (row.status !== "active")
    internals.fail(
      "passive",
      fillText(t.warehousePassive, { name: row.name }),
      "warehouseId"
    );
};

const labelTaken = (internals: Internals, key: string): boolean =>
  internals.get(
    "SELECT 1 AS found FROM safekeeping_item WHERE label_key = ? AND deleted_at IS NULL",
    key
  ) !== undefined;

/** A label of the program's, checked; or the next free one of the label series. */
const takeLabel = (
  internals: Internals,
  given: string | null | undefined
): string => {
  const t = internals.texts.labels;
  if (given == null) {
    const sequences = createSequences(internals.data);
    for (;;) {
      const label = sequences.next("safekeeping.label", internals.labels).text;
      if (!labelTaken(internals, labelKey(label))) return label;
    }
  }
  const code = typeof given === "string" ? given.trim() : "";
  const problem = labelProblem(code);
  if (problem !== null)
    internals.fail(
      "invalid",
      fillText(
        problem === "empty"
          ? t.empty
          : problem === "long"
            ? t.long
            : t.characters,
        {
          max: LIMITS.label,
        }
      ),
      "labelCode"
    );
  if (labelTaken(internals, labelKey(code)))
    internals.fail("labelTaken", fillText(t.taken, { code }), "labelCode");
  return code;
};

/** An object's open items, the oldest first. */
const openOfAsset = (internals: Internals, asset: RecordRef): Item[] =>
  internals
    .all<ItemRow>(
      `${ITEM_SELECT} WHERE i.asset_type = ? AND i.asset_id = ? AND i.deleted_at IS NULL
       AND p.closed_at IS NULL ORDER BY i.created_at, i.id`,
      asset.type,
      asset.id
    )
    .map(toItem);

/** Asks before a second set of a car is taken in while its first is still kept. */
const askSameAsset = (
  internals: Internals,
  asset: RecordRef | null,
  type: string,
  accept: readonly string[] | undefined
): void => {
  if (
    !internals.asksSameAsset ||
    asset === null ||
    accept?.includes("same_asset") === true
  )
    return;
  const labels = openOfAsset(internals, asset)
    .filter((item) => item.type === type)
    .map((item) => item.labelCode);
  if (labels.length > 0)
    internals.fail(
      "sameAsset",
      fillText(internals.texts.items.sameAsset, { labels: labels.join(", ") }),
      "asset",
      { accept: "same_asset", labels }
    );
};

/** An intake: the record, its intake line and, when asked, its placement. */
const receive = (internals: Internals, input: ReceiveInput): Item =>
  internals.data.transaction(() => {
    const t = internals.texts.items;
    const type = typeof input.type === "string" ? input.type : "";
    if (
      !(BUILT_IN_TYPES as readonly string[]).includes(type) &&
      !internals.types.has(type)
    )
      internals.fail("invalid", t.typeUnknown, "type");
    checkWarehouse(internals, input.warehouseId);
    checkAccount(internals, input.accountId);
    const tire = checkTire(internals, type, input.tire);
    const description = internals.text(
      input.description,
      LIMITS.description,
      "description",
      t.descriptionLong
    );
    const note = internals.text(input.note, NOTE_MAX, "note", t.noteLong);
    const pieceCount = checkPieces(internals, input.pieceCount);
    const job = checkRef(internals, input.job, "job");
    const asset = checkRef(internals, input.asset, "asset");
    const plannedOutOn = checkPlanned(internals, input.plannedOutOn);
    const at = internals.moment(input.at, null);
    askSameAsset(internals, asset, type, input.accept);
    const bin =
      input.binId == null
        ? null
        : (binById(internals, input.binId) ??
          internals.fail("notFound", internals.texts.bins.notFound, "binId"));
    const labelCode = takeLabel(internals, input.labelCode);
    const row = internals.stores.item.insert({
      type,
      warehouse_id: input.warehouseId,
      account_id: input.accountId,
      label_code: labelCode,
      label_key: labelKey(labelCode),
      description,
      piece_count: pieceCount,
      job_type: job?.type ?? null,
      job_id: job?.id ?? null,
      asset_type: asset?.type ?? null,
      asset_id: asset?.id ?? null,
      ...tireColumns(tire),
      note,
      planned_out_on: plannedOutOn,
    });
    indexItem(internals, row.id as string);
    writeCustody(
      internals,
      { id: row.id as Item["id"], job },
      { kind: "intake", at }
    );
    if (bin !== null) {
      assertPlaceable(internals, internals.requireItem(row.id as string), bin);
      writeCustody(
        internals,
        { id: row.id as Item["id"], job },
        { kind: "place", at, binId: bin.id }
      );
    }
    return internals.requireItem(row.id as string);
  });

/** Changes an item's own columns under its version; a closed item is not changed. */
const update = (internals: Internals, patch: ItemPatch): Item =>
  internals.data.transaction(() => {
    const t = internals.texts.items;
    const item = internals.requireItem(patch.id);
    const version = internals.version(patch.version, t.version);
    if (!isOpenStatus(item.status))
      internals.fail(
        "closed",
        fillText(t.closed, { status: internals.texts.statuses[item.status] }),
        "id"
      );
    const changes: Record<string, unknown> = {};
    if (patch.accountId !== undefined) {
      checkAccount(internals, patch.accountId);
      changes.account_id = patch.accountId;
    }
    if (patch.description !== undefined)
      changes.description = internals.text(
        patch.description,
        LIMITS.description,
        "description",
        t.descriptionLong
      );
    if (patch.note !== undefined)
      changes.note = internals.text(patch.note, NOTE_MAX, "note", t.noteLong);
    if (patch.pieceCount !== undefined)
      changes.piece_count = checkPieces(internals, patch.pieceCount);
    if (patch.job !== undefined) {
      const job = checkRef(internals, patch.job, "job");
      changes.job_type = job?.type ?? null;
      changes.job_id = job?.id ?? null;
    }
    if (patch.asset !== undefined) {
      const asset = checkRef(internals, patch.asset, "asset");
      changes.asset_type = asset?.type ?? null;
      changes.asset_id = asset?.id ?? null;
    }
    if (patch.plannedOutOn !== undefined)
      changes.planned_out_on = checkPlanned(internals, patch.plannedOutOn);
    if (patch.tire !== undefined)
      Object.assign(
        changes,
        tireColumns(checkTire(internals, item.type, patch.tire))
      );
    internals.stores.item.update(item.id, version, changes);
    indexItem(internals, item.id);
    const after = internals.requireItem(item.id);
    internals.emit({
      type: "safekeeping.item.changed",
      itemId: item.id,
      job: after.job,
    });
    return after;
  });

/**
 * Deletes an intake made by mistake, whatever its status, with its storage periods: its bin and
 * its label are free again. What was charged for it is the program's to take back.
 */
const remove = (internals: Internals, input: RemoveInput): Item =>
  internals.data.transaction(() => {
    const t = internals.texts;
    const item = internals.requireItem(input.itemId);
    const version = internals.version(input.version, t.items.version);
    const reason = internals.text(
      input.reason,
      LIMITS.reason,
      "reason",
      t.custody.reasonLong
    );
    for (const period of internals.all<{ id: string; version: number }>(
      "SELECT id, version FROM safekeeping_period WHERE item_id = ? AND deleted_at IS NULL",
      item.id
    ))
      internals.stores.period.remove(period.id, period.version);
    internals.stores.item.remove(
      item.id,
      version,
      reason === "" ? {} : { reason }
    );
    refreshPosition(internals, item.id);
    indexItem(internals, item.id);
    internals.emit({
      type: "safekeeping.item.removed",
      itemId: item.id,
      job: item.job,
    });
    return item;
  });

/** The live item a scanned label names, or null. */
const byLabel = (internals: Internals, scan: string): Item | null => {
  const key = labelKey(typeof scan === "string" ? scan : "");
  if (key === "") return null;
  const row = internals.get<ItemRow>(
    `${ITEM_SELECT} WHERE i.label_key = ? AND i.deleted_at IS NULL`,
    key
  );
  return row === undefined ? null : toItem(row);
};

/** A page size checked: 1 to the maximum, the default when not given. */
const pageSize = (internals: Internals, limit: number | undefined): number => {
  const size = limit ?? LIMITS.page.default;
  if (!Number.isSafeInteger(size) || size < 1 || size > LIMITS.page.max)
    internals.fail(
      "invalid",
      fillText(internals.texts.queries.limit, { max: LIMITS.page.max }),
      "limit"
    );
  return size;
};

/** A keyset cursor `<first>|<id>` read back, refused when it is not one `check` accepts. */
const readCursor = (
  internals: Internals,
  after: string | null | undefined,
  check: (first: string) => boolean
): [string, string] | null => {
  if (after == null) return null;
  const parts = typeof after === "string" ? after.split("|") : [];
  if (parts.length !== 2 || !check(parts[0]!) || !isId(parts[1]))
    internals.fail("invalid", internals.texts.queries.cursor, "after");
  return [parts[0]!, parts[1]!];
};

const STATUS_FILTERS: Record<string, string> = {
  open: "p.closed_at IS NULL",
  closed: "p.closed_at IS NOT NULL",
  all: "1 = 1",
};

/** Items by the newest first, filtered; keyset pages. */
const list = (internals: Internals, query: ItemQuery = {}): Page<Item> => {
  const limit = pageSize(internals, query.limit);
  const status = query.status ?? "open";
  const where: string[] = ["i.deleted_at IS NULL"];
  const params: SqlValue[] = [];
  if (status in STATUS_FILTERS) where.push(STATUS_FILTERS[status]!);
  else if (
    ["received", "stored", "out", "released", "cancelled"].includes(status)
  ) {
    where.push("p.status = ?");
    params.push(status as ItemStatus);
  } else
    internals.fail("invalid", internals.texts.queries.statusUnknown, "status");
  const add = (sql: string, ...values: SqlValue[]) => {
    where.push(sql);
    params.push(...values);
  };
  if (query.warehouseId !== undefined)
    add("i.warehouse_id = ?", query.warehouseId);
  if (query.accountId !== undefined) add("i.account_id = ?", query.accountId);
  if (query.type !== undefined) add("i.type = ?", query.type);
  if (query.within !== undefined)
    add(
      `p.bin_location_id IN (${SUBTREE} SELECT id FROM subtree)`,
      query.within
    );
  if (query.waiting === true)
    add(
      "p.waiting_since IS NOT NULL AND p.waiting_since <= ?",
      internals.today()
    );
  if (query.job !== undefined)
    add("i.job_type = ? AND i.job_id = ?", query.job.type, query.job.id);
  if (query.asset !== undefined)
    add(
      "i.asset_type = ? AND i.asset_id = ?",
      query.asset.type,
      query.asset.id
    );
  const words = ftsQuery(query.search ?? "");
  if (words === null) {
    const cursor = readCursor(internals, query.after, isInstant);
    if (cursor !== null) add("(i.created_at, i.id) < (?, ?)", ...cursor);
    const rows = internals.all<ItemRow>(
      `${ITEM_SELECT} WHERE ${where.join(" AND ")} ORDER BY i.created_at DESC, i.id DESC LIMIT ?`,
      ...params,
      limit + 1
    );
    return pageOf(rows, limit, (row) => `${row.created_at}|${row.id}`);
  }
  // A search walks the full-text index from its newest entry down and stops at the page's
  // end, so a word that matches every item costs no more than one that matches a few.
  const cursor = readCursor(internals, query.after, (first) =>
    /^\d{1,15}$/.test(first)
  );
  if (cursor !== null) add("f.rowid < ?", Number(cursor[0]));
  const rows = internals.all<ItemRow & { search_rowid: number }>(
    `${SEARCH_SELECT} WHERE safekeeping_item_fts MATCH ? AND ${where.join(" AND ")}
     ORDER BY f.rowid DESC LIMIT ?`,
    words,
    ...params,
    limit + 1
  );
  return pageOf(rows, limit, (row) => `${String(row.search_rowid)}|${row.id}`);
};

/** A page of item rows and the cursor after its last row when there are more. */
const pageOf = <Row extends ItemRow>(
  rows: Row[],
  limit: number,
  cursorOf: (row: Row) => string
): Page<Item> => {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    rows: page.map(toItem),
    next: rows.length > limit && last !== undefined ? cursorOf(last) : null,
  };
};

export {
  byLabel,
  checkAccount,
  list,
  openOfAsset,
  pageSize,
  readCursor,
  receive,
  remove,
  update,
};
