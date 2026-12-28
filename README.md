# @handijitcom/domain-safekeeping

> Formerly `@handijit/domain-safekeeping` 0.1.2 (unpublished); see [Migrating](#migrating-from-handijitdomain-safekeeping).

[![npm version](https://img.shields.io/npm/v/@handijitcom/domain-safekeeping.svg)](https://www.npmjs.com/package/@handijitcom/domain-safekeeping)
[![license](https://img.shields.io/npm/l/@handijitcom/domain-safekeeping.svg)](./LICENSE)

Customer goods kept by a business (the service engine's `safekeeping` module: Oto Servis'
"Lastik oteli", a workshop's device shelf), in plain TypeScript on `@handijitcom/data`'s
contract layer: **safekeeping records** with a built-in **tyre set** type (size, brand, season,
DOT week code, tread depth, rim, load index), **shelf bins** taken from
`@handijitcom/domain-stock`'s location tree, the **first free bin** (zones by size and rim),
**placement by scanning** the bin then the label, a **label check on hand-back** that writes
nothing when the label is wrong, an **intake and hand-back ledger**, a **job close guard**, the
**uncollected list** with an immutable **notice log** and a **notice schedule** told once per
step, **seasonal storage periods**, the **occupancy grid**, a **weekly report**, a **pick list**,
and the **slips and labels** as `@handijitcom/doc-template` templates.

- **On the data contract (ORTAK §2–§7).** `safekeeping_` tables declared with their class,
  UUIDv7 keys, `version`, ISO 8601 times and soft deletes, written through data's record store
  and journal. The custody and notice ledgers are only added to; the position is derived and
  rebuilt from the ledger, never synced. A label is unique among live items by its folded key.
- **References in the dependency's direction.** The owner is a `party_account`
  (`@handijitcom/domain-party`), the warehouse and bins are `stock_warehouse` and
  `stock_location`; a job, an object, a message and a period's charge are polymorphic
  (`workorder.work_order`, `asset.object`, `communication.message`).
- **Refusals in ORTAK §10's codes** with the refusal in `details.reason`.
- **Printed only through the shared mechanism (ORTAK §15):** the templates use
  `@handijitcom/document-theme`'s letterhead, boxes, tables and label blocks, and print only the
  user's company.

## Table of contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Tables](#tables)
- [API reference](#api-reference)
- [Events](#events)
- [Semantics](#semantics)
- [Printing](#printing)
- [Errors](#errors)
- [Merged cards](#merged-cards)
- [Contributing](#contributing)
- [Releasing](#releasing)
- [Migrating from @handijit/domain-safekeeping](#migrating-from-handijitdomain-safekeeping)
- [License](#license)

## Requirements

- Node.js 24 or later (`node:sqlite`), or Electron's utility process.
- Peers: `@handijitcom/data` ^2.15, `@handijitcom/date` ^1, `@handijitcom/decimal` ^1,
  `@handijitcom/doc-template` ^1, `@handijitcom/document-theme` ^1.2,
  `@handijitcom/domain-party` ^1.1, `@handijitcom/domain-stock` ^1.0.1, `@handijitcom/tr` ^1.1.
  The pure entry loads only data, date and tr at run time; the others are types and tables.

## Installation

```sh
npm install @handijitcom/domain-safekeeping
```

## Quick start

```ts
import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import { migrateProductSchema } from "@handijitcom/domain-product/sqlite";
import {
  createStockService,
  migrateStockSchema,
} from "@handijitcom/domain-stock/sqlite";
import { isSafekeepingError } from "@handijitcom/domain-safekeeping";
import {
  createSafekeepingService,
  migrateSafekeepingSchema,
} from "@handijitcom/domain-safekeeping/sqlite";

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migratePartySchema(db);
migrateProductSchema(db);
migrateStockSchema(db);
migrateSafekeepingSchema(db);
const data = createDataContext(db);
let sk;
const party = createPartyStore(data, {
  isContactInUse: (contactId) => sk.contactInUse(contactId),
});
const stock = createStockService(data, {
  onEvent: (event) => sk.onStockEvent(event),
});
sk = createSafekeepingService(data);

const hotel = stock.warehouses.save({
  id: null,
  code: "LO",
  name: "Lastik oteli",
});
const bin = stock.locations.save({
  id: null,
  warehouseId: hotel,
  code: "A-01",
  kind: "reserve",
});
const contact = party.contacts.save({ kind: "customer", name: "Ali Veli" });
const account = party.accounts.ensure(contact.id).id;

const set = sk.receive({
  warehouseId: hotel,
  accountId: account,
  type: "tire_set",
  tire: {
    size: "205/55 r16",
    brand: "Michelin",
    season: "winter",
    withRim: true,
  },
});
sk.placeByScan({
  warehouseId: hotel,
  binScan: "a-01",
  labelScan: set.labelCode,
});
try {
  sk.release({ itemId: set.id, labelScan: "E999999" });
} catch (error) {
  if (isSafekeepingError(error)) console.log(error.details.reason); // "labelMismatch"
}
sk.release({ itemId: set.id, labelScan: set.labelCode, handedTo: "Ali Veli" });
console.log(sk.binContents(bin)); // null: the bin is free again
```

## Tables

One schema step (`SAFEKEEPING_SCHEMA_SQL`, version in `safekeeping_schema`), after `party` and
`stock` (`SAFEKEEPING_MODULE` for an engine's chain).

| Table                    | Class     | What                                                                                           |
| ------------------------ | --------- | ---------------------------------------------------------------------------------------------- |
| `safekeeping_item`       | main      | The goods: type, warehouse, account, label, pieces, job, object, tyre columns, planned day out |
| `safekeeping_custody`    | ledger    | Intake, placement, take-out, ready, hand-back, cancellation, with what was scanned             |
| `safekeeping_notice`     | ledger    | Notices to the owner: channel, recipient, body, message, the schedule's step                   |
| `safekeeping_period`     | main      | Seasonal storage periods and where their fee is charged                                        |
| `safekeeping_position`   | derived   | Where each item stands (status, bin, waiting day), rebuilt from the ledger and periods         |
| `safekeeping_search_row` | auxiliary | The item's integer key in `safekeeping_item_fts` (data's search index)                         |

## API reference

### Pure (`@handijitcom/domain-safekeeping`)

Constants (`BUILT_IN_TYPES`, `TIRE_TYPE`, `CUSTODY_KINDS`, `ITEM_STATUSES`, `OPEN_STATUSES`,
`VERIFICATIONS`, `NOTICE_CHANNELS`, `TIRE_SEASONS`, `LABEL_REFUSALS`, `DEFAULT_NOTICE_STEPS`,
`LIMITS`); the refusal (`SafekeepingError`, `safekeepingError`, `isSafekeepingError`,
`reviveSafekeepingError`, `SAFEKEEPING_REFUSAL_CODES`); the bridge lists
(`SAFEKEEPING_METHODS`, `SAFEKEEPING_WRITES`); the texts (`SAFEKEEPING_TEXTS`,
`mergeSafekeepingTexts`, `fillText`); the rules (`labelKey`, `labelProblem`, `weekCodeProblem`,
`normalizeTireSize`, `tireProblems`, `isRecordRef`, `isOpenStatus`, `foldCustody`,
`waitingSinceOf`, `daysBefore`, `isMonthDay`, `expectedNotices`, `noticeStepsProblem`, `dueNoticeStep`,
`zonesFor`); printing (`safekeepingTemplates`, `SAFEKEEPING_TEMPLATE_KEYS`, `intakePrintData`,
`releasePrintData`, `pickListPrintData`, `itemLabelData`, `binLabelData`).

### SQLite (`@handijitcom/domain-safekeeping/sqlite`)

`migrateSafekeepingSchema`, `safekeepingSchemaVersion`, `SAFEKEEPING_SCHEMA_SQL`,
`SAFEKEEPING_SCHEMA_STEPS`, `SAFEKEEPING_SCHEMA_VERSION`, `SAFEKEEPING_MODULE`,
`SAFEKEEPING_TABLES` and `createSafekeepingService(data, { timeZone, onEvent, texts, types,
labels, ask })`. The service:

| Group   | Methods                                                                                                                                             |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Items   | `receive`, `update` (`version` required), `get`, `list`, `byLabel`, `history`                                                                       |
| Custody | `place`, `placeByScan`, `takeOut`, `markReady`, `release`, `releaseByScan`, `undoRelease`, `exchange`, `swapBins`, `cancel`, `remove`, `checkLabel` |
| Bins    | `resolveBin`, `suggestBins`, `binContents`, `occupancy`, `binGrid`, `shelves`                                                                       |
| Reports | `weeklyFlow`, `pickList`, `uncollected`, `endingPeriods`, `noticeLog`                                                                               |
| Notices | `recordNotice`, `notices`, `noticesDue`, `notifyDue`                                                                                                |
| Periods | `savePeriod`, `removePeriod`, `linkCharge` (each with the period's `version`), `periods`                                                            |
| Hooks   | `openFor`, `openForAsset`, `jobCloseCheck`, `assertNoneOpen`, `contactInUse`, `onStockEvent`, `rebuild`                                             |

### Testing (`@handijitcom/domain-safekeeping/testing`)

`safekeepingInvariants(db)`: every broken promise of the module in a file (a position its ledger
does not replay to, a bin holding two items, a stored item in a removed or foreign location…).

## Events

`onEvent` is told inside each write's transaction (a hook that throws undoes the write):
`safekeeping.custody.recorded`, `safekeeping.item.changed`, `safekeeping.item.removed`, `safekeeping.notice.recorded`,
`safekeeping.period.changed`.

## Semantics

- **Labels.** The program's own (printable ASCII, no spaces, at most 40) or the next of the
  series `E000001` (prefix and width are options, after the node's number prefix). A scan
  matches by the folded key: case, spaces and Turkish letters do not matter.
- **Bins** are the live leaves of a warehouse's location tree. A placement refuses a shelf, a
  passive bin, another warehouse's, the bin it is in, and an occupied one (`binOccupied`).
  `suggestBins` answers the first free bins in pick order, the item's last bin first; a
  program's `zoneRules` map a size, a rim and a type to zones.
- **Hand-back.** The scanned label must be the item's (or, at a job's delivery, one of the job's
  open items); otherwise `labelMismatch` with `details.problem` (`empty`, `unknown`,
  `other_item`) and nothing is written. A lost label is an override with its reason.
- **Putting a mistake right.** `undoRelease` opens a handed-back item again: in the bin given, else in
  the bin it left when that is free, else out of the bins; the weekly report does not count that
  hand-back. `remove` deletes an intake with its periods, whatever its status (what was charged is the
  program's to take back). `swapBins` changes two stored items' bins. `cancel` needs no reason.
- **Season change.** `exchange` hands a kept item over and puts the goods received in its bin, in one
  write and without a scan.
- **One car, two sets.** With `ask: { sameAsset: true }` an intake for an object that already has open
  goods of that type is refused with a question (`sameAsset`, `details.accept: "same_asset"`): the
  same input with that word in `accept` is the yes. `openForAsset` lists them.
- **A day without a year** (`isMonthDay("10-15")`): a season's first day; one that every year has.
- **Waiting.** An open item waits from the day it was ready, or the day after its last storage
  period ended, whichever is earlier. `uncollected` lists them, the longest first;
  `noticesDue`/`notifyDue` tell each stint of waiting once per step (7, 15, 30 days by default),
  a late run only at the latest step.
- **Notices** are a ledger. A recipient is kept as E.164 for SMS, WhatsApp and a call
  (`@handijitcom/tr`'s `normalizePhone`, Turkish numbers), as an address for e-mail, as written
  otherwise.
- **The job close guard.** `jobCloseCheck` answers true or the sentence naming the open goods;
  `assertNoneOpen` refuses with `openSafekeeping` (`details.itemIds`).
- **Removal guards.** `contactInUse` answers domain-party's `isContactInUse` (a contact whose
  accounts hold open goods stays); `onStockEvent` refuses removing a location holding an item, or
  a warehouse with open items.

## Printing

`safekeepingTemplates(texts?)` gives the definitions to install in the program's template store;
the data builders give what they read. Render them with `@handijitcom/doc-template`.

| Layout                        | Key                                   | Paper            | Data                |
| ----------------------------- | ------------------------------------- | ---------------- | ------------------- |
| `intake` / `intakeRoll`       | `safekeeping.intake[-80]`             | A5 / 80 mm       | `intakePrintData`   |
| `release` / `releaseRoll`     | `safekeeping.release[-80]`            | A5 / 80 mm       | `releasePrintData`  |
| `pick` / `pickRoll`           | `safekeeping.pick[-80]`               | A5 / 80 mm       | `pickListPrintData` |
| `itemLabel`, `itemLabelLarge` | `safekeeping.item-label-60x40/100x50` | 60×40, 100×50 mm | `itemLabelData`     |
| `binLabel`                    | `safekeeping.bin-label-60x40`         | 60×40 mm         | `binLabelData`      |

## Errors

`SafekeepingError` is data's `ServiceError` (it crosses the bridge whole). Codes: `INVALID`,
`NOT_FOUND`, `WRONG_STATUS` (`closed`, `notStored`, `passive`, `nothingOpen`, `notReleased`), `CONFLICT`
(`labelTaken`, `otherWarehouse`, `sameBin`, `binOccupied`, `overlap`, `otherItem`, `stepTaken`)
and `BLOCKED` (`labelMismatch`, `openSafekeeping`, `sameAsset`); the name in parentheses is
`details.reason`. A stale `version` is data's `VERSION_CONFLICT`.

## Merged cards

When two cards become one, `moveSubject(type, fromId, toId, reason?)` moves the accounts of the
goods kept and the jobs, assets, messages and charges they name. Call it from domain-party's hooks,
inside the merge's transaction; a merge refused later takes everything back.

```ts
const party = createPartyStore(data, {
  onContactMerge: (from, to) => {
    safekeeping.moveSubject("party.contact", from, to);
  },
  onAccountMerge: (from, to) => {
    safekeeping.moveSubject("party.account", from, to);
  },
});
```

It answers `{ moved, merged }`; each moved row is journaled and keeps its version.

## Contributing

`npm run verify` runs lint, the architecture check, the type check, the tests at 100 % coverage,
the build, the build check, the size budgets, publint, attw and the smoke test of the packed
tarball.

## Releasing

A push to `master` with a version not yet on npm publishes it with provenance (`publish.yml`).

## Migrating from @handijit/domain-safekeeping

- The owner is an account: `contactId`, `contactName`, `contactPhone` are `accountId`,
  `accountName`, `accountPhone`; the column is `account_id` referencing `party_account`.
- Built-in types are `tire_set` and `general` (were `lastik_takimi`, `genel`).
- Refusal codes follow ORTAK §10 (see [Errors](#errors)); `LABEL_MISMATCH`, `BIN_OCCUPIED` and
  `OPEN_SAFEKEEPING` are reasons now, and the label problem is `details.problem`.
- The substitute left with a customer (`issueSubstitute`, `returnSubstitute`, `substituteSlip`)
  is gone (not in the service engine's scope).
- Printing moved from `@handijitcom/print` layouts to `doc-template` templates.
- `onStokEvent` is `onStockEvent`; one schema step replaces versions 1 and 2.

## License

[MIT](./LICENSE)
