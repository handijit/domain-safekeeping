import { createSearchIndex } from "@handijitcom/data/node";
import type { SearchIndex } from "@handijitcom/data/node";
import type { SqlValue } from "@handijitcom/data/sqlite";

import { ITEM_SELECT } from "./context";
import type { Internals } from "./context";

// The full-text index of the items: `@handijitcom/data`'s search index over
// `safekeeping_item_fts`. `safekeeping_search_row` gives each item a stable integer key of this
// installation (an INTEGER PRIMARY KEY, so a VACUUM keeps it); the index holds the item's folded
// words under that key. Both are auxiliary: never synced, rebuilt from the items at will.

const FTS = "safekeeping_item_fts";

/** The index of one service, made once per data context. */
const indexes = new WeakMap<Internals, SearchIndex>();

const searchIndexOf = (internals: Internals): SearchIndex => {
  const known = indexes.get(internals);
  if (known !== undefined) return known;
  const { db } = internals;
  /**
   * The index writes through this. An FTS5 table with `contentless_delete` can leave the
   * connection's last insert rowid at one of its own record ids, past 2^53: node:sqlite then
   * refuses to report it for this statement and for the next write that inserts nothing. The
   * statement reads it as a bigint, and a one-row temporary table puts the connection's last
   * rowid back to a small number.
   */
  const run = (sql: string, ...params: SqlValue[]) => {
    const statement = db.prepare(sql) as ReturnType<typeof db.prepare> & {
      setReadBigInts?: (enabled: boolean) => void;
    };
    statement.setReadBigInts?.(true);
    statement.run(...params);
    // Made on every write: a write rolled back takes the temporary table with it.
    db.exec(
      "CREATE TEMP TABLE IF NOT EXISTS safekeeping_rowid_reset (x INTEGER)"
    );
    db.prepare(
      "INSERT OR REPLACE INTO safekeeping_rowid_reset (rowid, x) VALUES (1, 0)"
    ).run();
    return { changes: 0, lastId: 0 };
  };
  const index = createSearchIndex(
    { all: internals.all, run } as Parameters<typeof createSearchIndex>[0],
    FTS
  );
  indexes.set(internals, index);
  return index;
};

/** Writes an item's words again, or takes it out when it is gone. */
const indexItem = (internals: Internals, itemId: string): void => {
  const fts = searchIndexOf(internals);
  const item = internals.get<{ search: string }>(
    "SELECT search FROM safekeeping_item WHERE id = ? AND deleted_at IS NULL",
    itemId
  );
  const row = internals.get<{ rowid: number }>(
    "SELECT rowid FROM safekeeping_search_row WHERE item_id = ?",
    itemId
  );
  if (item === undefined) {
    if (row !== undefined) fts.remove(row.rowid);
    internals.run(
      "DELETE FROM safekeeping_search_row WHERE item_id = ?",
      itemId
    );
    return;
  }
  const rowid =
    row?.rowid ??
    internals.get<{ rowid: number }>(
      "INSERT INTO safekeeping_search_row (item_id) VALUES (?) RETURNING rowid",
      itemId
    )!.rowid;
  fts.put(rowid, item.search);
};

/** Empties the index (before a full rebuild). */
const clearIndex = (internals: Internals): void => {
  searchIndexOf(internals).clear();
  internals.run("DELETE FROM safekeeping_search_row");
};

/**
 * The item select (`ITEM_SELECT`) driven by the full-text index: the matches in the index's
 * order, newest entry first, each with its index key (`search_rowid`, a search page's cursor).
 * `WHERE safekeeping_item_fts MATCH ?` and the filters follow.
 */
const SEARCH_SELECT = ITEM_SELECT.replace(
  "SELECT ",
  "SELECT f.rowid AS search_rowid, "
).replace(
  "FROM safekeeping_item i",
  `FROM ${FTS} f
  JOIN safekeeping_search_row r ON r.rowid = f.rowid
  JOIN safekeeping_item i ON i.id = r.item_id`
);

export { clearIndex, indexItem, SEARCH_SELECT };
