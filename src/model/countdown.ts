import { formatHms } from "./timeMath";

export const DEFAULT_COUNTDOWN_MS = 45 * 60_000;

export function validCountdownMs(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 1000;
}

/** Bare minutes, total minutes:seconds, or hours:minutes:seconds. */
export function parseCountdown(text: string): number | null {
	const value = text.trim();
	if (/^\d+$/.test(value)) {
		const ms = Number(value) * 60_000;
		return validCountdownMs(ms) ? ms : null;
	}
	const match = /^(?:(\d+):)?(\d+):([0-5]\d)$/.exec(value);
	if (!match) return null;
	const hours = Number(match[1] ?? 0);
	const minutes = Number(match[2]);
	if (match[1] !== undefined && minutes >= 60) return null;
	const ms = ((hours * 60 + minutes) * 60 + Number(match[3])) * 1000;
	return validCountdownMs(ms) ? ms : null;
}

export function formatCountdown(ms: number): string {
	const formatted = formatHms(Math.ceil(Math.max(0, ms) / 1000) * 1000);
	return formatted.startsWith("0:") ? formatted.slice(2) : formatted;
}
