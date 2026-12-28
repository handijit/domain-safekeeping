import { isCalendarDate, isId, uniqueKey } from "@handijitcom/data";
import type { FieldIssue } from "@handijitcom/data";
import { addDays } from "@handijitcom/date";
import { toUpperTr } from "@handijitcom/tr";

import type {
  BinFit,
  CustodyKind,
  ItemStatus,
  RecordRef,
  TireSeason,
  ZoneRule,
} from "../types/model";
import type { TireInput } from "../types/inputs";
import { LIMITS, OPEN_STATUSES, TIRE_SEASONS } from "./constants";
import { fillText } from "./texts";
import type { SafekeepingTexts } from "./texts";

/** The folded key a label is found by: what a scanner sends and what is printed compare equal. */
const labelKey = (code: string): string => uniqueKey(code);

/** Printable ASCII without the space: what Code 128 and every keyboard-wedge scanner carry. */
const LABEL_PATTERN = /^[\x21-\x7e]+$/;

/** Why a label code cannot be used, or null: `empty`, `long` or `characters`. */
const labelProblem = (code: string): "empty" | "long" | "characters" | null => {
  const text = code.trim();
  if (text === "") return "empty";
  if (text.length > LIMITS.label) return "long";
  return LABEL_PATTERN.test(text) ? null : "characters";
};

/**
 * Why a production week code is refused, or null for a good one or none (`''`). The DOT
 * marking's date code is four digits, the week (01–53) then the last two digits of the year
 * (49 CFR 574.5); a year after `year` (the company's current year) cannot be.
 */
const weekCodeProblem = (
  code: string,
  year: number
): "format" | "week" | "future" | null => {
  if (code === "") return null;
  if (!/^\d{4}$/.test(code)) return "format";
  const week = Number(code.slice(0, 2));
  if (week < 1 || week > 53) return "week";
  return 2000 + Number(code.slice(2)) > year ? "future" : null;
};

/** A tyre size as kept: trimmed, spaces collapsed, in capitals (`205/55 r16` → `205/55 R16`). */
const normalizeTireSize = (size: string): string =>
  toUpperTr(size.trim().replace(/\s+/g, " "));

const isSeason = (value: unknown): value is TireSeason =>
  (TIRE_SEASONS as readonly unknown[]).includes(value);

/** A tyre set's columns checked field by field (`tire.size`, `tire.weekCode` …). */
const tireProblems = (
  tire: TireInput,
  texts: SafekeepingTexts,
  year: number
): FieldIssue[] => {
  const t = texts.tire;
  const issues: FieldIssue[] = [];
  const add = (field: string, message: string) =>
    issues.push({ field: `tire.${field}`, message });
  const size = normalizeTireSize(tire.size);
  if (size === "") add("size", t.sizeRequired);
  else if (size.length > LIMITS.tireSize)
    add("size", fillText(t.sizeLong, { max: LIMITS.tireSize }));
  if ((tire.brand ?? "").trim().length > LIMITS.tireBrand)
    add("brand", fillText(t.brandLong, { max: LIMITS.tireBrand }));
  if (tire.season != null && !isSeason(tire.season))
    add("season", t.seasonUnknown);
  const week = weekCodeProblem((tire.weekCode ?? "").trim(), year);
  if (week !== null)
    add(
      "weekCode",
      week === "format"
        ? t.weekFormat
        : week === "week"
          ? t.weekRange
          : t.weekFuture
    );
  const tread = tire.treadDepth ?? null;
  if (
    tread !== null &&
    (!Number.isSafeInteger(tread) || tread < 0 || tread > LIMITS.tread)
  )
    add("treadDepth", t.tread);
  if ((tire.loadIndex ?? "").trim().length > LIMITS.loadIndex)
    add("loadIndex", fillText(t.loadIndexLong, { max: LIMITS.loadIndex }));
  return issues;
};

/** A reference of another package: `<short name>.<entity>` and a UUIDv7. */
const isRecordRef = (value: unknown): value is RecordRef => {
  if (typeof value !== "object" || value === null) return false;
  const { type, id } = value as Record<string, unknown>;
  return (
    typeof type === "string" &&
    type.length <= 64 &&
    /^[a-z][a-z0-9]*\.[a-z][a-z0-9_]*$/.test(type) &&
    isId(id)
  );
};

/** Whether an item is still with the business. */
const isOpenStatus = (status: ItemStatus): boolean =>
  (OPEN_STATUSES as readonly string[]).includes(status);

/**
 * The notices an item waiting `waitingDays` should have had by now when one goes out every
 * `everyDays`: one at each full interval (15-day interval, day 31: two).
 */
const expectedNotices = (waitingDays: number, everyDays: number): number =>
  waitingDays <= 0 ? 0 : Math.floor(waitingDays / everyDays);

/**
 * Why a notice schedule cannot be used, or null: `empty`, `many` (more than
 * `LIMITS.noticeSteps`), or `order` (not whole days from 1 to `LIMITS.days`, strictly ascending).
 */
const noticeStepsProblem = (
  steps: readonly number[]
): "empty" | "many" | "order" | null => {
  if (steps.length === 0) return "empty";
  if (steps.length > LIMITS.noticeSteps) return "many";
  let before = 0;
  for (const step of steps) {
    if (!Number.isSafeInteger(step) || step <= before || step > LIMITS.days)
      return "order";
    before = step;
  }
  return null;
};

/**
 * The step of a notice schedule due for an item waiting `waitingDays` whose current stint of
 * waiting was last told at step `lastStep` (null when not yet): the latest step reached, unless a
 * step at or after it was already told. A schedule run late tells once, at the latest step, never
 * the steps it missed one after another. Null when none is due.
 */
const dueNoticeStep = (
  waitingDays: number,
  steps: readonly number[],
  lastStep: number | null
): number | null => {
  let reached: number | null = null;
  for (const step of steps) if (step <= waitingDays) reached = step;
  if (reached === null) return null;
  return lastStep !== null && lastStep >= reached ? null : reached;
};

/**
 * The zones the first suiting rule names, or null when no rule suits (every zone is then open).
 * A rule suits when each condition it has holds: the type, whether the tyres are on their rims,
 * and a size that contains one of its `sizes` as written (both in capitals, spaces collapsed).
 */
const zonesFor = (
  fit: BinFit,
  rules: readonly ZoneRule[]
): readonly string[] | null => {
  const size = normalizeTireSize(fit.size ?? "");
  for (const rule of rules) {
    if (rule.type !== undefined && rule.type !== fit.type) continue;
    if (rule.withRim !== undefined && rule.withRim !== (fit.withRim === true))
      continue;
    if (
      rule.sizes !== undefined &&
      !rule.sizes.some((part) => {
        const wanted = normalizeTireSize(part);
        return wanted !== "" && size.includes(wanted);
      })
    )
      continue;
    return rule.zones;
  }
  return null;
};

/**
 * Whether `MM-DD` is a day every year has (a season's first day): neither 31 February nor
 * 29 February, which most years lack.
 */
const isMonthDay = (value: unknown): boolean =>
  typeof value === "string" &&
  /^\d{2}-\d{2}$/.test(value) &&
  isCalendarDate(`2001-${value}`);

/** One custody line as the fold reads it, in ledger order. */
type FoldEvent = {
  kind: CustodyKind;
  occurredAt: string;
  binId: string | null;
};

/** Where an item stands after its custody lines. */
type Position = {
  status: ItemStatus;
  binId: string | null;
  statusAt: string;
  receivedAt: string;
  readyAt: string | null;
  closedAt: string | null;
};

/**
 * Replays an item's custody lines in ledger order (`occurred_at`, `created_at`, `id`) into its
 * position. Every line sets what it says whatever came before, so two files that hold the same
 * lines (after a sync) arrive at the same position; the service refuses a line its item's
 * position does not allow before writing it. A placement or a take-out after the hand-back is
 * the hand-back taken back: the item is open again. Null for an item without lines.
 */
const foldCustody = (events: readonly FoldEvent[]): Position | null => {
  let position: Position | null = null;
  for (const event of events) {
    const at = event.occurredAt;
    const was: Position = position ?? {
      status: "received",
      binId: null,
      statusAt: at,
      receivedAt: at,
      readyAt: null,
      closedAt: null,
    };
    switch (event.kind) {
      case "intake":
        position = { ...was, status: "received", binId: null, statusAt: at };
        break;
      case "place":
        position = {
          ...was,
          status: "stored",
          binId: event.binId,
          statusAt: at,
          closedAt: null,
        };
        break;
      case "take_out":
        position = {
          ...was,
          status: "out",
          binId: null,
          statusAt: at,
          closedAt: null,
        };
        break;
      case "ready":
        position = { ...was, readyAt: at };
        break;
      case "release":
        position = {
          ...was,
          status: "released",
          binId: null,
          statusAt: at,
          closedAt: at,
        };
        break;
      case "cancel":
        position = {
          ...was,
          status: "cancelled",
          binId: null,
          statusAt: at,
          closedAt: at,
        };
        break;
    }
  }
  return position;
};

/** The last calendar day `addDays` can move past. */
const LAST_DAY = "9999-12-31";

/**
 * The day an open item started waiting for its owner: the day it was ready, or the day after
 * its storage period ended, whichever is earlier; null when neither, or once it is closed.
 */
const waitingSinceOf = (
  status: ItemStatus,
  readyOn: string | null,
  periodEndOn: string | null
): string | null => {
  if (!isOpenStatus(status)) return null;
  const afterPeriod =
    periodEndOn === null || periodEndOn >= LAST_DAY
      ? null
      : addDays(periodEndOn, 1);
  if (readyOn === null) return afterPeriod;
  return afterPeriod !== null && afterPeriod < readyOn ? afterPeriod : readyOn;
};

/** A calendar day moved back `days`, or a day before every date when it would leave the calendar. */
const daysBefore = (day: string, days: number): string => {
  try {
    return addDays(day, -days);
  } catch {
    return "0000-00-00";
  }
};

export {
  daysBefore,
  dueNoticeStep,
  expectedNotices,
  foldCustody,
  isMonthDay,
  isOpenStatus,
  isRecordRef,
  labelKey,
  labelProblem,
  normalizeTireSize,
  noticeStepsProblem,
  tireProblems,
  waitingSinceOf,
  weekCodeProblem,
  zonesFor,
};
export type { FoldEvent, Position };
