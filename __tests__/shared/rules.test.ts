import { describe, expect, test } from "vitest";

import {
  daysBefore,
  expectedNotices,
  fillText,
  foldCustody,
  isMonthDay,
  isOpenStatus,
  isRecordRef,
  isSafekeepingError,
  labelKey,
  labelProblem,
  mergeSafekeepingTexts,
  normalizeTireSize,
  reviveSafekeepingError,
  SAFEKEEPING_METHODS,
  SAFEKEEPING_TEXTS,
  SAFEKEEPING_WRITES,
  SafekeepingError,
  tireProblems,
  waitingSinceOf,
  weekCodeProblem,
} from "../../lib";

describe("a day without a year", () => {
  test("is one every year has", () => {
    for (const day of ["01-01", "10-15", "02-28", "12-31"])
      expect(isMonthDay(day)).toBe(true);
    for (const day of ["02-31", "02-29", "13-01", "00-10", "1-5", "", null, 5])
      expect(isMonthDay(day)).toBe(false);
  });
});

describe("labels", () => {
  test("a scan and a printed code compare by their folded key", () => {
    expect(labelKey(" e000001 ")).toBe("E000001");
    expect(labelKey("lo-ı1")).toBe(labelKey("LO-I1"));
  });

  test("a label is printable ASCII without spaces, at most 40 characters", () => {
    expect(labelProblem("E-000001/A")).toBeNull();
    expect(labelProblem("  ")).toBe("empty");
    expect(labelProblem("x".repeat(41))).toBe("long");
    expect(labelProblem("ÇAY")).toBe("characters");
    expect(labelProblem("A B")).toBe("characters");
  });
});

describe("tyre columns", () => {
  test("the DOT week code: four digits, week 01–53, a year not after this one", () => {
    expect(weekCodeProblem("", 2026)).toBeNull();
    expect(weekCodeProblem("2324", 2026)).toBeNull();
    expect(weekCodeProblem("5326", 2026)).toBeNull();
    expect(weekCodeProblem("232", 2026)).toBe("format");
    expect(weekCodeProblem("23a4", 2026)).toBe("format");
    expect(weekCodeProblem("0024", 2026)).toBe("week");
    expect(weekCodeProblem("5424", 2026)).toBe("week");
    expect(weekCodeProblem("0127", 2026)).toBe("future");
  });

  test("a size is kept trimmed, with one space between parts, in capitals", () => {
    expect(normalizeTireSize("  205/55   r16 91v ")).toBe("205/55 R16 91V");
    expect(normalizeTireSize("31x10.50 r15")).toBe("31X10.50 R15");
  });

  test("tireProblems names each field and accepts a set with only its size", () => {
    const texts = mergeSafekeepingTexts();
    expect(tireProblems({ size: "205/55 R16" }, texts, 2026)).toEqual([]);
    expect(
      tireProblems(
        {
          size: "205/55 R16",
          season: "winter",
          treadDepth: 0 as never,
          weekCode: " 0126 ",
        },
        texts,
        2026
      )
    ).toEqual([]);
    expect(
      tireProblems(
        { size: "x".repeat(41), weekCode: "0024", treadDepth: -1 as never },
        texts,
        2026
      )
    ).toEqual([
      {
        field: "tire.size",
        message: "Lastik ebadı en çok 40 karakter olabilir.",
      },
      { field: "tire.weekCode", message: texts.tire.weekRange },
      { field: "tire.treadDepth", message: texts.tire.tread },
    ]);
    expect(
      tireProblems(
        { size: "a", weekCode: "1x", treadDepth: 1.5 as never },
        texts,
        2026
      ).map((issue) => issue.message)
    ).toEqual([texts.tire.weekFormat, texts.tire.tread]);
    expect(tireProblems({ size: "a", weekCode: "0130" }, texts, 2026)).toEqual([
      { field: "tire.weekCode", message: texts.tire.weekFuture },
    ]);
  });
});

describe("references, statuses, notices", () => {
  test("a reference is a type of another package and a UUIDv7", () => {
    const id = "0193a3c4-7e21-7a3b-9c4d-000000000001";
    expect(isRecordRef({ type: "workorder.work_order", id })).toBe(true);
    expect(isRecordRef({ type: "isemri", id })).toBe(false);
    expect(isRecordRef({ type: 1, id })).toBe(false);
    expect(isRecordRef({ type: "workorder.work_order", id: "1" })).toBe(false);
    expect(isRecordRef(null)).toBe(false);
    expect(isRecordRef("workorder.work_order")).toBe(false);
  });

  test("open statuses", () => {
    expect(
      ["received", "stored", "out", "released", "cancelled"].map((s) =>
        isOpenStatus(s as never)
      )
    ).toEqual([true, true, true, false, false]);
  });

  test("one notice at each full interval", () => {
    expect(expectedNotices(31, 15)).toBe(2);
    expect(expectedNotices(14, 15)).toBe(0);
    expect(expectedNotices(15, 15)).toBe(1);
    expect(expectedNotices(0, 15)).toBe(0);
    expect(expectedNotices(-3, 15)).toBe(0);
  });
});

describe("the custody fold", () => {
  const at = (minute: number) =>
    `2026-11-13T09:${String(minute).padStart(2, "0")}:00.000Z`;

  test("replays every kind in order", () => {
    expect(foldCustody([])).toBeNull();
    expect(
      foldCustody([
        { kind: "intake", occurredAt: at(0), binId: null },
        { kind: "place", occurredAt: at(1), binId: "b1" },
        { kind: "ready", occurredAt: at(2), binId: null },
        { kind: "take_out", occurredAt: at(3), binId: null },
        { kind: "place", occurredAt: at(4), binId: "b2" },
      ])
    ).toEqual({
      status: "stored",
      binId: "b2",
      statusAt: at(4),
      receivedAt: at(0),
      readyAt: at(2),
      closedAt: null,
    });
    expect(
      foldCustody([
        { kind: "intake", occurredAt: at(0), binId: null },
        { kind: "release", occurredAt: at(5), binId: null },
      ])
    ).toMatchObject({ status: "released", closedAt: at(5), binId: null });
    expect(
      foldCustody([
        { kind: "intake", occurredAt: at(0), binId: null },
        { kind: "cancel", occurredAt: at(6), binId: null },
      ])
    ).toMatchObject({ status: "cancelled", closedAt: at(6) });
  });

  test("lines a sync brought in without their intake still give a position", () => {
    expect(
      foldCustody([{ kind: "place", occurredAt: at(1), binId: "b1" }])
    ).toEqual({
      status: "stored",
      binId: "b1",
      statusAt: at(1),
      receivedAt: at(1),
      readyAt: null,
      closedAt: null,
    });
  });

  test("the waiting day: the earlier of ready and the day after the period, only while open", () => {
    expect(waitingSinceOf("stored", null, null)).toBeNull();
    expect(waitingSinceOf("stored", "2026-11-20", null)).toBe("2026-11-20");
    expect(waitingSinceOf("stored", null, "2027-04-15")).toBe("2027-04-16");
    expect(waitingSinceOf("out", "2026-11-20", "2027-04-15")).toBe(
      "2026-11-20"
    );
    expect(waitingSinceOf("stored", "2027-05-01", "2027-04-15")).toBe(
      "2027-04-16"
    );
    expect(waitingSinceOf("stored", null, "9999-12-31")).toBeNull();
    expect(waitingSinceOf("released", "2026-11-20", null)).toBeNull();
  });

  test("a day moved back, or before every day when it leaves the calendar", () => {
    expect(daysBefore("2026-11-13", 13)).toBe("2026-10-31");
    expect(daysBefore("0001-01-05", 10)).toBe("0000-00-00");
  });
});

describe("texts, the refusal and the bridge's methods", () => {
  test("a program replaces any sentence; marks are filled", () => {
    const texts = mergeSafekeepingTexts({ bins: { occupied: "{code} dolu" } });
    expect(texts.bins.occupied).toBe("{code} dolu");
    expect(texts.bins.notLeaf).toBe(SAFEKEEPING_TEXTS.bins.notLeaf);
    expect(fillText("{a} ve {b}", { a: 1 })).toBe("1 ve {b}");
    expect(fillText("{a}")).toBe("{a}");
  });

  test("the refusal crosses a process with its class, code, fields and details", () => {
    const error = new SafekeepingError("Yanlış etiket", "BLOCKED", {
      fields: [{ field: "labelScan", message: "Yanlış etiket" }],
      details: { reason: "unknown" },
    });
    expect(error.name).toBe("SafekeepingError");
    const revived = reviveSafekeepingError(JSON.parse(JSON.stringify(error)));
    expect(revived).toBeInstanceOf(SafekeepingError);
    expect([revived.code, revived.fields, revived.details]).toEqual([
      "BLOCKED",
      error.fields,
      { reason: "unknown" },
    ]);
    expect(isSafekeepingError(revived)).toBe(true);
    expect(isSafekeepingError(new Error("x"))).toBe(false);
    expect(new SafekeepingError("x", "INVALID").fields).toEqual([]);
  });

  test("every write is a method", () => {
    for (const write of SAFEKEEPING_WRITES)
      expect(SAFEKEEPING_METHODS).toContain(write);
    expect(new Set(SAFEKEEPING_METHODS).size).toBe(SAFEKEEPING_METHODS.length);
  });
});
