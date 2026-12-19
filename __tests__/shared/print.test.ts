import { renderDocument } from "@handijitcom/doc-template";
import { describe, expect, test } from "vitest";

import {
  binLabelData,
  intakePrintData,
  itemLabelData,
  mergeSafekeepingTexts,
  pickListPrintData,
  releasePrintData,
  SAFEKEEPING_TEMPLATE_KEYS,
  safekeepingTemplates,
} from "../../lib";
import type { Item, SafekeepingLayout } from "../../lib";

const ITEM: Item = {
  id: "0193a3c4-7e21-7a3b-9c4d-000000000001" as Item["id"],
  version: 1,
  type: "tire_set",
  warehouseId: "0193a3c4-7e21-7a3b-9c4d-000000000002" as Item["warehouseId"],
  accountId: "0193a3c4-7e21-7a3b-9c4d-000000000003" as Item["accountId"],
  accountName: "Mehmet Öz",
  labelCode: "E000123",
  description: "",
  pieceCount: 4,
  job: null,
  asset: null,
  tire: {
    size: "205/55 R16",
    brand: "Michelin",
    season: "winter",
    weekCode: "2324",
    treadDepth: 65_000 as never,
    withRim: true,
    loadIndex: "91V",
  },
  note: "",
  plannedOutOn: null,
  status: "released",
  bin: null,
  statusAt: "2026-11-13T09:00:00.000Z",
  receivedAt: "2026-04-01T09:00:00.000Z",
  readyOn: null,
  periodEndOn: null,
  waitingSince: null,
  closedAt: "2026-11-13T09:00:00.000Z",
  createdAt: "2026-04-01T09:00:00.000Z",
  updatedAt: "2026-11-13T09:00:00.000Z",
};
const company = {
  name: "Örnek Oto Ltd.",
  taxOffice: "Kadıköy",
  taxNumber: "1000031676",
};

const PLAIN: Item = {
  ...ITEM,
  type: "general",
  tire: null,
  description: "Akü <12V>",
  pieceCount: 1,
  bin: {
    id: "0193a3c4-7e21-7a3b-9c4d-000000000009" as never,
    code: "R1-01",
    zone: "A",
  },
  plannedOutOn: "2026-12-01",
  note: "Kutusuyla",
};

/** A layout rendered through doc-template with the data given: the page's HTML. */
const render = (layout: SafekeepingLayout, data: object): string => {
  const result = renderDocument(
    safekeepingTemplates()[layout].source,
    data as never,
    {
      title: layout,
      stylesheet: "",
    }
  );
  expect(result.missing, layout).toEqual([]);
  return result.html;
};

describe("the templates", () => {
  test("every layout under its key, on the theme's papers, in its kind", () => {
    const templates = safekeepingTemplates();
    expect(
      Object.entries(templates).map(([layout, t]) => [
        layout,
        t.key,
        t.paper,
        t.kind,
      ])
    ).toEqual([
      ["intake", "safekeeping.intake", "A5", "receipt"],
      ["intakeRoll", "safekeeping.intake-80", "receipt-80", "receipt"],
      ["release", "safekeeping.release", "A5", "receipt"],
      ["releaseRoll", "safekeeping.release-80", "receipt-80", "receipt"],
      ["pick", "safekeeping.pick", "A5", "report"],
      ["pickRoll", "safekeeping.pick-80", "receipt-80", "report"],
      ["itemLabel", "safekeeping.item-label-60x40", "label-60x40", "label"],
      [
        "itemLabelLarge",
        "safekeeping.item-label-100x50",
        "label-100x50",
        "label",
      ],
      ["binLabel", "safekeeping.bin-label-60x40", "label-60x40", "label"],
    ]);
    expect(Object.values(SAFEKEEPING_TEMPLATE_KEYS)).toEqual(
      Object.values(templates).map((t) => t.key)
    );
    // A program's words are the headings; a heading is never read as the template language.
    const own = safekeepingTemplates(
      mergeSafekeepingTexts({
        print: { label: "Kod {{x}} <b>", intakeName: "Takım fişi" },
      })
    );
    expect(own.intake.name).toBe("Takım fişi");
    expect(own.intake.source).toContain("Kod \\{{x}} &lt;b&gt;");
    // A program that takes no signature on paper prints the slips without their boxes.
    expect(templates.intake.source).toContain("hd-signs");
    const unsigned = safekeepingTemplates(undefined, {
      signatures: false,
    });
    for (const layout of [
      "intake",
      "intakeRoll",
      "release",
      "releaseRoll",
    ] as const)
      expect(unsigned[layout].source).not.toContain("hd-signs");
  });

  test("the intake slip: a tyre set with its columns, the period and the bar code", () => {
    const data = intakePrintData(ITEM, {
      company,
      period: {
        seasonLabel: "2026 kış",
        startsOn: "2026-11-13",
        endsOn: "2027-04-15",
      },
    });
    expect(data).toMatchObject({
      document: { title: "EMANET FİŞİ", subtitle: "E000123" },
      owner: "Mehmet Öz",
      tire: { season: "Kışlık", rim: "Jantlı", hasTread: true, tread: 65_000 },
      period: { season: "2026 kış" },
    });
    for (const layout of ["intake", "intakeRoll"] as const) {
      const html = render(layout, data);
      for (const part of [
        "Örnek Oto Ltd.",
        "E000123",
        "205/55 R16",
        "Michelin",
        "Kışlık",
        "2324",
        "6,5 mm",
        "91V",
        "Jantlı",
        "01.04.2026",
        "13.11.2026",
        "15.04.2027",
        "data:image/svg+xml",
      ])
        expect(html, part).toContain(part);
    }
    const plain = intakePrintData(PLAIN, { company, owner: "Ayşe" });
    expect(plain).toMatchObject({
      tire: null,
      period: null,
      bin: "R1-01",
      owner: "Ayşe",
    });
    const html = render("intake", plain);
    for (const part of [
      "Ayşe",
      "R1-01",
      "Akü &lt;12V&gt;",
      "01.12.2026",
      "Kutusuyla",
    ])
      expect(html, part).toContain(part);
    expect(html).not.toContain("Lastik");
    // A summer set without a measured tread or rims, an all-season one.
    const summer = intakePrintData(
      {
        ...ITEM,
        tire: {
          ...ITEM.tire!,
          season: "summer",
          treadDepth: null,
          withRim: false,
          brand: "",
          weekCode: "",
          loadIndex: "",
        },
      },
      { company }
    );
    expect(summer.tire).toMatchObject({
      season: "Yazlık",
      rim: "Jantsız",
      hasTread: false,
    });
    expect(render("intake", summer)).not.toContain("Diş derinliği");
    expect(
      intakePrintData(
        { ...ITEM, tire: { ...ITEM.tire!, season: "all_season" } },
        { company }
      ).tire?.season
    ).toBe("Dört mevsim");
    expect(
      intakePrintData(
        { ...ITEM, tire: { ...ITEM.tire!, season: null } },
        { company }
      ).tire?.season
    ).toBe("");
  });

  test("the hand-back slip: when, to whom and how it was confirmed", () => {
    const release = {
      occurredAt: "2026-11-13T09:00:00.000Z",
      handedTo: "Ayşe Öz",
      verification: "scan" as const,
    };
    const data = releasePrintData(ITEM, { company, release });
    expect(data).toMatchObject({
      goods: "205/55 R16 Michelin",
      verification: "Etiket okutuldu",
    });
    const html = render("releaseRoll", data);
    for (const part of [
      "TESLİM FİŞİ",
      "Ayşe Öz",
      "13.11.2026 12:00",
      "Emanetimi eksiksiz teslim aldım.",
    ])
      expect(html, part).toContain(part);
    const override = releasePrintData(PLAIN, {
      company,
      owner: "Ali",
      release: { ...release, handedTo: "", verification: "override" },
    });
    expect(override).toMatchObject({
      owner: "Ali",
      goods: "Akü <12V>",
      verification: "Etiketsiz teslim",
    });
    expect(render("release", override)).not.toContain(
      'Teslim alan</span><span class="hd-field__value"><span'
    );
  });

  test("the pick list: one row per item in the order given, a title of the program's", () => {
    const data = pickListPrintData([PLAIN, ITEM], { company });
    expect(data.document).toEqual({
      title: "HAZIRLIK LİSTESİ",
      subtitle: "Emanet sayısı: 2",
    });
    expect(data.items).toEqual([
      {
        bin: "R1-01",
        label: "E000123",
        owner: "Mehmet Öz",
        goods: "Akü <12V>",
        pieces: 1,
      },
      {
        bin: "(rafta değil)",
        label: "E000123",
        owner: "Mehmet Öz",
        goods: "205/55 R16 Michelin",
        pieces: 4,
      },
    ]);
    expect(render("pick", data)).toContain("(rafta değil)");
    expect(
      pickListPrintData([], { company, title: "Yarının takımları" }).document
        .title
    ).toBe("Yarının takımları");
  });

  test("the item and bin labels", () => {
    expect(itemLabelData(ITEM)).toEqual({
      label: "E000123",
      owner: "Mehmet Öz",
      line1: "205/55 R16 Michelin",
      line2: "4 adet · Kışlık · DOT 2324 · Jantlı",
      received: "2026-04-01T09:00:00.000Z",
    });
    expect(itemLabelData(PLAIN, { owner: "Ali" })).toMatchObject({
      owner: "Ali",
      line1: "Akü <12V>",
      line2: "1 adet",
    });
    expect(
      itemLabelData({
        ...ITEM,
        tire: { ...ITEM.tire!, season: null, weekCode: "", withRim: false },
      }).line2
    ).toBe("4 adet · Jantsız");
    expect(render("itemLabel", itemLabelData(ITEM))).toContain(
      "hd-label__title"
    );
    expect(
      render("itemLabelLarge", itemLabelData(ITEM)).match(/data:image/g)?.length
    ).toBe(2);
    expect(binLabelData({ code: "Ş-01", zone: "Kış" })).toEqual({
      code: "Ş-01",
      zone: "Kış",
      scan: "S-01",
    });
    expect(
      render("binLabel", binLabelData({ code: "Ş-01", zone: "Kış" }))
    ).toContain("Ş-01");
  });
});
