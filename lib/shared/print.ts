import { uniqueKey } from "@handijitcom/data";
import type { Qty4 } from "@handijitcom/decimal";
import type { TemplateDefinition } from "@handijitcom/doc-template";
import type { DocumentCompany } from "@handijitcom/document-theme";
import { toLowerTr } from "@handijitcom/tr";

import type {
  Bin,
  CustodyEvent,
  Item,
  Period,
  TireSeason,
  Verification,
} from "../types/model";
import { SAFEKEEPING_TEXTS } from "./texts";
import type { SafekeepingTexts } from "./texts";

// The slips and labels of the module as `@handijitcom/doc-template` templates (ORTAK §15: the
// look, the papers, the letterhead and the footer are `@handijitcom/document-theme`'s; only the
// user's company is printed). A program installs `safekeepingTemplates()` in its template store
// and renders the data the builders below give; a user may change an installed template like any
// other. The days are formatted by the template language in the company's time zone.

/** The printed layouts: each slip on an A5 sheet and an 80 mm roll, and the labels. */
type SafekeepingLayout =
  | "intake"
  | "intakeRoll"
  | "release"
  | "releaseRoll"
  | "pick"
  | "pickRoll"
  | "itemLabel"
  | "itemLabelLarge"
  | "binLabel";

/** The key each layout is installed under in the program's template store. */
const SAFEKEEPING_TEMPLATE_KEYS: Readonly<Record<SafekeepingLayout, string>> =
  Object.freeze({
    intake: "safekeeping.intake",
    intakeRoll: "safekeeping.intake-80",
    release: "safekeeping.release",
    releaseRoll: "safekeeping.release-80",
    pick: "safekeeping.pick",
    pickRoll: "safekeeping.pick-80",
    itemLabel: "safekeeping.item-label-60x40",
    itemLabelLarge: "safekeeping.item-label-100x50",
    binLabel: "safekeeping.bin-label-60x40",
  });

/** The business printed at the head of a slip: `@handijitcom/document-theme`'s. */
type PrintCompany = DocumentCompany;

/** A tyre set as a slip shows it: the season and the rim in words. */
type TirePrint = {
  size: string;
  brand: string;
  season: string;
  weekCode: string;
  tread: Qty4 | null;
  hasTread: boolean;
  rim: string;
  loadIndex: string;
};

/** What the intake slip's templates read (`intakePrintData`). */
type IntakePrintData = {
  company: PrintCompany;
  document: { title: string; subtitle: string };
  label: string;
  owner: string;
  /** The instant it was received (the template prints its company day). */
  received: string;
  pieces: number;
  bin: string;
  goods: string;
  tire: TirePrint | null;
  period: { season: string; startsOn: string; endsOn: string } | null;
  plannedOutOn: string;
  note: string;
};

/** What the hand-back slip's templates read (`releasePrintData`). */
type ReleasePrintData = {
  company: PrintCompany;
  document: { title: string; subtitle: string };
  label: string;
  owner: string;
  received: string;
  released: string;
  pieces: number;
  goods: string;
  handedTo: string;
  verification: string;
};

/** What the pick list's templates read (`pickListPrintData`). */
type PickListPrintData = {
  company: PrintCompany;
  document: { title: string; subtitle: string };
  count: number;
  items: {
    bin: string;
    label: string;
    owner: string;
    goods: string;
    pieces: number;
  }[];
};

/** The fields of an item label: the code, the owner, two lines of goods and the day received. */
type ItemLabelData = {
  label: string;
  owner: string;
  line1: string;
  line2: string;
  received: string;
};

/** The fields of a bin label: its code, its zone and the code it is scanned by. */
type BinLabelData = { code: string; zone: string; scan: string };

/** Options of the data builders. */
type PrintOptions = {
  /** The owner's name as printed (the item's display copy by default). */
  owner?: string;
  /** Default `SAFEKEEPING_TEXTS`. */
  texts?: SafekeepingTexts;
};

/** Options of the slips' data: the program's own company (`data_company`). */
type SlipOptions = PrintOptions & { company: PrintCompany };

const seasonWord = (
  season: TireSeason | null,
  p: SafekeepingTexts["print"]
): string =>
  season === null
    ? ""
    : season === "summer"
      ? p.seasonSummer
      : season === "winter"
        ? p.seasonWinter
        : p.seasonAll;

/** What a slip shows of the goods: a tyre set's size and brand, or the description. */
const goodsOf = (item: Item): string =>
  item.tire === null
    ? item.description
    : [item.tire.size, item.tire.brand].filter((part) => part !== "").join(" ");

/** The fields of the item label templates for one item. */
const itemLabelData = (
  item: Item,
  { owner, texts = SAFEKEEPING_TEXTS }: PrintOptions = {}
): ItemLabelData => {
  const p = texts.print;
  const tire = item.tire;
  const pieces = `${String(item.pieceCount)} ${toLowerTr(p.pieces)}`;
  return {
    label: item.labelCode,
    owner: owner ?? item.accountName,
    line1: tire === null ? item.description : goodsOf(item),
    line2:
      tire === null
        ? pieces
        : [
            pieces,
            seasonWord(tire.season, p),
            tire.weekCode === "" ? "" : `DOT ${tire.weekCode}`,
            tire.withRim ? p.withRim : p.withoutRim,
          ]
            .filter((part) => part !== "")
            .join(" · "),
    received: item.receivedAt,
  };
};

/**
 * The fields of the bin label for one bin. `scan` is the code folded to capital ASCII letters
 * (`Ş-01` → `S-01`): Code 128 carries no Turkish letter, and a scan is matched by that same
 * folded key, so the bar code finds the bin whatever letters its code has.
 */
const binLabelData = (bin: Pick<Bin, "code" | "zone">): BinLabelData => ({
  code: bin.code,
  zone: bin.zone,
  scan: uniqueKey(bin.code),
});

/**
 * An item as the intake slip's data (emanet fişi): the label, the owner, the day, the pieces,
 * the bin, a tyre set's columns, the storage period and the planned day out. Render it under
 * `SAFEKEEPING_TEMPLATE_KEYS.intake` (A5) or `.intakeRoll` (80 mm).
 */
const intakePrintData = (
  item: Item,
  {
    company,
    owner,
    texts = SAFEKEEPING_TEXTS,
    period = null,
  }: SlipOptions & {
    /** The storage period the slip names, when there is one. */
    period?: Pick<Period, "startsOn" | "endsOn" | "seasonLabel"> | null;
  }
): IntakePrintData => {
  const p = texts.print;
  const tire = item.tire;
  return {
    company,
    document: { title: p.intakeTitle, subtitle: item.labelCode },
    label: item.labelCode,
    owner: owner ?? item.accountName,
    received: item.receivedAt,
    pieces: item.pieceCount,
    bin: item.bin?.code ?? "",
    goods: item.description,
    tire:
      tire === null
        ? null
        : {
            size: tire.size,
            brand: tire.brand,
            season: seasonWord(tire.season, p),
            weekCode: tire.weekCode,
            tread: tire.treadDepth,
            hasTread: tire.treadDepth !== null,
            rim: tire.withRim ? p.withRim : p.withoutRim,
            loadIndex: tire.loadIndex,
          },
    period:
      period === null
        ? null
        : {
            season: period.seasonLabel,
            startsOn: period.startsOn,
            endsOn: period.endsOn,
          },
    plannedOutOn: item.plannedOutOn ?? "",
    note: item.note,
  };
};

const verificationWord = (
  verification: Verification,
  p: SafekeepingTexts["print"]
): string =>
  verification === "override" ? p.verifiedOverride : p.verifiedScan;

/**
 * An item and its hand-back line as the hand-back slip's data (teslim fişi): the label, the
 * owner, the goods, when and to whom it was handed back and whether the label was scanned.
 * Render it under `SAFEKEEPING_TEMPLATE_KEYS.release` (A5) or `.releaseRoll` (80 mm).
 */
const releasePrintData = (
  item: Item,
  {
    company,
    owner,
    texts = SAFEKEEPING_TEXTS,
    release,
  }: SlipOptions & {
    release: Pick<CustodyEvent, "occurredAt" | "handedTo" | "verification">;
  }
): ReleasePrintData => {
  const p = texts.print;
  return {
    company,
    document: { title: p.releaseTitle, subtitle: item.labelCode },
    label: item.labelCode,
    owner: owner ?? item.accountName,
    received: item.receivedAt,
    released: release.occurredAt,
    pieces: item.pieceCount,
    goods: goodsOf(item),
    handedTo: release.handedTo,
    verification: verificationWord(release.verification, p),
  };
};

/**
 * The items to bring out as the pick list's data (hazırlık listesi), in the order given (the
 * service's `pickList` answers them in pick order): each item's bin, label, owner and goods.
 * Render it under `SAFEKEEPING_TEMPLATE_KEYS.pick` (A5) or `.pickRoll` (80 mm).
 */
const pickListPrintData = (
  items: readonly Item[],
  {
    company,
    texts = SAFEKEEPING_TEXTS,
    title,
  }: Omit<SlipOptions, "owner"> & { title?: string }
): PickListPrintData => {
  const p = texts.print;
  return {
    company,
    document: {
      title: title ?? p.pickTitle,
      subtitle: `${p.pickCount}: ${String(items.length)}`,
    },
    count: items.length,
    items: items.map((item) => ({
      bin: item.bin?.code ?? `(${p.noBin})`,
      label: item.labelCode,
      owner: item.accountName,
      goods: goodsOf(item),
      pieces: item.pieceCount,
    })),
  };
};

// A heading goes into the template's text: written as HTML, and never read as a tag of the
// template language.
const text = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{\{/g, "\\{{");

/**
 * The slips and labels for `@handijitcom/doc-template`: the intake slip, the hand-back slip and
 * the pick list on an A5 sheet and an 80 mm roll (the theme's letterhead, field boxes, table,
 * signature boxes and footer), the item label on 60 × 40 and 100 × 50 mm and the bin label on
 * 60 × 40 mm (the theme's label blocks, a Code 128 bar code). Their headings are the texts'
 * (`SAFEKEEPING_TEXTS.print` by default). `signatures: false` leaves the slips' signature boxes
 * (Teslim eden, Teslim alan) out, for a program that takes no signature on paper.
 */
const safekeepingTemplates = (
  texts: SafekeepingTexts = SAFEKEEPING_TEXTS,
  { signatures = true }: { readonly signatures?: boolean } = {}
): Readonly<Record<SafekeepingLayout, TemplateDefinition>> => {
  const p = texts.print;
  const field = (label: string, value: string, span = ""): string =>
    `<div class="hd-field${span}"><span class="hd-field__label">${text(label)}</span><span class="hd-field__value">${value}</span></div>`;
  const signs = (first: string, second: string): string =>
    signatures
      ? `<div class="hd-signs"><div><span class="hd-sign__title">${text(first)}</span></div><div><span class="hd-sign__title">${text(second)}</span></div></div>`
      : "";
  const intake = `{{> letterhead}}
<div class="hd-boxes">
${field(p.label, "{{label}}", " hd-field--key")}
${field(p.owner, '<span class="hd-text">{{owner}}</span>', " hd-field--2")}
${field(p.received, "{{received | day}}")}
${field(p.pieces, "{{pieces | number}}")}
{{#if bin}}${field(p.bin, "{{bin}}")}{{/if}}
{{#if goods}}${field(p.goods, '<span class="hd-text">{{goods}}</span>', " hd-field--2")}{{/if}}
{{#if tire}}
${field(p.tire, "{{tire.size}}", " hd-field--accent")}
{{#if tire.brand}}${field(p.brand, "{{tire.brand}}")}{{/if}}
{{#if tire.season}}${field(p.season, "{{tire.season}}")}{{/if}}
{{#if tire.weekCode}}${field(p.week, "{{tire.weekCode}}")}{{/if}}
{{#if tire.hasTread}}${field(p.tread, '{{tire.tread | quantity:1:"mm"}}')}{{/if}}
${field(p.rim, "{{tire.rim}}")}
{{#if tire.loadIndex}}${field(p.loadIndex, "{{tire.loadIndex}}")}{{/if}}
{{/if}}
{{#if period}}${field(p.period, "{{period.season}} {{period.startsOn | day}} – {{period.endsOn | day}}", " hd-field--2")}{{/if}}
{{#if plannedOutOn}}${field(p.plannedOut, "{{plannedOutOn | day}}")}{{/if}}
{{#if note}}${field(p.note, '<span class="hd-text">{{note}}</span>', " hd-field--2")}{{/if}}
</div>
<p class="hd-center"><img class="hd-code" src="{{label | barcode}}"></p>
<p class="hd-note">${text(p.footer)}</p>
${signs(p.deliverer, p.receiver)}
{{> footer}}`;
  const release = `{{> letterhead}}
<div class="hd-boxes">
${field(p.label, "{{label}}", " hd-field--key")}
${field(p.owner, '<span class="hd-text">{{owner}}</span>', " hd-field--2")}
{{#if goods}}${field(p.goods, '<span class="hd-text">{{goods}}</span>', " hd-field--2")}{{/if}}
${field(p.pieces, "{{pieces | number}}")}
${field(p.received, "{{received | day}}")}
${field(p.released, "{{released | datetime}}")}
{{#if handedTo}}${field(p.handedTo, '<span class="hd-text">{{handedTo}}</span>')}{{/if}}
${field(p.verification, "{{verification}}")}
</div>
<p class="hd-note">${text(p.releaseFooter)}</p>
${signs(p.deliverer, p.receiver)}
{{> footer}}`;
  const pick = `{{> letterhead}}
<table class="hd-table">
<thead><tr><th>${text(p.bin)}</th><th>${text(p.label)}</th><th>${text(p.owner)}</th><th>${text(p.goods)}</th><th class="num">${text(p.pieces)}</th></tr></thead>
<tbody>
{{#each items as line}}<tr><td>{{line.bin}}</td><td>{{line.label}}</td><td>{{line.owner}}</td><td>{{line.goods}}</td><td class="num">{{line.pieces | number}}</td></tr>{{/each}}
</tbody>
</table>
{{> footer}}`;
  const itemLabel = (large: boolean): string => `<div class="hd-label">
<div class="hd-label__title">{{label}}</div>
<div class="hd-label__text">{{owner}}</div>
<div class="hd-label__text">{{line1}}</div>
<div class="hd-label__text">{{line2}}</div>
<div class="hd-label__code"><img src="{{label | barcode}}">${large ? '<img src="{{label | qr}}">' : ""}</div>
<div class="hd-label__meta"><span>${text(p.received)}</span><span>{{received | day}}</span></div>
</div>`;
  const binLabel = `<div class="hd-label">
<div class="hd-label__title">{{code}}</div>
<div class="hd-label__text">{{zone}}</div>
<div class="hd-label__code"><img src="{{scan | barcode}}"></div>
</div>`;
  const definition = (
    layout: SafekeepingLayout,
    name: string,
    kind: string,
    source: string,
    paper: TemplateDefinition["paper"]
  ): TemplateDefinition => ({
    key: SAFEKEEPING_TEMPLATE_KEYS[layout],
    name,
    kind,
    source,
    paper,
  });
  return Object.freeze({
    intake: definition("intake", p.intakeName, "receipt", intake, "A5"),
    intakeRoll: definition(
      "intakeRoll",
      p.intakeRollName,
      "receipt",
      intake,
      "receipt-80"
    ),
    release: definition("release", p.releaseName, "receipt", release, "A5"),
    releaseRoll: definition(
      "releaseRoll",
      p.releaseRollName,
      "receipt",
      release,
      "receipt-80"
    ),
    pick: definition("pick", p.pickName, "report", pick, "A5"),
    pickRoll: definition(
      "pickRoll",
      p.pickRollName,
      "report",
      pick,
      "receipt-80"
    ),
    itemLabel: definition(
      "itemLabel",
      p.itemLabelName,
      "label",
      itemLabel(false),
      "label-60x40"
    ),
    itemLabelLarge: definition(
      "itemLabelLarge",
      p.itemLabelLargeName,
      "label",
      itemLabel(true),
      "label-100x50"
    ),
    binLabel: definition(
      "binLabel",
      p.binLabelName,
      "label",
      binLabel,
      "label-60x40"
    ),
  });
};

export {
  binLabelData,
  intakePrintData,
  itemLabelData,
  pickListPrintData,
  releasePrintData,
  SAFEKEEPING_TEMPLATE_KEYS,
  safekeepingTemplates,
};
export type {
  BinLabelData,
  IntakePrintData,
  ItemLabelData,
  PickListPrintData,
  PrintCompany,
  PrintOptions,
  ReleasePrintData,
  SafekeepingLayout,
  SlipOptions,
  TirePrint,
};
