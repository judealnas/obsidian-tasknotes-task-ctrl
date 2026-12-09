import { showCountdownNotification } from "./ui/countdownNotification";
import { configureStagedField, configureFocusedField } from "./tasknotes/configureStagedField";
import { isStageReserved } from "./model/staging";
import { isFocused, loadFocusedFilter } from "./model/focusing";
import { Notice, Plugin, TFile } from "obsidian";
import { PauseStore } from "./state/PauseStore";
import { CardOrderStore } from "./state/CardOrderStore";
import { loadCardOrder } from "./model/cardOrder";
import { TimerController } from "./state/TimerController";
import { SAFETY_RESYNC_MS, TimerStore } from "./state/TimerStore";
import { WriteQueue } from "./state/WriteQueue";
import { PROBE_INTERVAL_MS, TASKNOTES_PLUGIN_ID, TaskNotesBridge, type Schedule } from "./tasknotes/TaskNotesBridge";
import { TimerPaneView, VIEW_TYPE_TIMER_PANE } from "./ui/TimerPaneView";
import { DEFAULT_SETTINGS, loadSettings, type TimerPaneSettings } from "./settings";
import { TimerPaneSettingTab } from "./ui/TimerPaneSettingTab";
import { PAUSE_RECORDS_VERSION, loadPauseRecords } from "./model/pauseLedger";
import { StagingStore } from "./state/StagingStore";
import { StagingController } from "./state/StagingController";
import { StagedOrderStore, loadStagedOrder } from "./state/StagedOrderStore";
import { CompletionController } from "./state/CompletionController";
import { CompletionStore } from "./state/CompletionStore";
import { IdleCardStore } from "./state/IdleCardStore";
import { PickerCreationController } from "./state/PickerCreationController";

/** The data.json keys this plugin owns; everything else is kept as found. */
const OWNED_KEYS = new Set(["completionStatus", "defaultCountdownMs", "countdownDesktopNotifications", "countdownNotification", "countdownSound", "countdownVolume", "rolloverHour", "pauseRecordsVersion", "pauseRecords", "cardOrder", "stagedOrder", "completionRecordsVersion", "completionRecords", "idleTaskPathsVersion", "idleTaskPaths"]);

function extrasOf(data: unknown): Record<string, unknown> {
	if (typeof data !== "object" || data === null || Array.isArray(data)) return {};
	const extras: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(data)) if (!OWNED_KEYS.has(key)) extras[key] = value;
	return extras;
}

// `app.plugins` is not in obsidian.d.ts. This is the one property the pane needs.
declare module "obsidian" {
	interface App {
		plugins?: { getPlugin(id: string): (Plugin & { api?: unknown }) | null };
	}
}

export default class TaskNotesTimerPanePlugin extends Plugin {
	private idleCards: IdleCardStore | null = null;
	private dataReadable = false;
	private stagedFocusedOnly = false;
 private completions: CompletionStore | null = null;
	private paneSettings: TimerPaneSettings = { ...DEFAULT_SETTINGS };
	private settingsReady: Promise<void> = Promise.resolve();
	private pauses: PauseStore | null = null;
	private cardOrder: CardOrderStore | null = null;
	private stagedOrder: StagedOrderStore | null = null;
	/** Settings as last written to data.json; a pause-only save writes these. */
	private fileSettings: TimerPaneSettings = { ...DEFAULT_SETTINGS };
	/** Keys in the loaded data.json that this plugin does not own, preserved on every save. */
	private extras: Record<string, unknown> = {};
	/** Serializes saveData calls. Never rejects, so one failed save never blocks the next. */
	private saveChain: Promise<void> = Promise.resolve();

	/**
	 * The one writer of data.json (CTRL-04, T-03-04). Appends a save to the chain; the
	 * object is built when the save runs, so it always holds the newest pauses, and
	 * either the given settings (a settings save) or the settings last written (a pause
	 * save). The returned promise carries this save's own result or rejection.
	 */
	private persistAll(settings?: TimerPaneSettings): Promise<void> {
		const result = this.saveChain.then(async () => {
			await this.settingsReady;
			if (!this.dataReadable) throw new Error("Saved plugin data is unreadable");
			const written = settings ? { ...settings } : this.fileSettings;
			const order = this.cardOrder?.serialize() ?? [];
			const stagedOrder = this.stagedOrder?.serialize() ?? [];
			await this.saveData({
				...this.extras,
				...(this.stagedFocusedOnly ? { stagedFocusedOnly: true } : {}),
				...this.idleCards?.serialize(),
    ...this.completions?.serialize(),
				completionStatus: written.completionStatus,
                countdownNotification: written.countdownNotification, countdownSound: written.countdownSound, countdownVolume: written.countdownVolume,
				...(written.defaultCountdownMs === undefined ? {} : { defaultCountdownMs: written.defaultCountdownMs }),
				...(written.countdownDesktopNotifications === undefined ? {} : { countdownDesktopNotifications: written.countdownDesktopNotifications }),
				pauseRecordsVersion: PAUSE_RECORDS_VERSION,
				pauseRecords: this.pauses?.serialize() ?? [],
				// Omitted when empty, so a user who never reorders keeps an unchanged data.json.
				...(order.length > 0 ? { cardOrder: order } : {}),
				...(stagedOrder.length > 0 ? { stagedOrder } : {}),
			});
			this.fileSettings = written;
		});
		this.saveChain = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	onload(): void {
		const log = (message: string) => console.error("[tasknotes-timer-pane] " + message);
		// Cancellable one-off timers; bridge.dispose() cancels any that are still pending.
		const schedule: Schedule = (fn, ms) => {
			const id = window.setTimeout(fn, ms);
			return () => window.clearTimeout(id);
		};
		const bridge = new TaskNotesBridge({
			lookupPlugin: () => this.app.plugins?.getPlugin(TASKNOTES_PLUGIN_ID) ?? null,
			log,
			schedule,
		});
		// The one pause store: plugin-scoped so pauses outlive the pane, shared by store and controller.
		// Every pause change rewrites data.json with the current settings too.
		const pauses = new PauseStore({ log, persist: () => this.persistAll() });
		this.pauses = pauses;
		// Pane-local card order, persisted through the same single writer.
		const cardOrder = new CardOrderStore({ log, persist: () => this.persistAll() });
		this.cardOrder = cardOrder;
		const stagedOrder = new StagedOrderStore({ log, persist: () => this.persistAll() });
		this.stagedOrder = stagedOrder;
  const completions = new CompletionStore({ persist: () => this.persistAll(), log });
  this.completions = completions;
		// The vault can only tell a deleted note from one not yet indexed once the layout is ready (Pitfall 2).
		let layoutReady = false;
		const store = new TimerStore({
			gateway: bridge,
			log,
			schedule,
			pauses,
			fileCheck: () => (layoutReady ? (path: string) => this.app.vault.getFileByPath(path) !== null : null),
		});
		// The one serial queue every pane write goes through.
		const queue = new WriteQueue();
		const staging = new StagingStore({ gateway: bridge, log, schedule, completions, resolveLink: (reference, sourcePath) => this.app.metadataCache.getFirstLinkpathDest(reference.replace(/^\[\[|\]\]$/g, "").split("|")[0]!.split("#")[0]!, sourcePath)?.path ?? null, ready: () => this.settingsReady, order: stagedOrder,
			fileCheck: () => (layoutReady ? (path: string) => this.app.vault.getFileByPath(path) !== null : null) });
		// The only place the plugin creates Notices; state and model code receive this function.
		const notify = (message: string) => {
			new Notice(message);
		};
		const newCorrelationId = () => crypto.randomUUID();
		const taskCreation = new PickerCreationController({ gateway: bridge, queue, notify, newCorrelationId });
		const controller = new TimerController({ gateway: bridge, store, queue, notify, newCorrelationId, log, pauses,
			notifyCountdownElapsed: title => { void showCountdownNotification(this.paneSettings, title).catch(() => log("Countdown notification failed.")); },
			getSettings: () => this.paneSettings, settingsReady: () => this.settingsReady });
		const idleCards = new IdleCardStore({ gateway: bridge, pauses, order: cardOrder, controller, notify, log,
			persist: () => this.persistAll(), fileCheck: () => layoutReady ? path => this.app.vault.getFileByPath(path) !== null : null,
			visibleKeys: () => { const snapshot = store.getSnapshot(); return snapshot?.primary ? [snapshot.primary, ...snapshot.others].map(timer => timer.sessionKey) : []; } });
		this.idleCards = idleCards;
		this.register(bridge.onState(() => { idleCards.invalidate(); void idleCards.refresh(); }));
		this.register(bridge.onData(() => { void idleCards.refresh(); }));
		const stagingController = new StagingController({ gateway: bridge, store, staging, queue, newCorrelationId, log, pauses, notify,
			getSettings: () => this.paneSettings, settingsReady: () => this.settingsReady, timerBusy: () => controller.isBusy(),
			commitOrder: async (path, action, beforePath) => { if (action === "stage") stagedOrder.insertBefore(path, beforePath); else stagedOrder.removePath(path, false); await stagedOrder.commit(); } });
		// TaskNotes exposes its Note actions submenu through Obsidian's file-menu event.
		this.registerEvent(this.app.workspace.on("file-menu", (menu, file, source) => {
			if (source !== "tasknotes-context-menu" || !(file instanceof TFile)) return;

			const snapshot = staging.getSnapshot();
			const task = staging.getCachedTask(file.path) ?? snapshot.items.find(item => item.taskPath === file.path)?.task;
			const stagedTask = task && isStageReserved(task) ? task : undefined;
			const focused = !!stagedTask && isFocused(stagedTask);
			const disabled = !bridge.stagingAvailability().available || stagingController.isBusy() || controller.isBusy();
			const target = { taskPath: file.path, title: file.basename };
			menu.addItem(item => item
				.setTitle(stagedTask ? "Unstage task" : "Stage task")
				.setIcon(stagedTask ? "list-minus" : "list-plus")
				.setDisabled(disabled)
				.onClick(async () => {
					const result = stagedTask ? await stagingController.unstage(target) : await stagingController.stage(target);
					if (result.warning) notify(result.warning);
					else if (result.message) notify(result.message);
					else if (result.kind === "already-staged") notify("This task is already staged.");
				}));
			menu.addItem(item => item
				.setTitle(!stagedTask ? "Stage & focus task" : focused ? "Unfocus task" : "Focus task")
				.setIcon(focused ? "eye-off" : "eye")
				.setDisabled(disabled || !snapshot.canFocus)
				.onClick(async () => {
					if (stagedTask) await stagingController.setFocused(target, !focused);
					else {
						// Both fields are written together after the controller validates setup and task status.
						const result = await stagingController.stage({ ...target, focused: true });
						if (result.warning) notify(result.warning);
						else if (result.message) notify(result.message);
						else if (result.kind === "already-staged") notify("This task is already staged. Reopen the menu to focus it.");
					}
				}));
		}));
  const completion = new CompletionController({ gateway: bridge, queue, timer: controller, notify, log, newCorrelationId,
   settingsReady: () => this.settingsReady, getSettings: () => this.paneSettings,
   getRecords: () => completions.records(), storageAvailable: () => completions.available(),
   saveRecord: record => completions.saveRecord(record),
   otherBusy: () => stagingController.isBusy(), clearPause: path => pauses.remove(path),
   resolveLink: (reference, sourcePath) => this.app.metadataCache.getFirstLinkpathDest(reference.replace(/^\[\[|\]\]$/g, "").split("|")[0]!.split("#")[0]!, sourcePath)?.path ?? null,
   refresh: async () => { await Promise.all([store.refreshNow(), staging.refreshNow()]); } });
  controller.setCompletionHandler(target => completion.complete({ sourcePath: target.taskPath, title: target.title,
   entry: target.startTime ? { taskPath: target.taskPath, startTime: target.startTime } : undefined }));
		this.register(() => {
			taskCreation.dispose();
			idleCards.dispose();
			store.dispose();
			staging.dispose();
			bridge.dispose();
		});

		// Registered synchronously so Obsidian can restore a saved pane leaf (PANE-03).
		this.registerView(VIEW_TYPE_TIMER_PANE, (leaf) => new TimerPaneView(leaf, { gateway: bridge, store, controller, countdown: controller, completion, completions, cardOrder, stagedOrder, staging, stagingController, idleCards, taskCreation,
			focusFilter: {
				load: async () => { await this.settingsReady; return this.stagedFocusedOnly; },
				save: async focusedOnly => { await this.settingsReady; this.stagedFocusedOnly = focusedOnly; await this.persistAll(); },
			},
		}));
		this.settingsReady = this.loadData().then((data: unknown) => {
			this.dataReadable = true;
			this.stagedFocusedOnly = loadFocusedFilter(data);
			this.paneSettings = loadSettings(data);
			this.fileSettings = { ...this.paneSettings };
			this.extras = extrasOf(data);
			delete this.extras.stagedFocusedOnly;
   completions.load(data);
			pauses.load(loadPauseRecords(data));
			cardOrder.load(loadCardOrder(data));
			stagedOrder.load(loadStagedOrder(data));
			idleCards.load(data); void idleCards.refresh();
		}).catch(() => { idleCards.load({}, false); completions.load({ completionRecordsVersion: "unreadable" }); log("Loading timer pane settings failed; using defaults."); pauses.load([]); cardOrder.load([]); stagedOrder.load([]); });
		this.addSettingTab(new TimerPaneSettingTab(this.app, this, {
			gateway: bridge,
			getSettings: () => this.paneSettings,
			configureTaskNotes: async () => {
				const taskNotes = this.app.plugins?.getPlugin(TASKNOTES_PLUGIN_ID);
				try {
					const stagedMessage = await configureStagedField(taskNotes);
					const focusedMessage = await configureFocusedField(taskNotes);
					return `${stagedMessage} ${focusedMessage}`;
				} finally { await staging.refreshNow(); }
			},
			ready: () => this.settingsReady,
			saveSettings: async settings => {
				await this.settingsReady;
				await this.persistAll(settings);
				this.paneSettings = { ...settings };
    staging.checkDay();
				await store.refreshNow();
				await staging.refreshNow();
			},
		}));

		// Never blocks or waits on TaskNotes: the pane renders whatever state the bridge is in.
		const open = () =>
			void this.activateView().catch((error: unknown) =>
				log("Opening the timer pane failed: " + (error instanceof Error ? error.message : String(error))),
			);
		this.addRibbonIcon("timer", "Open TaskNotes Task Control", open);
		this.addCommand({ id: "open-timer-pane", name: "Open timer pane", callback: open });

		this.app.workspace.onLayoutReady(() => {
			layoutReady = true;
			bridge.probe();
			void idleCards.refresh();
		});
		this.registerInterval(window.setInterval(() => bridge.probe(), PROBE_INTERVAL_MS));
		// Backstop for anything no event reports; a no-op unless TaskNotes is ready.
		this.registerInterval(window.setInterval(() => store.resync(), SAFETY_RESYNC_MS));
		this.registerInterval(window.setInterval(() => staging.resync(), SAFETY_RESYNC_MS));
		this.registerInterval(window.setInterval(() => {
			if (bridge.getState().kind === "ready") void controller.expireCountdowns(Date.now()).catch(() => log("Checking expired countdowns failed."));
		}, 1000));
		// Deleting or renaming a note in Obsidian emits no TaskNotes runtime event (Pitfall 4).
		// These are Obsidian-owned events, so Obsidian's registry releases them on unload.
		// The pause changes synchronously, before TaskNotes re-indexes the note under its new
		// path and before the next refresh reads it (D-12). Also works for folders.
		this.registerEvent(this.app.vault.on("delete", file => {
			idleCards.removePath(file.path);
			controller.moveCountdownDrafts(file.path);
			pauses.removePath(file.path);
			store.requestRefresh();
			staging.invalidate(); staging.requestRefresh();
		}));
		this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
			idleCards.renamePath(oldPath, file.path);
			controller.moveCountdownDrafts(oldPath, file.path);
			pauses.renamePath(oldPath, file.path);
			staging.renamePath(oldPath, file.path);
			stagedOrder.renamePath(oldPath, file.path);
			store.requestRefresh();
			staging.requestRefresh();
		}));
	}

	/** Reveals the existing pane leaf wherever it is, or creates one in the right sidebar. Never a second leaf. */
	private async activateView(): Promise<void> {
		const { workspace } = this.app;
		const existing = workspace.getLeavesOfType(VIEW_TYPE_TIMER_PANE)[0];
		if (existing) {
			await workspace.revealLeaf(existing);
			return;
		}
		await workspace.ensureSideLeaf(VIEW_TYPE_TIMER_PANE, "right", { active: true, reveal: true });
	}
}

