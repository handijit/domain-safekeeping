import { uniqueKey } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";

import { fillText, LIMITS, zonesFor } from "@handijitcom/domain-safekeeping";
import type {
  Bin,
  BinFit,
  BinGrid,
  Item,
  Occupancy,
  ShelfOccupancy,
  SuggestQuery,
  ZoneRule,
} from "@handijitcom/domain-safekeeping";

import { ITEM_SELECT, toItem } from "./context";
import type { Internals, ItemRow } from "./context";

// Bins are the leaves of @handijitcom/domain-stock's location tree: a location of the item's
// warehouse with no live child. The module reads the tree (the dependency's direction) and
// keeps no location table of its own; which bin holds which item is its position table.

type LocationRow = {
  id: string;
  warehouse_id: string;
  code: string;
  zone: string;
  parent_id: string | null;
  pick_order: number;
  status: string;
  children: number;
};

const LOCATION_SELECT = `SELECT l.id, l.warehouse_id, l.code, l.zone, l.parent_id, l.pick_order,
    l.status, (SELECT count(*) FROM stock_location c WHERE c.parent_id = l.id AND c.deleted_at IS NULL) AS children
  FROM stock_location l`;

const toBin = (row: LocationRow): Bin => ({
  id: row.id as Bin["id"],
  warehouseId: row.warehouse_id as Bin["warehouseId"],
  code: row.code,
  zone: row.zone,
  parentId: row.parent_id as Bin["parentId"],
  pickOrder: row.pick_order,
  status: row.status,
  isLeaf: row.children === 0,
});

/** A live location by id. */
const binById = (internals: Internals, id: string): Bin | undefined => {
  const row = internals.get<LocationRow>(
    `${LOCATION_SELECT} WHERE l.id = ? AND l.deleted_at IS NULL`,
    id
  );
  return row === undefined ? undefined : toBin(row);
};

/** The live location of a warehouse a scanned code names (its folded key), or null. */
const resolveBin = (
  internals: Internals,
  warehouseId: string,
  scan: string
): Bin | null => {
  const key = uniqueKey(typeof scan === "string" ? scan : "");
  if (key === "") return null;
  const row = internals.get<LocationRow>(
    `${LOCATION_SELECT} WHERE l.warehouse_id = ? AND l.code_key = ? AND l.deleted_at IS NULL`,
    warehouseId,
    key
  );
  return row === undefined ? null : toBin(row);
};

/** The open item stored in a bin, or null. */
const binContents = (internals: Internals, binId: string): Item | null => {
  const row = internals.get<ItemRow>(
    `${ITEM_SELECT} WHERE p.bin_location_id = ? AND p.status = 'stored' AND i.deleted_at IS NULL
     ORDER BY p.status_at, i.id LIMIT 1`,
    binId
  );
  return row === undefined ? null : toItem(row);
};

/**
 * Refuses a bin an item cannot go into: another warehouse's, a shelf with bins under it, a
 * passive one, the one it is already in, or one holding another item (`BIN_OCCUPIED`).
 */
const assertPlaceable = (internals: Internals, item: Item, bin: Bin): void => {
  const t = internals.texts.bins;
  const field = "binId";
  if (bin.warehouseId !== item.warehouseId)
    internals.fail("otherWarehouse", t.otherWarehouse, field);
  if (!bin.isLeaf)
    internals.fail("invalid", fillText(t.notLeaf, { code: bin.code }), field);
  if (bin.status !== "active")
    internals.fail("passive", fillText(t.passive, { code: bin.code }), field);
  if (item.bin?.id === bin.id)
    internals.fail("sameBin", fillText(t.same, { code: bin.code }), field);
  const occupant = binContents(internals, bin.id);
  if (occupant !== null)
    internals.fail(
      "binOccupied",
      fillText(t.occupied, { code: bin.code, occupant: occupant.labelCode }),
      field,
      { occupantId: occupant.id, occupantLabel: occupant.labelCode }
    );
};

/** The ids of a location and every live location under it. */
const SUBTREE = `WITH RECURSIVE subtree(id) AS (
    SELECT ? UNION SELECT c.id FROM stock_location c JOIN subtree s ON c.parent_id = s.id WHERE c.deleted_at IS NULL
  )`;

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

/** A program's zone rules checked: their shape, how many, the zones' lengths. */
const checkRules = (
  internals: Internals,
  rules: unknown
): readonly ZoneRule[] => {
  const ok =
    Array.isArray(rules) &&
    rules.length <= LIMITS.zoneRules &&
    rules.every((rule: unknown) => {
      if (typeof rule !== "object" || rule === null) return false;
      const { type, withRim, sizes, zones } = rule as Record<string, unknown>;
      return (
        (type === undefined || typeof type === "string") &&
        (withRim === undefined || typeof withRim === "boolean") &&
        (sizes === undefined || isStringList(sizes)) &&
        isStringList(zones) &&
        zones.every((zone) => zone.trim().length <= LIMITS.zone)
      );
    });
  if (!ok)
    internals.fail("invalid", internals.texts.queries.zoneRules, "zoneRules");
  return rules as readonly ZoneRule[];
};

/** The zones a suggestion looks in: the ones given, or those the rules name for the fit. */
const zonesOf = (internals: Internals, query: SuggestQuery): string[] => {
  const t = internals.texts;
  if (query.zones !== undefined || query.zoneRules === undefined)
    return [...(query.zones ?? [])].map((zone, index) =>
      internals.text(
        zone,
        LIMITS.zone,
        `zones.${String(index)}`,
        t.bins.zoneLong
      )
    );
  const rules = checkRules(internals, query.zoneRules);
  let fit: BinFit | undefined = query.fit;
  if (fit === undefined && query.itemId !== undefined) {
    const item = internals.requireItem(query.itemId);
    fit = {
      type: item.type,
      size: item.tire?.size ?? null,
      withRim: item.tire?.withRim ?? null,
    };
  }
  if (fit === undefined || typeof fit.type !== "string")
    internals.fail("invalid", t.queries.zoneRules, "fit");
  return (zonesFor(fit, rules) ?? []).map((zone) => zone.trim());
};

/**
 * The first free bins of a warehouse in pick order, then by code: active leaves holding no
 * item, under `within` and in `zones` when given. The item's last bin comes first when it is
 * still free and fits.
 */
const suggestBins = (internals: Internals, query: SuggestQuery): Bin[] => {
  const t = internals.texts;
  const limit = query.limit ?? LIMITS.suggestions.default;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > LIMITS.suggestions.max
  )
    internals.fail(
      "invalid",
      fillText(t.queries.limit, { max: LIMITS.suggestions.max }),
      "limit"
    );
  const within = query.within ?? null;
  if (within !== null) {
    const root = binById(internals, within);
    if (root === undefined || root.warehouseId !== query.warehouseId)
      internals.fail("notFound", t.bins.withinMissing, "within");
  }
  const zones = zonesOf(internals, query);
  const where = [
    "l.warehouse_id = ?",
    "l.deleted_at IS NULL",
    "l.status = 'active'",
    "NOT EXISTS (SELECT 1 FROM stock_location c WHERE c.parent_id = l.id AND c.deleted_at IS NULL)",
    "NOT EXISTS (SELECT 1 FROM safekeeping_position p WHERE p.bin_location_id = l.id AND p.status = 'stored')",
  ];
  const params: SqlValue[] = [query.warehouseId];
  if (zones.length > 0) {
    where.push(`l.zone IN (${zones.map(() => "?").join(", ")})`);
    params.push(...zones);
  }
  const sql = `${within === null ? "" : SUBTREE} ${LOCATION_SELECT} WHERE ${where.join(" AND ")}${
    within === null ? "" : " AND l.id IN (SELECT id FROM subtree)"
  }`;
  const before = within === null ? [] : [within];
  const last =
    query.itemId === undefined
      ? undefined
      : internals.get<{ bin: string }>(
          `SELECT bin_location_id AS bin FROM safekeeping_custody WHERE item_id = ? AND kind = 'place'
           ORDER BY occurred_at DESC, created_at DESC, id DESC LIMIT 1`,
          query.itemId
        );
  const first =
    last === undefined
      ? undefined
      : internals.get<LocationRow>(
          `${sql} AND l.id = ?`,
          ...before,
          ...params,
          last.bin
        );
  const rest = internals.all<LocationRow>(
    `${sql}${first === undefined ? "" : " AND l.id <> ?"} ORDER BY l.pick_order, l.code_key, l.id LIMIT ?`,
    ...before,
    ...params,
    ...(first === undefined ? [] : [first.id]),
    first === undefined ? limit : limit - 1
  );
  return [...(first === undefined ? [] : [first]), ...rest].map(toBin);
};

/** The live locations of a warehouse with their stored item counts. */
const treeOf = (internals: Internals, warehouseId: string) => {
  const locations = internals.all<LocationRow>(
    `${LOCATION_SELECT} WHERE l.warehouse_id = ? AND l.deleted_at IS NULL
     ORDER BY l.pick_order, l.code_key, l.id`,
    warehouseId
  );
  const stored = new Set(
    internals
      .all<{ bin: string }>(
        `SELECT bin_location_id AS bin FROM safekeeping_position
         WHERE warehouse_id = ? AND status = 'stored' AND closed_at IS NULL`,
        warehouseId
      )
      .map((row) => row.bin)
  );
  return { locations, stored };
};

/**
 * Bins (active leaves) and how many hold an item, for a warehouse or for the part of its tree
 * under `within`. An occupied passive bin counts as occupied (and as a bin): the item is there.
 */
const occupancy = (
  internals: Internals,
  warehouseId: string,
  within: string | null = null
): Occupancy => {
  const { locations, stored } = treeOf(internals, warehouseId);
  const parent = new Map(locations.map((row) => [row.id, row.parent_id]));
  const under = (id: string): boolean => {
    for (let at: string | null = id; at !== null; at = parent.get(at) ?? null)
      if (at === within) return true;
    return false;
  };
  let bins = 0;
  let occupied = 0;
  for (const row of locations) {
    if (row.children > 0 || (within !== null && !under(row.id))) continue;
    const full = stored.has(row.id);
    if (row.status !== "active" && !full) continue;
    bins += 1;
    if (full) occupied += 1;
  }
  return { bins, occupied, free: bins - occupied };
};

/**
 * The occupancy grid of a warehouse, or of the block under `within`: its bins (active leaves,
 * and passive ones still holding an item) in pick order, then by code, each with the item it
 * holds, and the counts `occupancy` gives. A screen lays the cells out by their `parentId`.
 */
const binGrid = (
  internals: Internals,
  warehouseId: string,
  within: string | null = null
): BinGrid => {
  if (within !== null) {
    const root = binById(internals, within);
    if (root === undefined || root.warehouseId !== warehouseId)
      internals.fail("notFound", internals.texts.bins.withinMissing, "within");
  }
  const { locations, stored } = treeOf(internals, warehouseId);
  const parent = new Map(locations.map((row) => [row.id, row.parent_id]));
  const under = (id: string): boolean => {
    for (let at: string | null = id; at !== null; at = parent.get(at) ?? null)
      if (at === within) return true;
    return false;
  };
  const items = new Map(
    internals
      .all<ItemRow>(
        `${ITEM_SELECT} WHERE p.warehouse_id = ? AND p.status = 'stored' AND p.closed_at IS NULL
           AND i.deleted_at IS NULL`,
        warehouseId
      )
      .map((row) => [row.bin_location_id!, toItem(row)])
  );
  const cells = locations
    .filter(
      (row) =>
        row.children === 0 &&
        (within === null || under(row.id)) &&
        (row.status === "active" || stored.has(row.id))
    )
    .map((row) => ({ ...toBin(row), item: items.get(row.id) ?? null }));
  const occupied = cells.filter((cell) => cell.item !== null).length;
  return {
    bins: cells.length,
    occupied,
    free: cells.length - occupied,
    cells,
  };
};

/**
 * Every location with bins under it (a shelf, a level, a block), with its capacity (the active
 * bins at any depth below it, plus occupied passive ones) and how many hold an item; in pick
 * order, then by code.
 */
const shelves = (
  internals: Internals,
  warehouseId: string
): ShelfOccupancy[] => {
  const { locations, stored } = treeOf(internals, warehouseId);
  const byId = new Map(locations.map((row) => [row.id, row]));
  const totals = new Map<string, { capacity: number; occupied: number }>();
  for (const row of locations) {
    if (row.children > 0) continue;
    const full = stored.has(row.id);
    if (row.status !== "active" && !full) continue;
    for (
      let at = row.parent_id === null ? undefined : byId.get(row.parent_id);
      at !== undefined;
      at = at.parent_id === null ? undefined : byId.get(at.parent_id)
    ) {
      const total = totals.get(at.id) ?? { capacity: 0, occupied: 0 };
      total.capacity += 1;
      if (full) total.occupied += 1;
      totals.set(at.id, total);
    }
  }
  return locations
    .filter((row) => totals.has(row.id))
    .map((row) => {
      const total = totals.get(row.id)!;
      return {
        locationId: row.id as ShelfOccupancy["locationId"],
        code: row.code,
        zone: row.zone,
        parentId: row.parent_id as ShelfOccupancy["parentId"],
        capacity: total.capacity,
        occupied: total.occupied,
        free: total.capacity - total.occupied,
      };
    });
};

/** How many open items lie in a location or anywhere under it, and in a warehouse. */
const openUnder = (internals: Internals, locationId: string): number =>
  internals.get<{ n: number }>(
    `${SUBTREE} SELECT count(*) AS n FROM safekeeping_position p
     WHERE p.status = 'stored' AND p.bin_location_id IN (SELECT id FROM subtree)`,
    locationId
  )!.n;

const openInWarehouse = (internals: Internals, warehouseId: string): number =>
  internals.get<{ n: number }>(
    "SELECT count(*) AS n FROM safekeeping_position WHERE warehouse_id = ? AND closed_at IS NULL",
    warehouseId
  )!.n;

export {
  assertPlaceable,
  binById,
  binContents,
  binGrid,
  occupancy,
  openInWarehouse,
  openUnder,
  resolveBin,
  shelves,
  suggestBins,
  SUBTREE,
};
