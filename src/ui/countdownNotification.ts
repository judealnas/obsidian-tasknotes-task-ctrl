import { Notice, Platform } from "obsidian";
import { countdownDelivery, type TimerPaneSettings } from "../settings";

export async function showCountdownNotification(settings: TimerPaneSettings, title: string): Promise<void> {
	const delivery = countdownDelivery(settings);
	if (delivery === "off") return;
	if (delivery === "in-app" || delivery === "both") new Notice(`Time’s up for "${title}".`);
	if ((delivery === "desktop" || delivery === "both") && Platform.isDesktopApp && typeof Notification !== "undefined" && Notification.permission === "granted") {
		try { new Notification("Countdown finished", { body: title, silent: true }); }
		catch { console.error("[tasknotes-timer-pane] Showing the countdown desktop notification failed."); }
	}
	if (!settings.countdownSound || typeof AudioContext === "undefined") return;
	const context = new AudioContext();
	try {
		await context.resume();
		const oscillator = context.createOscillator();
		const gain = context.createGain();
		oscillator.frequency.value = 880;
		gain.gain.setValueAtTime((settings.countdownVolume ?? 50) / 100 * 0.2, context.currentTime);
		gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.4);
		oscillator.connect(gain);
		gain.connect(context.destination);
		await new Promise<void>(resolve => {
			oscillator.onended = () => resolve();
			oscillator.start();
			oscillator.stop(context.currentTime + 0.4);
		});
	} finally { await context.close(); }
}
