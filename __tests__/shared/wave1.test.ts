import { describe, expect, test } from "vitest";

import {
  DEFAULT_NOTICE_STEPS,
  dueNoticeStep,
  LIMITS,
  noticeStepsProblem,
  zonesFor,
} from "../../lib";
import type { ZoneRule } from "../../lib";

describe("the notice schedule's rules", () => {
  test("the latest step reached is due, once, and a late run never tells the missed steps", () => {
    const steps = DEFAULT_NOTICE_STEPS;
    expect(dueNoticeStep(0, steps, null)).toBeNull();
    expect(dueNoticeStep(6, steps, null)).toBeNull();
    expect(dueNoticeStep(7, steps, null)).toBe(7);
    expect(dueNoticeStep(7, steps, 7)).toBeNull();
    expect(dueNoticeStep(14, steps, 7)).toBeNull();
    expect(dueNoticeStep(15, steps, 7)).toBe(15);
    expect(dueNoticeStep(29, steps, 15)).toBeNull();
    expect(dueNoticeStep(30, steps, 15)).toBe(30);
    expect(dueNoticeStep(400, steps, 30)).toBeNull();
    // A schedule that ran late: day 20 without a notice tells step 15, never 7 afterwards.
    expect(dueNoticeStep(20, steps, null)).toBe(15);
    expect(dueNoticeStep(21, steps, 15)).toBeNull();
    // A step told under another schedule (a later one) covers the earlier steps.
    expect(dueNoticeStep(16, steps, 20)).toBeNull();
    expect(dueNoticeStep(-3, steps, null)).toBeNull();
  });

  test("a schedule is whole days from 1 to the limit, strictly ascending, at most ten", () => {
    expect(noticeStepsProblem([7, 15, 30])).toBeNull();
    expect(noticeStepsProblem([1])).toBeNull();
    expect(noticeStepsProblem([LIMITS.days])).toBeNull();
    expect(noticeStepsProblem([])).toBe("empty");
    expect(noticeStepsProblem([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toBeNull();
    expect(noticeStepsProblem([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])).toBe(
      "many"
    );
    expect(noticeStepsProblem([0])).toBe("order");
    expect(noticeStepsProblem([LIMITS.days + 1])).toBe("order");
    expect(noticeStepsProblem([7, 7])).toBe("order");
    expect(noticeStepsProblem([15, 7])).toBe("order");
    expect(noticeStepsProblem([7.5])).toBe("order");
  });
});

describe("zone rules", () => {
  const rules: ZoneRule[] = [
    { type: "tire_set", withRim: true, sizes: ["r17", "R18"], zones: ["B"] },
    { type: "tire_set", withRim: true, zones: ["A-jant"] },
    { type: "tire_set", sizes: ["225/"], zones: ["genis"] },
    { type: "cihaz", zones: ["cihaz"] },
  ];

  test("the first rule whose every condition holds names the zones", () => {
    expect(
      zonesFor({ type: "tire_set", size: "225/45  r17", withRim: true }, rules)
    ).toEqual(["B"]);
    expect(
      zonesFor({ type: "tire_set", size: "205/55 R16", withRim: true }, rules)
    ).toEqual(["A-jant"]);
    expect(
      zonesFor({ type: "tire_set", size: "225/45 R17", withRim: false }, rules)
    ).toEqual(["genis"]);
    expect(zonesFor({ type: "cihaz" }, rules)).toEqual(["cihaz"]);
  });

  test("no suiting rule, no zones: every zone is open", () => {
    expect(
      zonesFor({ type: "tire_set", size: "205/55 R16", withRim: null }, rules)
    ).toBeNull();
    expect(zonesFor({ type: "general" }, rules)).toBeNull();
    expect(zonesFor({ type: "tire_set" }, [])).toBeNull();
    // An empty size pattern matches nothing; a rule without conditions matches everything.
    expect(
      zonesFor({ type: "general", size: "X" }, [{ sizes: [" "], zones: ["Z"] }])
    ).toBeNull();
    expect(zonesFor({ type: "general" }, [{ zones: ["Z"] }])).toEqual(["Z"]);
  });
});
