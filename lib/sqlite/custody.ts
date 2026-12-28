import {
  fillText,
  isOpenStatus,
  isRecordRef,
  labelKey,
  LIMITS,
} from "@handijitcom/domain-safekeeping";
import type {
  Bin,
  CancelInput,
  CustodyEvent,
  CustodyKind,
  ExchangeInput,
  ExchangeResult,
  Item,
  LabelCheck,
  PlaceByScanInput,
  PlaceInput,
  ReadyInput,
  ReleaseByScanInput,
  ReleaseInput,
  TakeOutInput,
  UndoReleaseInput,
  Verification,
} from "@handijitcom/domain-safekeeping";

import { assertPlaceable, binById, binContents, resolveBin } from "./bins";
import { NOTE_MAX } from "./context";
import type { Internals } from "./context";
import { lastLineAt, writeCustody } from "./custody-write";
import { byLabel, checkAccount, receive } from "./items";
import { openFor } from "./queries";

/** The item, refused when it is no longer with the business. */
const openItem = (internals: Internals, itemId: string): Item => {
  const item = internals.requireItem(itemId);
  if (!isOpenStatus(item.status))
    internals.fail(
      "closed",
      fillText(internals.texts.custody.alreadyClosed, {
        status: internals.texts.statuses[item.status],
      }),
      "itemId"
    );
  return item;
};

const noteOf = (internals: Internals, note: string | undefined): string =>
  internals.text(note, NOTE_MAX, "note", internals.texts.items.noteLong);

/** A required reason, trimmed. */
const reasonOf = (internals: Internals, reason: unknown): string => {
  const t = internals.texts.custody;
  const text = internals.text(reason, LIMITS.reason, "reason", t.reasonLong);
  if (text === "") internals.fail("invalid", t.reasonRequired, "reason");
  return text;
};

/** Writes a placement after its checks; answers the item where it now lies. */
const placeInto = (
  internals: Internals,
  item: Item,
  binId: string,
  line: {
    at: string | undefined;
    note: string | undefined;
    scannedBin?: string;
    scannedLabel?: string;
    verification: Verification;
  }
): Item => {
  const bin =
    binById(internals, binId) ??
    internals.fail("notFound", internals.texts.bins.notFound, "binId");
  assertPlaceable(internals, item, bin);
  const note = noteOf(internals, line.note);
  const at = internals.moment(line.at, lastLineAt(internals, item.id));
  writeCustody(internals, item, {
    kind: "place",
    at,
    binId: bin.id,
    note,
    verification: line.verification,
    ...(line.scannedBin === undefined ? {} : { scannedBin: line.scannedBin }),
    ...(line.scannedLabel === undefined
      ? {}
      : { scannedLabel: line.scannedLabel }),
  });
  return internals.requireItem(item.id);
};

/** A placement chosen on screen: into a free bin of the item's warehouse (also a move). */
const place = (internals: Internals, input: PlaceInput): Item =>
  internals.data.transaction(() =>
    placeInto(internals, openItem(internals, input.itemId), input.binId, {
      at: input.at,
      note: input.note,
      verification: "none",
    })
  );

/** A placement by scanning: the bin's label first, then the item's. */
const placeByScan = (internals: Internals, input: PlaceByScanInput): Item =>
  internals.data.transaction(() => {
    const t = internals.texts;
    const binScan =
      typeof input.binScan === "string" ? input.binScan.trim() : "";
    if (binScan === "") internals.fail("invalid", t.bins.scanEmpty, "binScan");
    const bin =
      resolveBin(internals, input.warehouseId, binScan) ??
      internals.fail(
        "notFound",
        fillText(t.bins.unknown, { code: binScan }),
        "binScan"
      );
    const labelScan =
      typeof input.labelScan === "string" ? input.labelScan.trim() : "";
    if (labelScan === "")
      internals.fail("invalid", t.labels.empty, "labelScan");
    const found =
      byLabel(internals, labelScan) ??
      internals.fail(
        "notFound",
        fillText(t.labels.unknown, { code: labelScan }),
        "labelScan"
      );
    if (found.warehouseId !== input.warehouseId)
      internals.fail(
        "otherWarehouse",
        fillText(t.labels.otherWarehouse, { code: labelScan }),
        "labelScan"
      );
    return placeInto(internals, openItem(internals, found.id), bin.id, {
      at: input.at,
      note: input.note,
      scannedBin: binScan,
      scannedLabel: labelScan,
      verification: "scan",
    });
  });

/** The item leaves its bin but stays with the business. */
const takeOut = (internals: Internals, input: TakeOutInput): Item =>
  internals.data.transaction(() => {
    const item = openItem(internals, input.itemId);
    if (item.status !== "stored")
      internals.fail("notStored", internals.texts.custody.notStored, "itemId");
    const reason = reasonOf(internals, input.reason);
    const note = noteOf(internals, input.note);
    const at = internals.moment(input.at, lastLineAt(internals, item.id));
    writeCustody(internals, item, { kind: "take_out", at, reason, note });
    return internals.requireItem(item.id);
  });

/** The item is ready to be collected: its waiting starts (again, when marked once more). */
const markReady = (internals: Internals, input: ReadyInput): Item =>
  internals.data.transaction(() => {
    const item = openItem(internals, input.itemId);
    const at = internals.moment(input.at, lastLineAt(internals, item.id));
    writeCustody(internals, item, { kind: "ready", at });
    return internals.requireItem(item.id);
  });

/** What a scanned label says about an item: its own, another item's, nobody's, nothing. */
const checkLabel = (
  internals: Internals,
  itemId: string,
  scan: string
): LabelCheck => {
  const item = internals.requireItem(itemId);
  const key = labelKey(typeof scan === "string" ? scan : "");
  if (key === "")
    return { ok: false, reason: "empty", otherItemId: null, otherLabel: null };
  if (key === labelKey(item.labelCode)) return { ok: true, itemId: item.id };
  const other = byLabel(internals, key);
  return other === null
    ? { ok: false, reason: "unknown", otherItemId: null, otherLabel: null }
    : {
        ok: false,
        reason: "other_item",
        otherItemId: other.id,
        otherLabel: other.labelCode,
      };
};

/**
 * A hand-back: the scanned label must be the item's (`labelMismatch` with `details.problem`
 * otherwise, and nothing is written), or an override names why there is no label. The bin is
 * freed.
 */
const release = (internals: Internals, input: ReleaseInput): Item =>
  internals.data.transaction(() => {
    const t = internals.texts;
    const item = openItem(internals, input.itemId);
    const scanGiven = input.labelScan !== undefined;
    if (scanGiven === (input.override !== undefined))
      internals.fail("invalid", t.custody.overrideOrScan, "labelScan");
    const scannedLabel = scanGiven ? String(input.labelScan).trim() : "";
    const reason = scanGiven ? "" : reasonOf(internals, input.override?.reason);
    if (scanGiven) {
      const check = checkLabel(internals, item.id, scannedLabel);
      if (!check.ok)
        internals.fail(
          "labelMismatch",
          check.reason === "empty"
            ? t.labels.mismatchEmpty
            : fillText(
                check.reason === "other_item"
                  ? t.labels.mismatchOther
                  : t.labels.mismatch,
                { scanned: scannedLabel, expected: item.labelCode }
              ),
          "labelScan",
          {
            problem: check.reason,
            expectedLabel: item.labelCode,
            scannedLabel,
            otherItemId: check.otherItemId,
            otherLabel: check.otherLabel,
          }
        );
    }
    const handedTo = internals.text(
      input.handedTo,
      LIMITS.handedTo,
      "handedTo",
      t.custody.handedToLong
    );
    const note = noteOf(internals, input.note);
    const at = internals.moment(input.at, lastLineAt(internals, item.id));
    writeCustody(internals, item, {
      kind: "release",
      at,
      scannedLabel,
      verification: scanGiven ? "scan" : "override",
      handedTo,
      reason,
      note,
    });
    return internals.requireItem(item.id);
  });

/**
 * A hand-back at a job's delivery: the scanned label must name one of the job's open items, and
 * that item is handed back. A label that is none of them is `labelMismatch` (`details.problem`
 * `empty`, `unknown` or `other_item`, with the job's open labels in `details.expectedLabels`),
 * and nothing is written.
 */
const releaseByScan = (internals: Internals, input: ReleaseByScanInput): Item =>
  internals.data.transaction(() => {
    const t = internals.texts;
    if (!isRecordRef(input.job))
      internals.fail("invalid", t.items.refInvalid, "job");
    const open = openFor(internals, input.job);
    if (open.length === 0)
      internals.fail("nothingOpen", t.custody.jobNothingOpen, "job");
    const scannedLabel =
      typeof input.labelScan === "string" ? input.labelScan.trim() : "";
    const key = labelKey(scannedLabel);
    const match = open.find((item) => labelKey(item.labelCode) === key);
    if (key === "" || match === undefined) {
      const other = key === "" ? null : byLabel(internals, key);
      const expected = open.map((item) => item.labelCode);
      internals.fail(
        "labelMismatch",
        key === ""
          ? t.labels.mismatchEmpty
          : fillText(t.labels.mismatchJob, {
              scanned: scannedLabel,
              expected: expected.join(", "),
            }),
        "labelScan",
        {
          problem:
            key === "" ? "empty" : other === null ? "unknown" : "other_item",
          expectedLabels: expected,
          scannedLabel,
          otherItemId: other?.id ?? null,
          otherLabel: other?.labelCode ?? null,
        }
      );
    }
    return release(internals, {
      itemId: match.id,
      labelScan: scannedLabel,
      ...(input.handedTo === undefined ? {} : { handedTo: input.handedTo }),
      ...(input.at === undefined ? {} : { at: input.at }),
      ...(input.note === undefined ? {} : { note: input.note }),
    });
  });

/** Whether an item fits a bin now; the refusal's reason does not matter. */
const fits = (internals: Internals, item: Item, bin: Bin): boolean =>
  bin.warehouseId === item.warehouseId &&
  bin.isLeaf &&
  bin.status === "active" &&
  binContents(internals, bin.id) === null;

/** The bin the item left when it was handed back, or null when it was in none. */
const leftBin = (internals: Internals, itemId: string): string | null =>
  internals.get<{ bin: string | null }>(
    `SELECT bin_location_id AS bin FROM safekeeping_custody
     WHERE item_id = ? AND kind IN ('intake', 'place', 'take_out')
     ORDER BY occurred_at DESC, created_at DESC, id DESC LIMIT 1`,
    itemId
  )!.bin;

/**
 * Takes a hand-back back: the item is open again, in the bin given, else in the bin it left when
 * that is free, else out of the bins (`out`). The hand-back stays in the ledger under the line
 * that took it back.
 */
const undoRelease = (internals: Internals, input: UndoReleaseInput): Item =>
  internals.data.transaction(() => {
    const t = internals.texts;
    const item = internals.requireItem(input.itemId);
    if (item.status !== "released")
      internals.fail("notReleased", t.custody.notReleased, "itemId");
    // Its owner may have been removed since: nothing open held the card.
    checkAccount(internals, item.accountId);
    const note = noteOf(internals, input.note);
    const at = internals.moment(undefined, null);
    const reason = t.custody.releaseUndone;
    const wanted = input.binId ?? null;
    const known = wanted ?? leftBin(internals, item.id);
    const bin = known === null ? undefined : binById(internals, known);
    if (wanted !== null) {
      if (bin === undefined)
        internals.fail("notFound", t.bins.notFound, "binId");
      assertPlaceable(internals, item, bin);
    }
    writeCustody(
      internals,
      item,
      bin !== undefined && fits(internals, item, bin)
        ? { kind: "place", at, binId: bin.id, reason, note }
        : { kind: "take_out", at, reason, note }
    );
    return internals.requireItem(item.id);
  });

/** Two items stored in each other's bin change places, whatever the bins' state is. */
const swapBins = (
  internals: Internals,
  itemId: string,
  otherItemId: string
): [Item, Item] =>
  internals.data.transaction(() => {
    const t = internals.texts;
    if (itemId === otherItemId)
      internals.fail("invalid", t.custody.swapSame, "otherItemId");
    const stored = (id: string, field: string) => {
      const item = openItem(internals, id);
      const { bin } = item;
      if (bin === null) internals.fail("notStored", t.custody.notStored, field);
      return { item, binId: bin.id };
    };
    const one = stored(itemId, "itemId");
    const other = stored(otherItemId, "otherItemId");
    if (one.item.warehouseId !== other.item.warehouseId)
      internals.fail("otherWarehouse", t.bins.otherWarehouse, "otherItemId");
    const at = internals.moment(undefined, null);
    writeCustody(internals, one.item, {
      kind: "place",
      at,
      binId: other.binId,
    });
    writeCustody(internals, other.item, {
      kind: "place",
      at,
      binId: one.binId,
    });
    return [internals.requireItem(itemId), internals.requireItem(otherItemId)];
  });

/**
 * A season change in one write: the kept item is handed over (chosen on screen, no scan) and
 * the goods received take its bin. A refusal of either leaves both as they were.
 */
const exchange = (
  internals: Internals,
  { itemId, handedTo, incoming, at: given }: ExchangeInput
): ExchangeResult =>
  internals.data.transaction(() => {
    const item = openItem(internals, itemId);
    const to = internals.text(
      handedTo,
      LIMITS.handedTo,
      "handedTo",
      internals.texts.custody.handedToLong
    );
    const at = internals.moment(given, lastLineAt(internals, item.id));
    writeCustody(internals, item, { kind: "release", at, handedTo: to });
    const received = receive(internals, {
      ...incoming,
      at,
      binId: incoming.binId ?? item.bin?.id ?? null,
    });
    return { released: internals.requireItem(item.id), received };
  });

/** Cancels an intake made by mistake; the bin is freed and the item closes. */
const cancel = (internals: Internals, input: CancelInput): Item =>
  internals.data.transaction(() => {
    const item = openItem(internals, input.itemId);
    const reason = internals.text(
      input.reason,
      LIMITS.reason,
      "reason",
      internals.texts.custody.reasonLong
    );
    const at = internals.moment(input.at, lastLineAt(internals, item.id));
    writeCustody(internals, item, { kind: "cancel", at, reason });
    return internals.requireItem(item.id);
  });

type CustodyRow = {
  id: string;
  item_id: string;
  kind: CustodyKind;
  occurred_at: string;
  bin_location_id: string | null;
  bin_code: string;
  bin_zone: string;
  scanned_bin: string;
  scanned_label: string;
  verification: Verification;
  handed_to: string;
  reason: string;
  note: string;
  created_at: string;
};

/** An item's custody lines in ledger order. */
const history = (internals: Internals, itemId: string): CustodyEvent[] =>
  internals
    .all<CustodyRow>(
      `SELECT k.id, k.item_id, k.kind, k.occurred_at, k.bin_location_id, COALESCE(l.code, '') AS bin_code,
         COALESCE(l.zone, '') AS bin_zone, k.scanned_bin, k.scanned_label, k.verification, k.handed_to,
         k.reason, k.note, k.created_at
       FROM safekeeping_custody k LEFT JOIN stock_location l ON l.id = k.bin_location_id
       WHERE k.item_id = ? ORDER BY k.occurred_at, k.created_at, k.id`,
      itemId
    )
    .map((row) => ({
      id: row.id as CustodyEvent["id"],
      itemId: row.item_id as CustodyEvent["itemId"],
      kind: row.kind,
      occurredAt: row.occurred_at,
      bin:
        row.bin_location_id === null
          ? null
          : {
              id: row.bin_location_id as never,
              code: row.bin_code,
              zone: row.bin_zone,
            },
      scannedBin: row.scanned_bin,
      scannedLabel: row.scanned_label,
      verification: row.verification,
      handedTo: row.handed_to,
      reason: row.reason,
      note: row.note,
      createdAt: row.created_at,
    }));

export {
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
};
