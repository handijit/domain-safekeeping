// The data process's entry: the module's table declarations and migration (a step of the host's
// chain, on @handijitcom/data's module migration) and the service over the host's data context.
// It runs where the database is (Electron's utility process, or Node in a test).
export {
  migrateSafekeepingSchema,
  SAFEKEEPING_MODULE,
  SAFEKEEPING_SCHEMA_SQL,
  SAFEKEEPING_SCHEMA_STEPS,
  SAFEKEEPING_SCHEMA_VERSION,
  safekeepingSchemaVersion,
} from "./sqlite/schema";
export type { MigrateSafekeepingOptions } from "./sqlite/schema";
export { createSafekeepingService } from "./sqlite/service";
export type { SubjectMove, SubjectMover } from "./sqlite/subject-move";
export { SAFEKEEPING_TABLES } from "./sqlite/tables";

export type { SafekeepingServiceOptions } from "./sqlite/context";
export type { SafekeepingService } from "./sqlite/service";
