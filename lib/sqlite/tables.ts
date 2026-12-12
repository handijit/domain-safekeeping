import { defineTable, schemaTable } from "@handijitcom/data";

const PREFIX = "safekeeping_";

// The module's tables as `@handijitcom/data`'s table registry knows them (ORTAK §2): each
// one's class, its columns with their types and scales, its folded business key. The store,
// the sync and the export archive read these declarations; `SAFEKEEPING_SCHEMA_SQL` makes the
// same tables.

const item = defineTable({
  name: "safekeeping_item",
  prefix: PREFIX,
  class: "main",
  columns: {
    type: { type: "text", specName: "tur" },
    warehouse_id: {
      type: "id",
      references: "stock_warehouse",
      specName: "depo",
    },
    account_id: {
      type: "id",
      references: "party_account",
      specName: "hesap_id",
    },
    label_code: { type: "text", specName: "etiket_kodu" },
    label_key: { type: "text", businessKey: "label_code" },
    description: { type: "text", specName: "aciklama" },
    piece_count: { type: "integer", specName: "adet" },
    job_type: { type: "text", nullable: true },
    job_id: { type: "id", nullable: true, specName: "is_emri_id" },
    asset_type: { type: "text", nullable: true },
    asset_id: { type: "id", nullable: true, specName: "nesne_id" },
    tire_size: { type: "text", nullable: true, specName: "ebat" },
    tire_brand: { type: "text", nullable: true, specName: "marka" },
    tire_season: { type: "text", nullable: true, specName: "takim_turu" },
    tire_week: { type: "text", nullable: true, specName: "uretim_haftasi" },
    tire_tread: {
      type: "integer",
      nullable: true,
      scale: "qty4",
      specName: "dis_derinligi",
    },
    tire_with_rim: { type: "boolean", nullable: true, specName: "jantli" },
    tire_load_index: { type: "text", nullable: true, specName: "yuk_endeksi" },
    note: { type: "text", specName: "not" },
    planned_out_on: {
      type: "date",
      nullable: true,
      specName: "planlanan_cikis",
    },
  },
  search: ["label_code", "description", "tire_size", "tire_brand"],
  description:
    "A safekeeping record: one owner's goods kept in a warehouse, its label (unique among live records), its job and object, a tyre set's columns and its planned day out.",
});

const custody = defineTable({
  name: "safekeeping_custody",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    item_id: {
      type: "id",
      references: "safekeeping_item",
      specName: "emanet_id",
    },
    kind: { type: "text", specName: "hareket" },
    occurred_at: { type: "instant", specName: "zaman" },
    bin_location_id: {
      type: "id",
      nullable: true,
      references: "stock_location",
      specName: "raf_id",
    },
    scanned_bin: { type: "text" },
    scanned_label: { type: "text" },
    verification: { type: "text" },
    handed_to: { type: "text", specName: "teslim_alan" },
    reason: { type: "text", specName: "neden" },
    note: { type: "text", specName: "not" },
  },
  description:
    "The intake and hand-back ledger: intake, placement, take-out, ready, hand-back and cancellation, with what was scanned; never changed.",
});

const notice = defineTable({
  name: "safekeeping_notice",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    item_id: {
      type: "id",
      references: "safekeeping_item",
      specName: "emanet_id",
    },
    sent_at: { type: "instant", specName: "tarih" },
    channel: { type: "text", specName: "kanal" },
    recipient: { type: "text", specName: "alici" },
    body: { type: "text", specName: "metin" },
    message_type: { type: "text", nullable: true },
    message_id: { type: "id", nullable: true },
    note: { type: "text", specName: "not" },
    step_days: { type: "integer", nullable: true, specName: "adim" },
    step_since: { type: "date", nullable: true },
  },
  description:
    "The notice log of an item waiting for its owner: when, through which channel, to whom and what, and the schedule's step it answered (one per step of a stint); never changed.",
});

const period = defineTable({
  name: "safekeeping_period",
  prefix: PREFIX,
  class: "main",
  columns: {
    item_id: {
      type: "id",
      references: "safekeeping_item",
      specName: "emanet_id",
    },
    starts_on: { type: "date", specName: "baslangic" },
    ends_on: { type: "date", specName: "bitis" },
    season_label: { type: "text", specName: "sezon" },
    charge_type: { type: "text", nullable: true },
    charge_id: { type: "id", nullable: true },
    note: { type: "text", specName: "not" },
  },
  description:
    "A seasonal storage period of an item; its fee is charged where `charge_type`/`charge_id` point (a storage contract's fee, a work order line).",
});

const position = defineTable({
  name: "safekeeping_position",
  prefix: PREFIX,
  class: "derived",
  key: ["item_id"],
  columns: {
    item_id: { type: "id", references: "safekeeping_item" },
    warehouse_id: { type: "id", references: "stock_warehouse" },
    status: { type: "text", specName: "durum" },
    bin_location_id: {
      type: "id",
      nullable: true,
      references: "stock_location",
    },
    status_at: { type: "instant" },
    received_at: { type: "instant", specName: "giris" },
    ready_on: { type: "date", nullable: true },
    period_end_on: { type: "date", nullable: true },
    waiting_since: { type: "date", nullable: true },
    closed_at: { type: "instant", nullable: true, specName: "cikis" },
  },
  description:
    "Where each item stands, replayed from its custody lines and periods: status, bin, the day it started waiting; rebuilt at will, never synced.",
});

const searchRow = defineTable({
  name: "safekeeping_search_row",
  prefix: PREFIX,
  class: "auxiliary",
  key: ["rowid"],
  columns: {
    rowid: { type: "integer" },
    item_id: { type: "id" },
  },
  description:
    "This installation's integer key of an item in the full-text index (`safekeeping_item_fts`), explicit so a VACUUM keeps it.",
});

/** Every table of the module, in sync order (a referenced table before its referrers). */
const SAFEKEEPING_TABLES = Object.freeze({
  item,
  custody,
  notice,
  period,
  position,
  searchRow,
  schema: schemaTable(PREFIX),
});

export { SAFEKEEPING_TABLES };
