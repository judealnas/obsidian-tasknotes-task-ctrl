import { showCountdownNotification } from "./countdownNotification";
import { fieldStatus } from "../model/stagedField";
import { focusFieldStatus } from "../model/focusing";
import { Notice, Platform, PluginSettingTab, Setting, type App, type Plugin } from "obsidian";
import { countdownDelivery, resolveCompletionStatus, type CountdownNotification, type TimerPaneSettings } from "../settings";
import type { TaskNotesGateway } from "../tasknotes/TaskNotesBridge";
import type { TaskStatus } from "../tasknotes/runtime-api.types";
import { DEFAULT_COUNTDOWN_MS, formatCountdown, parseCountdown } from "../model/countdown";

export interface TimerPaneSettingDeps {
	gateway: Pick<TaskNotesGateway, "statuses" | "userFields">;
	getSettings: () => TimerPaneSettings;
	saveSettings: (settings: TimerPaneSettings) => Promise<void>;
	configureStaged: () => Promise<string>;
	configureFocused?: () => Promise<string>;
	ready: () => Promise<void>;
}

export class TimerPaneSettingTab extends PluginSettingTab {
	private generation = 0;
	private configuring = false;
	private saving = false;
	constructor(app: App, plugin: Plugin, private readonly deps: TimerPaneSettingDeps) { super(app, plugin); }

	display(): void { void this.render(++this.generation); }
	hide(): void { this.generation++; }

	private async render(generation: number): Promise<void> {
		this.containerEl.empty();
		let statuses: TaskStatus[] = [];
		let unavailable = false;
		try { await this.deps.ready(); statuses = await this.deps.gateway.statuses(); }
		catch { unavailable = true; }
		let configured = false;
		let focusConfigured = false;
		try {
			const fields = await this.deps.gateway.userFields();
			const field = fieldStatus(fields);
			configured = field.kind === "ok" && !field.hasDefault;
			const focusField = focusFieldStatus(fields);
			focusConfigured = focusField.kind === "ok" && !focusField.hasDefault;
		} catch { /* Keep setup available when the catalog cannot be read. */ }
		if (generation !== this.generation) return;
		const setup = new Setting(this.containerEl)
			.setName("Staged field in TaskNotes")
			.setDesc("Adds a custom date field with the key staged and no default to the TaskNotes settings for this vault. Only the field registration is saved. Existing notes, field definitions, and task form layouts are preserved.")
			.addButton(button => {
				if (!configured) button.setCta();
				button.setButtonText("Configure staged field").setDisabled(configured || this.configuring).onClick(async () => {
					if (configured || this.configuring) return;
					this.configuring = true;
					button.setDisabled(true);
					try { new Notice(await this.deps.configureStaged()); }
					catch { new Notice("Couldn't finish staged field setup. Check TaskNotes settings and try again."); }
					finally { this.configuring = false; if (generation === this.generation) this.display(); }
				});
			});
		if (configured) {
			setup.descEl.createDiv({ cls: "tntp-settings-success", text: "TaskNotes is appropriately configured for staging." });
		}
		if (this.deps.configureFocused) {
			new Setting(this.containerEl).setName("Focused field in TaskNotes")
				.setDesc("Adds the boolean field focused with no default. This enables manual task focusing. Only TaskNotes field registration changes; existing notes and form layouts are preserved.")
				.addButton(button => {
					if (!focusConfigured) button.setCta();
					button.setButtonText(focusConfigured ? "Focused field configured" : "Configure focused field").setDisabled(focusConfigured || this.configuring).onClick(async () => {
						if (this.configuring || focusConfigured) return;
						this.configuring = true; button.setDisabled(true);
						try { new Notice(await this.deps.configureFocused!()); }
						catch { new Notice("Couldn't configure the focused field. Check TaskNotes settings and retry."); }
						finally { this.configuring = false; if (generation === this.generation) this.display(); }
					});
				});
		}
		const completed = statuses.filter(status => status.isCompleted === true);
		const preference = this.deps.getSettings().completionStatus;
		const validExplicit = preference !== null && completed.some(status => status.value === preference);
		const resolved = resolveCompletionStatus(statuses, preference);
		const description = unavailable ? "TaskNotes statuses are unavailable. Try opening these settings again when TaskNotes is ready."
			: !resolved ? "TaskNotes has no completed statuses. Complete is disabled until one is available."
			: preference !== null && !validExplicit ? "The saved status is unavailable. Same as TaskNotes uses the first completed status."
			: "Same as TaskNotes uses the first completed status. Recurring tasks complete an occurrence instead of closing the series.";
		new Setting(this.containerEl)
			.setName("Completion status")
			.setDesc(description)
			.addDropdown(dropdown => {
				dropdown.addOption("default", "Same as TaskNotes");
				completed.forEach((status, index) => { dropdown.addOption(String(index), status.label ?? status.value); });
				dropdown.setValue(validExplicit ? String(completed.findIndex(status => status.value === preference)) : "default");
				dropdown.onChange(value => {
					const choice = value === "default" ? null : completed[Number(value)]?.value;
					if (choice !== undefined && generation === this.generation) {
						void this.savePatch(dropdown, generation, { completionStatus: choice }, "Couldn't save the completion status. Try again.");
					}
				});
			});
		let duration = formatCountdown(this.deps.getSettings().defaultCountdownMs ?? DEFAULT_COUNTDOWN_MS);
		new Setting(this.containerEl)
			.setName("Default countdown duration")
			.setDesc("Initial value when you select countdown on a task card. Enter minutes (for example, 70), mm:ss (70:00), or hh:mm:ss (1:10:00).")
			.addText(input => input.setValue(duration).onChange(value => { duration = value; }))
			.addButton(button => button.setButtonText("Save duration").onClick(() => {
				if (generation !== this.generation) return;
				const ms = parseCountdown(duration);
				if (ms === null) {
					new Notice("Enter a positive countdown duration in minutes, mm:ss, or hh:mm:ss.");
					return;
				}
				return this.savePatch(button, generation, { defaultCountdownMs: ms }, "Couldn't save the default countdown duration. Try again.");
			}));
        new Setting(this.containerEl)
            .setName("Countdown notification")
            .setDesc("Choose where countdown completion alerts appear.")
            .addDropdown(dropdown => {
                dropdown.addOption("off", "Off").addOption("in-app", "In-app");
                if (Platform.isDesktopApp && typeof Notification !== "undefined") dropdown.addOption("desktop", "Desktop").addOption("both", "Both");
                dropdown.setValue(countdownDelivery(this.deps.getSettings())).onChange(value => {
                    if (generation !== this.generation) return;
                    void this.savePatch(dropdown, generation, { countdownNotification: value as CountdownNotification }, "Couldn't save notification settings.");
                });
            });
        new Setting(this.containerEl).setName("Play sound").setDesc("Play a tone when a countdown notification appears.")
            .addToggle(toggle => toggle.setValue(this.deps.getSettings().countdownSound === true).onChange(value => {
                if (generation !== this.generation) return;
                return this.savePatch(toggle, generation, { countdownSound: value }, "Couldn't save sound settings.");
            }));
        if (this.deps.getSettings().countdownSound) {
            new Setting(this.containerEl).setName("Sound volume")
                .addSlider(slider => slider.setLimits(0, 100, 1).setValue(this.deps.getSettings().countdownVolume ?? 50).setDynamicTooltip().onChange(value => {
                    if (generation !== this.generation) return;
                    void this.savePatch(slider, generation, { countdownVolume: value }, "Couldn't save sound volume.");
                }));
        }
        new Setting(this.containerEl).setName("Test notification").setDesc("Preview the selected notification and sound. Off produces no alert.")
            .addButton(button => button.setButtonText("Test").onClick(async () => {
                try { await showCountdownNotification(this.deps.getSettings(), "Test countdown"); }
                catch { new Notice("Couldn't play the countdown notification."); }
            }));
	}

	/** Saves one changed setting over the current ones, so no other setting is lost (D-07). */
	private async savePatch(control: { setDisabled(disabled: boolean): unknown }, generation: number, patch: Partial<TimerPaneSettings>, failureMessage: string): Promise<void> {
		if (this.saving) return;
		this.saving = true;
		control.setDisabled(true);
		try {
			if ((patch.countdownNotification === "desktop" || patch.countdownNotification === "both") && typeof Notification !== "undefined" && Notification.permission !== "granted") {
				const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
				if (permission !== "granted") {
					new Notice("Allow notifications for Obsidian to enable countdown desktop notifications.");
					return;
				}
			}
			await this.deps.saveSettings({ ...this.deps.getSettings(), ...patch });
		}
		catch {
			try { new Notice(failureMessage); }
			catch { console.error("[tasknotes-timer-pane] Showing the settings Notice failed."); }
		}
		finally { this.saving = false; if (generation === this.generation) this.display(); }
	}
}
