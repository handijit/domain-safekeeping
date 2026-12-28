import { isCalendarDate, isId, isInstant } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import { addDays, daysBetween, getIsoWeekday } from "@handijitcom/date";
import type { StockEvent } from "@handijitcom/domain-stock";

import {
  DEFAULT_NOTICE_STEPS,
  daysBefore,
  dueNoticeStep,
  expectedNotices,
  fillText,
  isRecordRef,
  LIMITS,
  noticeStepsProblem,
} from "@handijitcom/domain-safekeeping";
import type {
  EndingPeriodRow,
  EndingQuery,
  FlowQuery,
  FlowWeek,
  Item,
  Notice,
  NoticeDueRow,
  NoticeLogQuery,
  NoticeLogRow,
  NoticesDueQuery,
  NotifyDueInput,
  NotifyDueResult,
  Page,
  RecordRef,
  UncollectedQuery,
  UncollectedRow,
} from "@handijitcom/domain-safekeeping";

import { openInWarehouse, openUnder } from "./bins";
import { ITEM_SELECT, toItem } from "./context";
import type { Internals, ItemRow } from "./context";
import { openOfAsset, pageSize, readCursor } from "./items";
import {
  NOTICE_COLUMNS,
  PERIOD_COLUMNS,
  recordNotice,
  toNotice,
  toPeriod,
} from "./records";
import type { NoticeRow, PeriodRow } from "./records";

const dayCount = (
  internals: Internals,
  value: number | undefined,
  fallback: number | null,
  min: number,
  field: string,
  message: string
): number | null => {
  const days = value ?? fallback;
  if (
    days !== null &&
    (!Number.isSafeInteger(days) || days < min || days > LIMITS.days)
  )
    internals.fail("invalid", fillText(message, { max: LIMITS.days }), field);
  return days;
};

const calendarDay = (
  internals: Internals,
  value: string | undefined,
  field: string
): string => {
  const day = value ?? internals.today();
  if (!isCalendarDate(day))
    internals.fail("invalid", internals.texts.periods.dateInvalid, field);
  return day;
};

/** A notice schedule checked: whole days, ascending, at most `LIMITS.noticeSteps`. */
const stepsOf = (internals: Internals, steps: unknown): readonly number[] => {
  if (
    !Array.isArray(steps) ||
    noticeStepsProblem(steps as readonly number[]) !== null
  )
    internals.fail(
      "invalid",
      fillText(internals.texts.queries.steps, { max: LIMITS.days }),
      "steps"
    );
  return steps as readonly number[];
};

/** The notices of an item, the latest, and the step its current stint was last told at. */
const NOTICE_FACTS = `COALESCE(c.phone_e164, '') AS account_phone,
       (SELECT count(*) FROM safekeeping_notice n WHERE n.item_id = q.id) AS notice_count,
       (SELECT max(sent_at) FROM safekeeping_notice n WHERE n.item_id = q.id) AS last_notice_at,
       (SELECT max(step_days) FROM safekeeping_notice n
         WHERE n.item_id = q.id AND n.step_since = q.waiting_since) AS last_step`;

type FactRow = ItemRow & {
  account_phone: string;
  notice_count: number;
  last_notice_at: string | null;
  last_step: number | null;
};

/**
 * Open items waiting for their owners at least `minDays` (the waiting day is
 * the position's), the longest waiting first, with their notices and whether one is due by the
 * interval. Keyset pages.
 */
const uncollected = (
  internals: Internals,
  query: UncollectedQuery = {}
): Page<UncollectedRow> => {
  const q = internals.texts.queries;
  const limit = pageSize(internals, query.limit);
  const today = calendarDay(internals, query.today, "today");
  const minDays = dayCount(internals, query.minDays, 0, 0, "minDays", q.days)!;
  const everyDays = dayCount(
    internals,
    query.everyDays,
    null,
    1,
    "everyDays",
    q.interval
  );
  if (everyDays !== null && query.steps !== undefined)
    internals.fail("invalid", q.stepsWithInterval, "steps");
  const steps =
    query.steps === undefined ? null : stepsOf(internals, query.steps);
  const where = [
    "i.deleted_at IS NULL",
    "p.closed_at IS NULL",
    "p.waiting_since IS NOT NULL",
    "p.waiting_since <= ?",
  ];
  const params: SqlValue[] = [daysBefore(today, minDays)];
  if (query.warehouseId !== undefined) {
    where.push("i.warehouse_id = ?");
    params.push(query.warehouseId);
  }
  const cursor = readCursor(internals, query.after, isCalendarDate);
  if (cursor !== null) {
    where.push("(p.waiting_since, i.id) > (?, ?)");
    params.push(...cursor);
  }
  const rows = internals.all<FactRow>(
    `SELECT q.*, ${NOTICE_FACTS}
     FROM (${ITEM_SELECT} WHERE ${where.join(" AND ")}
           ORDER BY p.waiting_since, i.id LIMIT ?) q
     LEFT JOIN party_account pa ON pa.id = q.account_id
     LEFT JOIN party_contact c ON c.id = pa.contact_id
     ORDER BY q.waiting_since, q.id`,
    ...params,
    limit + 1
  );
  const page = rows.slice(0, limit).map((row): UncollectedRow => {
    const waitingDays = daysBetween(row.waiting_since!, today);
    const dueStep =
      steps === null ? null : dueNoticeStep(waitingDays, steps, row.last_step);
    return {
      item: toItem(row),
      accountPhone: row.account_phone,
      waitingDays,
      noticeCount: row.notice_count,
      lastNoticeAt: row.last_notice_at,
      noticeDue:
        steps !== null
          ? dueStep !== null
          : everyDays !== null &&
            expectedNotices(waitingDays, everyDays) > row.notice_count,
      dueStep,
    };
  });
  const last = page.at(-1);
  return {
    rows: page,
    next:
      rows.length > limit && last !== undefined
        ? `${last.item.waitingSince!}|${last.item.id}`
        : null,
  };
};

/**
 * The items whose owners the notice schedule tells now (the service engine's
 * `safekeeping.uncollected.notifyDue`): open items waiting at the run's company day at least the
 * first step, whose latest step reached (`dueNoticeStep`) this stint of waiting has not been told
 * yet; the longest waiting first. Keyset pages.
 */
const noticesDue = (
  internals: Internals,
  query: NoticesDueQuery = {}
): Page<NoticeDueRow> => {
  const limit = pageSize(internals, query.limit);
  if (query.at !== undefined && !isInstant(query.at))
    internals.fail("invalid", internals.texts.items.atInvalid, "at");
  const today = internals.dayOf(query.at ?? internals.data.now());
  const steps = stepsOf(internals, query.steps ?? DEFAULT_NOTICE_STEPS);
  const where = [
    "i.deleted_at IS NULL",
    "p.closed_at IS NULL",
    "p.waiting_since IS NOT NULL",
    "p.waiting_since <= ?",
  ];
  const params: SqlValue[] = [daysBefore(today, steps[0]!)];
  if (query.warehouseId !== undefined) {
    where.push("i.warehouse_id = ?");
    params.push(query.warehouseId);
  }
  const cursor = readCursor(internals, query.after, isCalendarDate);
  if (cursor !== null) {
    where.push("(p.waiting_since, i.id) > (?, ?)");
    params.push(...cursor);
  }
  // The latest step reached, from the longest down; the step a stint was told at, in SQL, so
  // the page's limit counts only the items due.
  const descending = [...steps].reverse();
  const reached = `CASE ${descending.map(() => "WHEN q.waiting_days >= ? THEN ?").join(" ")} END`;
  const rows = internals.all<FactRow & { waiting_days: number }>(
    `SELECT * FROM (
       SELECT q.*, ${NOTICE_FACTS}, ${reached} AS reached
       FROM (SELECT x.*, CAST(julianday(?) - julianday(x.waiting_since) AS INTEGER) AS waiting_days
             FROM (${ITEM_SELECT} WHERE ${where.join(" AND ")}) x) q
       LEFT JOIN party_account pa ON pa.id = q.account_id
     LEFT JOIN party_contact c ON c.id = pa.contact_id
     ) d
     WHERE d.reached IS NOT NULL AND (d.last_step IS NULL OR d.last_step < d.reached)
     ORDER BY d.waiting_since, d.id LIMIT ?`,
    ...descending.flatMap((step) => [step, step]),
    today,
    ...params,
    limit + 1
  );
  const page = rows.slice(0, limit).map((row): NoticeDueRow => ({
    item: toItem(row),
    accountPhone: row.account_phone,
    waitingDays: row.waiting_days,
    step: {
      days: dueNoticeStep(row.waiting_days, steps, row.last_step)!,
      since: row.waiting_since!,
    },
    noticeCount: row.notice_count,
    lastNoticeAt: row.last_notice_at,
  }));
  const last = page.at(-1);
  return {
    rows: page,
    next:
      rows.length > limit && last !== undefined
        ? `${last.step.since}|${last.item.id}`
        : null,
  };
};

/**
 * A run of the notice schedule: for each item due (`noticesDue`), `send` sends its notice (the
 * engine's `messaging.send`) and says what went out, and the module logs it with its step, both
 * in one transaction per item; null skips the item (it is due again on the next run). Runs again
 * without telling anyone twice: a step told is not due. A `send` that throws undoes its item and
 * stops the run.
 */
const notifyDue = (
  internals: Internals,
  input: NotifyDueInput
): NotifyDueResult => {
  if (typeof input.send !== "function")
    throw new TypeError("notifyDue: send is a function");
  const notified: Notice[] = [];
  const skipped: NotifyDueResult["skipped"] = [];
  let after: string | null = null;
  for (;;) {
    const page = noticesDue(internals, {
      ...(input.at === undefined ? {} : { at: input.at }),
      ...(input.steps === undefined ? {} : { steps: input.steps }),
      ...(input.warehouseId === undefined
        ? {}
        : { warehouseId: input.warehouseId }),
      limit: LIMITS.page.max,
      after,
    });
    for (const row of page.rows)
      internals.data.transaction(() => {
        const sent = input.send(row);
        if (sent === null) {
          skipped.push(row.item.id);
          return;
        }
        notified.push(
          recordNotice(internals, {
            itemId: row.item.id,
            channel: sent.channel,
            body: sent.body,
            step: row.step,
            ...(sent.recipient === undefined
              ? {}
              : { recipient: sent.recipient }),
            ...(sent.message === undefined ? {} : { message: sent.message }),
            ...(sent.note === undefined ? {} : { note: sent.note }),
          })
        );
      });
    if (page.next === null) return { notified, skipped };
    after = page.next;
  }
};

/**
 * The weekly intake and hand-back report of a warehouse between two company days (the
 * occupancy screen's two seasons side by side): per week from Monday, the intakes and the
 * hand-backs, cancelled intakes and hand-backs taken back (a line follows them) aside.
 */
const weeklyFlow = (internals: Internals, query: FlowQuery): FlowWeek[] => {
  const from = calendarDay(internals, query.from, "from");
  const to = calendarDay(internals, query.to, "to");
  if (to < from || daysBetween(from, to) >= LIMITS.flowDays)
    internals.fail(
      "invalid",
      fillText(internals.texts.queries.range, { max: LIMITS.flowDays }),
      "to"
    );
  const count = internals.db.prepare(
    `SELECT COALESCE(sum(k.kind = 'intake'), 0) AS intakes, COALESCE(sum(k.kind = 'release'), 0) AS releases
     FROM safekeeping_custody k
     JOIN safekeeping_item i ON i.id = k.item_id
     JOIN safekeeping_position p ON p.item_id = i.id
     WHERE k.kind IN ('intake', 'release') AND k.occurred_at >= ? AND k.occurred_at < ?
       AND i.warehouse_id = ? AND i.deleted_at IS NULL
       AND p.status <> 'cancelled'
       AND (k.kind <> 'release' OR NOT EXISTS (SELECT 1 FROM safekeeping_custody n
         WHERE n.item_id = k.item_id
           AND (n.occurred_at, n.created_at, n.id) > (k.occurred_at, k.created_at, k.id)))`
  );
  const end = addDays(to, 1);
  const weeks: FlowWeek[] = [];
  for (
    let start = addDays(from, 1 - getIsoWeekday(from));
    start <= to;
    start = addDays(start, 7)
  ) {
    const next = addDays(start, 7);
    const row = count.get(
      internals.dayStart(start < from ? from : start),
      internals.dayStart(next > end ? end : next),
      query.warehouseId
    ) as { intakes: number; releases: number };
    weeks.push({
      weekStart: start,
      intakes: row.intakes,
      releases: row.releases,
    });
  }
  return weeks;
};

/**
 * Items to bring out (the hazırlık listesi of a day's appointments), in pick order: the stored
 * ones by their bins' pick order and code, then the others by label.
 */
const pickList = (internals: Internals, itemIds: readonly string[]): Item[] => {
  const t = internals.texts;
  if (
    !Array.isArray(itemIds) ||
    itemIds.length > LIMITS.pickList ||
    !itemIds.every((id) => isId(id))
  )
    internals.fail(
      "invalid",
      fillText(t.queries.pickMany, { max: LIMITS.pickList }),
      "itemIds"
    );
  const unique = [...new Set(itemIds)];
  const rows = internals.all<ItemRow>(
    `${ITEM_SELECT} WHERE i.id IN (SELECT value FROM json_each(?)) AND i.deleted_at IS NULL
     ORDER BY p.bin_location_id IS NULL, l.pick_order, l.code_key, i.label_key, i.id`,
    JSON.stringify(unique)
  );
  if (rows.length !== unique.length)
    internals.fail("notFound", t.items.notFound, "itemIds");
  return rows.map(toItem);
};

/** Storage periods ending between two days, with their items: the season's invitation list. */
const endingPeriods = (
  internals: Internals,
  query: EndingQuery
): EndingPeriodRow[] => {
  const limit = pageSize(internals, query.limit);
  const from = calendarDay(internals, query.from, "from");
  const to = calendarDay(internals, query.to, "to");
  const where = [
    "e.deleted_at IS NULL",
    "e.ends_on BETWEEN ? AND ?",
    "i.deleted_at IS NULL",
  ];
  const params: SqlValue[] = [from, to];
  if (query.includeClosed !== true) where.push("p.closed_at IS NULL");
  if (query.warehouseId !== undefined) {
    where.push("i.warehouse_id = ?");
    params.push(query.warehouseId);
  }
  const rows = internals.all<
    ItemRow & { period_id: string; account_phone: string }
  >(
    `${ITEM_SELECT.replace(
      "SELECT ",
      "SELECT e.id AS period_id, COALESCE(c.phone_e164, '') AS account_phone, "
    )} LEFT JOIN party_contact c ON c.id = a.contact_id
     JOIN safekeeping_period e ON e.item_id = i.id
     WHERE ${where.join(" AND ")} ORDER BY e.ends_on, e.id LIMIT ?`,
    ...params,
    limit
  );
  return rows.map((row) => ({
    period: toPeriod(
      internals.get<PeriodRow>(
        `SELECT ${PERIOD_COLUMNS} FROM safekeeping_period WHERE id = ?`,
        row.period_id
      )!
    ),
    item: toItem(row),
    accountPhone: row.account_phone,
  }));
};

/** The notice log for a report: every notice in a time range, with its item and owner. */
const noticeLog = (
  internals: Internals,
  query: NoticeLogQuery = {}
): NoticeLogRow[] => {
  const where: string[] = [];
  const params: SqlValue[] = [];
  const add = (sql: string, value: SqlValue) => {
    where.push(sql);
    params.push(value);
  };
  for (const field of ["from", "to"] as const) {
    const value = query[field];
    if (value !== undefined && !isInstant(value))
      internals.fail("invalid", internals.texts.items.atInvalid, field);
  }
  if (query.warehouseId !== undefined)
    add("i.warehouse_id = ?", query.warehouseId);
  if (query.itemId !== undefined) add("n.item_id = ?", query.itemId);
  if (query.from !== undefined) add("n.sent_at >= ?", query.from);
  if (query.to !== undefined) add("n.sent_at <= ?", query.to);
  return internals
    .all<
      NoticeRow & {
        label_code: string;
        account_id: string;
        account_name: string;
      }
    >(
      `SELECT ${NOTICE_COLUMNS}, i.label_code, i.account_id, COALESCE(a.name, '') AS account_name
       FROM safekeeping_notice n
       JOIN safekeeping_item i ON i.id = n.item_id
       LEFT JOIN party_account a ON a.id = i.account_id
       ${where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`}
       ORDER BY n.sent_at, n.id`,
      ...params
    )
    .map((row) => ({
      ...toNotice(row),
      labelCode: row.label_code,
      accountId: row.account_id as NoticeLogRow["accountId"],
      accountName: row.account_name,
    }));
};

/** The open items of a job (a work order), oldest first. */
const openFor = (internals: Internals, job: RecordRef): Item[] => {
  if (!isRecordRef(job))
    internals.fail("invalid", internals.texts.items.refInvalid, "job");
  return internals
    .all<ItemRow>(
      `${ITEM_SELECT} WHERE i.job_type = ? AND i.job_id = ? AND i.deleted_at IS NULL
       AND p.closed_at IS NULL ORDER BY i.created_at, i.id`,
      job.type,
      job.id
    )
    .map(toItem);
};

/** An object's open items (a car's tyre sets), the oldest first. */
const openForAsset = (internals: Internals, asset: RecordRef): Item[] => {
  if (!isRecordRef(asset))
    internals.fail("invalid", internals.texts.items.refInvalid, "asset");
  return openOfAsset(internals, asset);
};

/**
 * Whether a job may close: true, or the sentence naming its open goods (the shape of
 * `@handijitcom/workflow`'s requirement check, `({ subjectType, subjectId }) => …`).
 */
const jobCloseCheck = (internals: Internals, job: RecordRef): true | string => {
  const open = openFor(internals, job);
  return open.length === 0
    ? true
    : fillText(internals.texts.jobs.open, {
        count: open.length,
        labels: open.map((item) => item.labelCode).join(", "),
      });
};

/** Refuses with `OPEN_SAFEKEEPING` (and the open items' ids) while a job has goods kept. */
const assertNoneOpen = (internals: Internals, job: RecordRef): void => {
  const check = jobCloseCheck(internals, job);
  if (check !== true)
    internals.fail("openSafekeeping", check, undefined, {
      itemIds: openFor(internals, job).map((item) => item.id),
    });
};

/**
 * `@handijitcom/domain-party`'s `isContactInUse`: a contact whose accounts have open items is not
 * removed (the sentence says how many); one whose items are all closed may be.
 */
const contactInUse = (
  internals: Internals,
  contactId: string
): string | null => {
  const count = internals.get<{ n: number }>(
    `SELECT count(*) AS n FROM safekeeping_item i
     JOIN safekeeping_position p ON p.item_id = i.id
     JOIN party_account a ON a.id = i.account_id
     WHERE a.contact_id = ? AND i.deleted_at IS NULL AND p.closed_at IS NULL`,
    contactId
  )!.n;
  return count === 0
    ? null
    : fillText(internals.texts.contacts.inUse, { count });
};

/**
 * Answers `@handijitcom/domain-stock`'s removal events: a location with an item in it or under it,
 * or a warehouse with open items, is not removed.
 */
const onStockEvent = (internals: Internals, event: StockEvent): void => {
  const t = internals.texts.bins;
  if (event.type === "stock.location.removing") {
    const count = openUnder(internals, event.locationId);
    if (count > 0) event.refuse(fillText(t.inUse, { count }));
  } else if (event.type === "stock.warehouse.removing") {
    const count = openInWarehouse(internals, event.warehouseId);
    if (count > 0) event.refuse(fillText(t.warehouseInUse, { count }));
  }
};

export {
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
};
