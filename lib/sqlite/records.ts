import { isCalendarDate, isId } from "@handijitcom/data";
import { normalizePhone } from "@handijitcom/tr";

import {
  fillText,
  isRecordRef,
  LIMITS,
  NOTICE_CHANNELS,
} from "@handijitcom/domain-safekeeping";
import type {
  Notice,
  NoticeChannel,
  NoticeInput,
  Period,
  PeriodInput,
  RecordRef,
} from "@handijitcom/domain-safekeeping";

import { NOTE_MAX } from "./context";
import type { Internals } from "./context";
import { refreshPosition } from "./derived";

type NoticeRow = {
  id: string;
  item_id: string;
  sent_at: string;
  channel: NoticeChannel;
  recipient: string;
  body: string;
  message_type: string | null;
  message_id: string | null;
  note: string;
  step_days: number | null;
  step_since: string | null;
  created_at: string;
};

const refOf = (type: string | null, id: string | null): RecordRef | null =>
  type === null || id === null ? null : { type, id };

const toNotice = (row: NoticeRow): Notice => ({
  id: row.id as Notice["id"],
  itemId: row.item_id as Notice["itemId"],
  sentAt: row.sent_at,
  channel: row.channel,
  recipient: row.recipient,
  body: row.body,
  message: refOf(row.message_type, row.message_id),
  note: row.note,
  step:
    row.step_days === null || row.step_since === null
      ? null
      : { days: row.step_days, since: row.step_since },
  createdAt: row.created_at,
});

const NOTICE_COLUMNS =
  "n.id, n.item_id, n.sent_at, n.channel, n.recipient, n.body, n.message_type, n.message_id, n.note, n.step_days, n.step_since, n.created_at";

/** A notice's step checked: whole days in range and a calendar day, or null. */
const checkStep = (
  internals: Internals,
  step: NoticeInput["step"]
): { days: number; since: string } | null => {
  if (step == null) return null;
  if (
    typeof step !== "object" ||
    !Number.isSafeInteger(step.days) ||
    step.days < 1 ||
    step.days > LIMITS.days ||
    !isCalendarDate(step.since)
  )
    internals.fail(
      "invalid",
      fillText(internals.texts.notices.stepInvalid, { max: LIMITS.days }),
      "step"
    );
  return { days: step.days, since: step.since };
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The recipient as it is kept for its channel (`''` stays `''`): a Turkish phone in E.164 for SMS,
 * WhatsApp and a call (`@handijitcom/tr`'s `normalizePhone`), an e-mail address as written, and
 * what was written for a letter, a visit or another channel.
 */
const recipientFor = (
  internals: Internals,
  channel: NoticeChannel,
  recipient: string
): string => {
  const t = internals.texts.notices;
  if (recipient === "") return "";
  if (channel === "email") {
    if (!EMAIL.test(recipient))
      internals.fail("invalid", t.recipientEmail, "recipient");
    return recipient;
  }
  if (channel === "sms" || channel === "whatsapp" || channel === "phone")
    return (
      normalizePhone(recipient) ??
      internals.fail("invalid", t.recipientPhone, "recipient")
    );
  return recipient;
};

/**
 * Logs a notice sent to the owner of an item an immutable ledger line, synced
 * and archived with the item. Any item may have one, open or closed (a notice sent the day it
 * was collected is still a fact).
 */
const recordNotice = (internals: Internals, input: NoticeInput): Notice =>
  internals.data.transaction(() => {
    const t = internals.texts.notices;
    const item = internals.requireItem(input.itemId);
    if (!(NOTICE_CHANNELS as readonly string[]).includes(input.channel))
      internals.fail("invalid", t.channelUnknown, "channel");
    const body = internals.text(input.body, LIMITS.body, "body", t.bodyLong);
    if (body === "") internals.fail("invalid", t.bodyRequired, "body");
    const recipient = recipientFor(
      internals,
      input.channel,
      internals.text(
        input.recipient,
        LIMITS.recipient,
        "recipient",
        t.recipientLong
      )
    );
    const note = internals.text(
      input.note,
      NOTE_MAX,
      "note",
      internals.texts.items.noteLong
    );
    const message = input.message ?? null;
    if (message !== null && !isRecordRef(message))
      internals.fail("invalid", internals.texts.items.refInvalid, "message");
    const step = checkStep(internals, input.step);
    if (
      step !== null &&
      internals.get(
        "SELECT 1 AS found FROM safekeeping_notice WHERE item_id = ? AND step_since = ? AND step_days = ?",
        item.id,
        step.since,
        step.days
      ) !== undefined
    )
      internals.fail(
        "stepTaken",
        fillText(t.stepTaken, { days: step.days }),
        "step"
      );
    const sentAt = internals.moment(input.sentAt, null, "sentAt");
    const row = internals.stores.notice.insert({
      item_id: item.id,
      sent_at: sentAt,
      channel: input.channel,
      recipient,
      body,
      message_type: message?.type ?? null,
      message_id: message?.id ?? null,
      note,
      step_days: step?.days ?? null,
      step_since: step?.since ?? null,
    });
    internals.emit({
      type: "safekeeping.notice.recorded",
      itemId: item.id,
      noticeId: row.id as Notice["id"],
    });
    return toNotice(row as unknown as NoticeRow);
  });

/** An item's notices, oldest first. */
const notices = (internals: Internals, itemId: string): Notice[] =>
  internals
    .all<NoticeRow>(
      `SELECT ${NOTICE_COLUMNS} FROM safekeeping_notice n WHERE n.item_id = ? ORDER BY n.sent_at, n.id`,
      itemId
    )
    .map(toNotice);

type PeriodRow = {
  id: string;
  version: number;
  item_id: string;
  starts_on: string;
  ends_on: string;
  season_label: string;
  charge_type: string | null;
  charge_id: string | null;
  note: string;
};

const toPeriod = (row: PeriodRow): Period => ({
  id: row.id as Period["id"],
  version: row.version,
  itemId: row.item_id as Period["itemId"],
  startsOn: row.starts_on,
  endsOn: row.ends_on,
  seasonLabel: row.season_label,
  charge: refOf(row.charge_type, row.charge_id),
  note: row.note,
});

const PERIOD_COLUMNS =
  "id, version, item_id, starts_on, ends_on, season_label, charge_type, charge_id, note";

/** An item's live periods, by their start. */
const periods = (internals: Internals, itemId: string): Period[] =>
  internals
    .all<PeriodRow>(
      `SELECT ${PERIOD_COLUMNS} FROM safekeeping_period WHERE item_id = ? AND deleted_at IS NULL ORDER BY starts_on, id`,
      itemId
    )
    .map(toPeriod);

const requirePeriod = (internals: Internals, id: unknown): PeriodRow =>
  (isId(id)
    ? internals.get<PeriodRow>(
        `SELECT ${PERIOD_COLUMNS} FROM safekeeping_period WHERE id = ? AND deleted_at IS NULL`,
        id
      )
    : undefined) ??
  internals.fail("notFound", internals.texts.periods.notFound, "id");

const periodChanged = (
  internals: Internals,
  itemId: string,
  periodId: string
): Period => {
  refreshPosition(internals, itemId);
  internals.emit({
    type: "safekeeping.period.changed",
    itemId: itemId as Period["itemId"],
    periodId: periodId as Period["id"],
  });
  return toPeriod(
    internals.get<PeriodRow>(
      `SELECT ${PERIOD_COLUMNS} FROM safekeeping_period WHERE id = ?`,
      periodId
    )!
  );
};

/**
 * Adds a storage period (`id: null`) or changes one under its version. The days are calendar
 * days, the end not before the start, and no two live periods of an item overlap. The item's
 * waiting day follows its latest period's end.
 */
const savePeriod = (internals: Internals, input: PeriodInput): Period =>
  internals.data.transaction(() => {
    const t = internals.texts.periods;
    const existing =
      input.id === null ? null : requirePeriod(internals, input.id);
    if (existing !== null && existing.item_id !== input.itemId)
      internals.fail("otherItem", t.otherItem, "itemId");
    const version =
      existing === null ? 0 : internals.version(input.version, t.version);
    const item = internals.requireItem(input.itemId);
    for (const field of ["startsOn", "endsOn"] as const)
      if (!isCalendarDate(input[field]))
        internals.fail("invalid", t.dateInvalid, field);
    if (input.endsOn < input.startsOn)
      internals.fail("invalid", t.order, "endsOn");
    const seasonLabel = internals.text(
      input.seasonLabel,
      LIMITS.seasonLabel,
      "seasonLabel",
      t.seasonLong
    );
    const note = internals.text(
      input.note,
      NOTE_MAX,
      "note",
      internals.texts.items.noteLong
    );
    const charge = input.charge ?? null;
    if (charge !== null && !isRecordRef(charge))
      internals.fail("invalid", internals.texts.items.refInvalid, "charge");
    const overlap = internals.get<{ starts_on: string; ends_on: string }>(
      `SELECT starts_on, ends_on FROM safekeeping_period
       WHERE item_id = ? AND deleted_at IS NULL AND id <> ? AND starts_on <= ? AND ends_on >= ?
       ORDER BY starts_on LIMIT 1`,
      item.id,
      input.id ?? "",
      input.endsOn,
      input.startsOn
    );
    if (overlap !== undefined)
      internals.fail(
        "overlap",
        fillText(t.overlap, {
          startsOn: overlap.starts_on,
          endsOn: overlap.ends_on,
        }),
        "startsOn"
      );
    const values = {
      starts_on: input.startsOn,
      ends_on: input.endsOn,
      season_label: seasonLabel,
      charge_type: charge?.type ?? null,
      charge_id: charge?.id ?? null,
      note,
    };
    const id =
      existing === null
        ? internals.stores.period.insert({ item_id: item.id, ...values }).id
        : internals.stores.period.update(existing.id, version, values).id;
    return periodChanged(internals, item.id, id as string);
  });

/** Removes a storage period under its version (a soft delete; it can be brought back). */
const removePeriod = (
  internals: Internals,
  id: string,
  version: number
): Period =>
  internals.data.transaction(() => {
    const row = requirePeriod(internals, id);
    internals.stores.period.remove(
      row.id,
      internals.version(version, internals.texts.periods.version)
    );
    return periodChanged(internals, row.item_id, row.id);
  });

/** Links a period to where its fee is charged (or unlinks it with null), under its version. */
const linkCharge = (
  internals: Internals,
  id: string,
  version: number,
  charge: RecordRef | null
): Period =>
  internals.data.transaction(() => {
    const row = requirePeriod(internals, id);
    if (charge !== null && !isRecordRef(charge))
      internals.fail("invalid", internals.texts.items.refInvalid, "charge");
    internals.stores.period.update(
      row.id,
      internals.version(version, internals.texts.periods.version),
      {
        charge_type: charge?.type ?? null,
        charge_id: charge?.id ?? null,
      }
    );
    return periodChanged(internals, row.item_id, row.id);
  });

export {
  linkCharge,
  NOTICE_COLUMNS,
  notices,
  PERIOD_COLUMNS,
  periods,
  recordNotice,
  removePeriod,
  savePeriod,
  toNotice,
  toPeriod,
};
export type { NoticeRow, PeriodRow };
