import type { TaskInfo } from "../tasknotes/runtime-api.types";
import { fieldStatus } from "./stagedField";

export const FOCUSED_FIELD_KEY = "focused";
export function loadFocusedFilter(data: unknown): boolean {
 return data !== null && typeof data === "object" && "stagedFocusedOnly" in data && data.stagedFocusedOnly === true;
}
export function focusFieldStatus(fields: unknown) {
 return fieldStatus(fields, FOCUSED_FIELD_KEY, "boolean");
}
/** Reads focus metadata. Staged eligibility is checked separately, and explicit false or null overrides a stale nested value. */
export function isFocused(task: TaskInfo): boolean {
 const fields = task as TaskInfo & { focused?: unknown; customProperties?: Record<string, unknown> };
 return (Object.prototype.hasOwnProperty.call(fields, FOCUSED_FIELD_KEY) ? fields.focused : fields.customProperties?.focused) === true;
}
/** Do not write an unregistered key or alter a conflicting field definition. */
export function focusCleanup(fields: unknown): { focused?: null } {
 return focusFieldStatus(fields).kind === "ok" ? { focused: null } : {};
}
