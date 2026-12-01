import type { TaskStatus } from "./tasknotes/runtime-api.types";
import { validCountdownMs } from "./model/countdown";

/** Null is separate from every possible TaskNotes status string. */
export type CountdownNotification = "off" | "in-app" | "desktop" | "both";
export interface TimerPaneSettings { completionStatus: string | null; defaultCountdownMs?: number; countdownDesktopNotifications?: boolean; countdownNotification?: CountdownNotification; countdownSound?: boolean; countdownVolume?: number; }
export function countdownDelivery(settings: TimerPaneSettings): CountdownNotification {
	return settings.countdownNotification ?? (settings.countdownDesktopNotifications ? "both" : "in-app");
}
export const DEFAULT_SETTINGS: TimerPaneSettings = { completionStatus: null };

export function loadSettings(data: unknown): TimerPaneSettings {
	if (!data || typeof data !== "object" || Array.isArray(data)) return { ...DEFAULT_SETTINGS };
	const record = data as Record<string, unknown>;
	const value = record.completionStatus;
	return {
		completionStatus: typeof value === "string" ? value : null,
		...(validCountdownMs(record.defaultCountdownMs) ? { defaultCountdownMs: record.defaultCountdownMs } : {}),
		...(typeof record.countdownDesktopNotifications === "boolean" ? { countdownDesktopNotifications: record.countdownDesktopNotifications } : {}),
		...(["off", "in-app", "desktop", "both"].includes(String(record.countdownNotification)) ? { countdownNotification: record.countdownNotification as CountdownNotification } : {}),
		...(typeof record.countdownSound === "boolean" ? { countdownSound: record.countdownSound } : {}),
		...(typeof record.countdownVolume === "number" && Number.isFinite(record.countdownVolume) ? { countdownVolume: Math.max(0, Math.min(100, record.countdownVolume)) } : {}),
	};
}

export function resolveCompletionStatus(statuses: readonly TaskStatus[], preference: string | null): TaskStatus | null {
	const completed = statuses.filter(status => status.isCompleted === true && typeof status.value === "string");
	return completed.find(status => status.value === preference) ?? completed[0] ?? null;
}
