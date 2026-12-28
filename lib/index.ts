// The pure entry: ids, model, inputs and events, the closed lists, the refusal class, the
// sentences, the rules (labels, tyre columns, the custody fold, waiting and notices), the slip and
// label templates for @handijitcom/doc-template and the bridge's method list. Loaded by main, the
// data process and a renderer alike; no SQL, no Node.
export {
  BUILT_IN_TYPES,
  CUSTODY_KINDS,
  DEFAULT_NOTICE_STEPS,
  ITEM_STATUSES,
  LABEL_REFUSALS,
  LIMITS,
  NOTICE_CHANNELS,
  OPEN_STATUSES,
  TIRE_SEASONS,
  TIRE_TYPE,
  VERIFICATIONS,
} from "./shared/constants";
export {
  isSafekeepingError,
  reviveSafekeepingError,
  SAFEKEEPING_REFUSAL_CODES,
  SafekeepingError,
  safekeepingError,
} from "./shared/errors";
export { SAFEKEEPING_METHODS, SAFEKEEPING_WRITES } from "./shared/methods";
export {
  binLabelData,
  intakePrintData,
  itemLabelData,
  pickListPrintData,
  releasePrintData,
  SAFEKEEPING_TEMPLATE_KEYS,
  safekeepingTemplates,
} from "./shared/print";
export {
  daysBefore,
  dueNoticeStep,
  expectedNotices,
  foldCustody,
  isMonthDay,
  isOpenStatus,
  isRecordRef,
  labelKey,
  labelProblem,
  normalizeTireSize,
  noticeStepsProblem,
  tireProblems,
  waitingSinceOf,
  weekCodeProblem,
  zonesFor,
} from "./shared/rules";
export {
  fillText,
  mergeSafekeepingTexts,
  SAFEKEEPING_TEXTS,
} from "./shared/texts";

export type { SafekeepingErrorCode, SafekeepingRefusal } from "./shared/errors";
export type { SafekeepingMethod } from "./shared/methods";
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
} from "./shared/print";
export type { FoldEvent, Position } from "./shared/rules";
export type {
  SafekeepingTextOverrides,
  SafekeepingTexts,
} from "./shared/texts";
export type { SafekeepingEvent, SafekeepingEventType } from "./types/events";
export type { CustodyId, ItemId, NoticeId, PeriodId } from "./types/ids";
export type {
  CancelInput,
  EndingQuery,
  ExchangeInput,
  FlowQuery,
  ItemPatch,
  ItemQuery,
  NoticeInput,
  NoticeLogQuery,
  NoticesDueQuery,
  NoticeSend,
  NotifyDueInput,
  PeriodInput,
  PlaceByScanInput,
  PlaceInput,
  ReadyInput,
  ReceiveInput,
  ReleaseByScanInput,
  ReleaseInput,
  RemoveInput,
  SuggestQuery,
  TakeOutInput,
  TireInput,
  UncollectedQuery,
  UndoReleaseInput,
} from "./types/inputs";
export type {
  Bin,
  BinFit,
  BinGrid,
  BinRef,
  CustodyEvent,
  CustodyKind,
  EndingPeriodRow,
  ExchangeResult,
  FlowWeek,
  GridBin,
  Item,
  ItemDetail,
  ItemStatus,
  LabelCheck,
  LabelRefusal,
  Notice,
  NoticeChannel,
  NoticeDueRow,
  NoticeLogRow,
  NoticeStep,
  NotifyDueResult,
  Occupancy,
  Page,
  Period,
  RecordRef,
  ShelfOccupancy,
  TireDetails,
  TireSeason,
  UncollectedRow,
  Verification,
  ZoneRule,
} from "./types/model";
