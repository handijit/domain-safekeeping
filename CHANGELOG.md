# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.0] - 2026-12-28

### Added

- `undoRelease({ itemId, binId?, note? })`: a hand-back taken back. The item is open again, in the bin it left when that
  is free, else out of the bins. The weekly report does not count that hand-back.
- `remove({ itemId, version, reason? })` deletes an intake made by mistake with its periods; its bin and label are free
  again. Event `safekeeping.item.removed`.
- `exchange({ itemId, handedTo?, incoming, at? })`: a season change in one write, the goods received in the bin of the
  ones handed over.
- `swapBins(itemId, otherItemId)` changes two stored items' bins.
- `openForAsset(asset)`, and option `ask: { sameAsset: true }`: an intake for a car whose set is still kept is asked
  about (`sameAsset`, `accept: ["same_asset"]`). Off by default.
- `isMonthDay("10-15")`: whether every year has that day.

### Changed

- `cancel` needs no reason.

## [1.2.2] - 2026-12-25

### Fixed

- The bin map and the free bins are read by the index of what is kept now, not from every item ever kept.

## [1.2.1] - 2026-12-22

### Changed

- The search index deletes through data's `deleteFromSearchIndex`; the package's own copy of that
  guard and its temporary table are gone.
- Requires @handijitcom/data ^2.15.0.

## [1.2.0] - 2026-12-22

### Added

- `moveSubject(type, fromId, toId, reason?)`: when two cards become one, moves the accounts of the
  goods kept and the jobs, assets, messages and charges they name inside the merge's transaction
  (`SubjectMover`, `SubjectMove`).

## [1.1.0] - 2026-12-20

### Added

- `safekeepingTemplates(texts, { signatures: false })` prints the intake and hand-back slips
  without their signature boxes (Teslim eden, Teslim alan), for a program that takes no
  signature on paper. The boxes stay by default.

## [1.0.2] - 2026-12-19

### Fixed

- The `@handijitcom/domain-stock` peer range accepts 2.x. Its 2.0.0 only removed
  `warehouses.countActive()`, which this package does not use; a program on domain-stock 2 (D43)
  no longer meets a peer conflict on install.

## [1.0.1] - 2026-12-19

### Changed

- `NotifyDueInput.send`'s doc comment no longer names the message add-on (D43: no add-ons); the
  program tells the owner in its own way and the module logs what went out.

## [1.0.0] - 2026-12-12

First release under the `@handijitcom` scope: previously `@handijit/domain-safekeeping` 0.1.2,
unpublished and used by no program, rebuilt against the service engine's `safekeeping` module.
The three entries are the same (`@handijitcom/domain-safekeeping`, `/sqlite`, `/testing`). The
archive source and this one were run side by side on 28,000 random calls of the pure rules and
60 random SQLite scenarios (1,800 operations); with the names below mapped they differ only in
the deliberate changes listed here.

### Changed

- **Renamed** to `@handijitcom/domain-safekeeping` on `@handijitcom/data` 2.1, `date` 1,
  `decimal` 1, `domain-party` 1.1, `domain-stock` 1.0.1, `doc-template` 1, `document-theme` 1.2
  and `tr` 1.1.
- The owner is a `party_account` (`accountId`, `accountName`, `accountPhone`); the phone is the
  account's contact's E.164 number. `contactInUse` answers domain-party's `isContactInUse` for a
  contact whose accounts hold open goods.
- Built-in types are `tire_set` and `general`.
- Refusals use ORTAK §10's codes with `details.reason` (`SAFEKEEPING_REFUSAL_CODES`,
  `safekeepingError`); a label problem is `details.problem`.
- An item's and a period's `version` is required on a change (`INVALID` on `version`).
- A notice's recipient is E.164 for SMS, WhatsApp and a call, an address for e-mail.
- Slips and labels are `@handijitcom/doc-template` templates (`safekeepingTemplates`, the data
  builders) on `document-theme`'s papers; the pick list and the hand-back slip on A5 and 80 mm.
- One schema step (`SAFEKEEPING_SCHEMA_SQL`, `SAFEKEEPING_MODULE`); the full-text index is
  data's search index. `onStokEvent` is `onStockEvent`.

### Removed

- The substitute left with a customer (`SUBSTITUTE_TYPE`, `issueSubstitute`,
  `returnSubstitute`, `substituteSlip`; service engine Ek A, "Emanet tüp", 1.0 E15).
- `@handijitcom/print` label and receipt layouts (`ITEM_LABEL_60X40`, `ITEM_LABEL_100X50`,
  `BIN_LABEL_60X40`, `intakeSlip`, `releaseSlip`, `pickListSlip`).
- The `program-tools` contract step and the vendored tarballs.

### Fixed

- The search index's temporary table was made once per service; a first write rolled back took
  it with it and every later intake failed.
