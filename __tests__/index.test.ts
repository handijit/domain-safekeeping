import { describe, expect, test } from "vitest";

import * as pure from "../lib/index";
import * as sqlite from "../lib/sqlite";
import * as testing from "../lib/testing";

const names = (module: object): string[] => Object.keys(module).sort();

// The sentinel of the public contract: a name that appears or disappears here is a release
// decision (minor or major), never an accident.
describe("the public API", () => {
  test("sentinel: the pure entry exports exactly its documented names", () => {
    expect(names(pure)).toEqual(
      [
        "BUILT_IN_TYPES",
        "CUSTODY_KINDS",
        "DEFAULT_NOTICE_STEPS",
        "ITEM_STATUSES",
        "LABEL_REFUSALS",
        "LIMITS",
        "NOTICE_CHANNELS",
        "OPEN_STATUSES",
        "TIRE_SEASONS",
        "TIRE_TYPE",
        "VERIFICATIONS",
        "isSafekeepingError",
        "reviveSafekeepingError",
        "SAFEKEEPING_REFUSAL_CODES",
        "SafekeepingError",
        "safekeepingError",
        "SAFEKEEPING_METHODS",
        "SAFEKEEPING_WRITES",
        "binLabelData",
        "intakePrintData",
        "itemLabelData",
        "pickListPrintData",
        "releasePrintData",
        "SAFEKEEPING_TEMPLATE_KEYS",
        "safekeepingTemplates",
        "daysBefore",
        "dueNoticeStep",
        "expectedNotices",
        "foldCustody",
        "isMonthDay",
        "isOpenStatus",
        "isRecordRef",
        "labelKey",
        "labelProblem",
        "normalizeTireSize",
        "noticeStepsProblem",
        "tireProblems",
        "waitingSinceOf",
        "weekCodeProblem",
        "zonesFor",
        "fillText",
        "mergeSafekeepingTexts",
        "SAFEKEEPING_TEXTS",
      ].sort()
    );
  });

  test("sentinel: the sqlite entry exports exactly its documented names", () => {
    expect(names(sqlite)).toEqual(
      [
        "createSafekeepingService",
        "migrateSafekeepingSchema",
        "SAFEKEEPING_MODULE",
        "SAFEKEEPING_SCHEMA_SQL",
        "SAFEKEEPING_SCHEMA_STEPS",
        "SAFEKEEPING_SCHEMA_VERSION",
        "SAFEKEEPING_TABLES",
        "safekeepingSchemaVersion",
      ].sort()
    );
  });

  test("sentinel: the testing entry exports exactly its documented names", () => {
    expect(names(testing)).toEqual(["safekeepingInvariants"]);
  });

  test("the module as an engine's chain takes it, and the refusal codes ORTAK §10 names", () => {
    expect(sqlite.SAFEKEEPING_MODULE).toMatchObject({
      name: "safekeeping",
      layer: "domain",
      after: ["party", "stock"],
    });
    expect(
      sqlite.SAFEKEEPING_MODULE.tables.map((table) => table.name)
    ).toContain("safekeeping_schema");
    expect(new Set(Object.values(pure.SAFEKEEPING_REFUSAL_CODES))).toEqual(
      new Set(["INVALID", "NOT_FOUND", "WRONG_STATUS", "CONFLICT", "BLOCKED"])
    );
    const error = pure.safekeepingError("invalid", "x", {
      fields: [{ field: "a", message: "x" }],
    });
    expect([error.code, error.fields, error.details]).toEqual([
      "INVALID",
      [{ field: "a", message: "x" }],
      { reason: "invalid" },
    ]);
  });

  test("the closed lists hold what the tables' CHECKs hold", () => {
    expect(pure.BUILT_IN_TYPES).toEqual(["tire_set", "general"]);
    expect(pure.TIRE_TYPE).toBe("tire_set");
    expect(pure.CUSTODY_KINDS).toEqual([
      "intake",
      "place",
      "take_out",
      "ready",
      "release",
      "cancel",
    ]);
    expect(pure.ITEM_STATUSES).toEqual([
      "received",
      "stored",
      "out",
      "released",
      "cancelled",
    ]);
    expect(pure.OPEN_STATUSES).toEqual(["received", "stored", "out"]);
    expect(pure.VERIFICATIONS).toEqual(["none", "scan", "override"]);
    expect(pure.LABEL_REFUSALS).toEqual(["empty", "unknown", "other_item"]);
    for (const list of [
      pure.CUSTODY_KINDS,
      pure.ITEM_STATUSES,
      pure.VERIFICATIONS,
      pure.NOTICE_CHANNELS,
      pure.TIRE_SEASONS,
    ])
      for (const value of list)
        expect(sqlite.SAFEKEEPING_SCHEMA_SQL).toContain(`'${value}'`);
  });
});
