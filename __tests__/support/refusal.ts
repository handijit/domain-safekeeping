import { isSafekeepingError } from "../../lib";
import type { SafekeepingError } from "../../lib";

/** The refusal a piece of work throws; fails the test when it throws something else or nothing. */
const refusal = (work: () => unknown): SafekeepingError => {
  try {
    work();
  } catch (error) {
    if (isSafekeepingError(error)) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

/** The refusal's code and first field. */
const why = (work: () => unknown): [string, string | undefined] => {
  const error = refusal(work);
  return [error.code, error.fields[0]?.field];
};

export { refusal, why };
