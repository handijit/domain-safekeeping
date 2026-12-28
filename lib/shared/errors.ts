import { isServiceError, ServiceError } from "@handijitcom/data";
import type {
  FieldIssue,
  JsonValue,
  ServiceErrorOptions,
  ServiceFailure,
} from "@handijitcom/data";

/**
 * Why an operation was refused, in the refusal codes every package shares (ORTAK §10):
 *
 * - `INVALID`: an input to correct (`fields` names each field and what to do).
 * - `NOT_FOUND`: the record does not exist (any more): an item, a period, a bin, a warehouse, an
 *   account, a scanned label.
 * - `WRONG_STATUS`: the record's state does not take the change: an item handed back or
 *   cancelled, one not handed back (`notReleased`), one not in a bin, a passive warehouse or bin, a job with nothing to hand back.
 * - `CONFLICT`: another record holds the place: a label in use, a bin holding another item
 *   (`binOccupied`), an overlapping period, a notice step already told, a bin or label of
 *   another warehouse.
 * - `BLOCKED`: something stands in the way: a scanned label that is not the item's
 *   (`labelMismatch`, nothing is written), a job with goods still kept (`openSafekeeping`). Also a
 *   question (`sameAsset`): the same input with `details.accept` in its `accept` is the yes.
 *
 * `details.reason` names the refusal (`SafekeepingRefusal`). A stale `version` is data's
 * `VERSION_CONFLICT`.
 */
type SafekeepingErrorCode =
  "INVALID" | "NOT_FOUND" | "WRONG_STATUS" | "CONFLICT" | "BLOCKED";

/** The code of each refusal (`details.reason`). */
const SAFEKEEPING_REFUSAL_CODES = Object.freeze({
  invalid: "INVALID",
  notFound: "NOT_FOUND",
  closed: "WRONG_STATUS",
  notStored: "WRONG_STATUS",
  passive: "WRONG_STATUS",
  nothingOpen: "WRONG_STATUS",
  notReleased: "WRONG_STATUS",
  labelTaken: "CONFLICT",
  otherWarehouse: "CONFLICT",
  sameBin: "CONFLICT",
  binOccupied: "CONFLICT",
  overlap: "CONFLICT",
  otherItem: "CONFLICT",
  stepTaken: "CONFLICT",
  labelMismatch: "BLOCKED",
  openSafekeeping: "BLOCKED",
  sameAsset: "BLOCKED",
} as const satisfies Record<string, SafekeepingErrorCode>);

/** The refusal behind an error, in its `details.reason`. */
type SafekeepingRefusal = keyof typeof SAFEKEEPING_REFUSAL_CODES;

/**
 * A refusal with a sentence for the user (`message`, Turkish by default, from the program's
 * texts), a `code` (ORTAK §10), the fields to correct (`fields`) and what the screen needs
 * (`details`, with `reason`): `@handijitcom/data`'s `ServiceError`, so the data process's bridge
 * carries it whole. A programmer's mistake (a wrong type) is a `TypeError` instead.
 */
class SafekeepingError extends ServiceError<SafekeepingErrorCode> {
  constructor(
    message: string,
    code: SafekeepingErrorCode,
    options: ServiceErrorOptions = {}
  ) {
    super(message, code, options);
    this.name = "SafekeepingError";
  }
}

/** True for a `SafekeepingError`, also one from another copy of this package or process. */
const isSafekeepingError = (value: unknown): value is SafekeepingError =>
  isServiceError(value, "SafekeepingError");

/** A `SafekeepingError` rebuilt from a failure that crossed a process (data's client). */
const reviveSafekeepingError = (failure: ServiceFailure): SafekeepingError =>
  new SafekeepingError(failure.message, failure.code as SafekeepingErrorCode, {
    fields: failure.fields,
    details: failure.details,
  });

/**
 * The error of a refusal: its sentence, its code, the field to correct (or the issues of
 * several fields) and `details.reason` beside the given details.
 */
const safekeepingError = (
  reason: SafekeepingRefusal,
  message: string,
  {
    field,
    fields,
    details = {},
  }: {
    field?: string;
    fields?: readonly FieldIssue[];
    details?: Readonly<Record<string, JsonValue>>;
  } = {}
): SafekeepingError =>
  new SafekeepingError(message, SAFEKEEPING_REFUSAL_CODES[reason], {
    fields: fields ?? (field === undefined ? [] : [{ field, message }]),
    details: { reason, ...details },
  });

export {
  isSafekeepingError,
  reviveSafekeepingError,
  SAFEKEEPING_REFUSAL_CODES,
  SafekeepingError,
  safekeepingError,
};
export type { SafekeepingErrorCode, SafekeepingRefusal };
