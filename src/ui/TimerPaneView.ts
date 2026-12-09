/*
 * The sidebar pane. Builds its frame once in onOpen and updates it in place from the
 * bridge state and the store snapshot: one card per timer session (running or
 * paused), reconciled by session key.
	 * Each tab panel owns its content visibility; bridge subscriptions stay shared.
 */
import {
	ItemView,
	Notice,
	setIcon,
	setTooltip,
	type WorkspaceLeaf,
	type ViewStateResult,
} from "obsidian";
import { TaskCard, type TaskCardModel } from "./TaskCard";
import type { StagingStore } from "../state/StagingStore";
import type { StagingController } from "../state/StagingController";
import { displayTitle, taskDisplayKey } from "../model/timeMath";
import { normalizeTimerPath } from "../model/pomodoroOwnership";
import { orderStaged } from "../model/staging";
import { isFocused } from "../model/focusing";
import { stagedHierarchy } from "../model/stagedHierarchy";
import type { StagedOrderStore } from "../state/StagedOrderStore";
import { CardList } from "./CardList";
import { CardRelationships, type CardRelationshipSnapshot } from "../state/CardRelationships";
import {
	derivePaneState,
	detectWakeGap,
	type OpenTimer,
	type PaneState,
} from "../model/timeMath";
import { orderTimers } from "../model/cardOrder";
import type { CardOrderStore } from "../state/CardOrderStore";
import type { TimerController } from "../state/TimerController";
import type { TimerStore } from "../state/TimerStore";
import type { TaskNotesGateway } from "../tasknotes/TaskNotesBridge";
import { TaskPickerModal } from "./TaskPickerModal";
import type { CompletionController } from "../state/CompletionController";
import type { CompletionStore } from "../state/CompletionStore";
import { idleCardKey, type IdleCardStore } from "../state/IdleCardStore";
import type { PickerCreationController } from "../state/PickerCreationController";

const timerCardKey = (timer: TaskCardModel): string => timer.state === "idle" ? idleCardKey(timer.taskPath) : timer.sessionKey;

export const VIEW_TYPE_TIMER_PANE = "tasknotes-timer-pane";

export interface TimerPaneServices {
 focusFilter?: { load(): Promise<boolean>; save(focusedOnly: boolean): Promise<void> };
 idleCards?: IdleCardStore;
 completions?: CompletionStore;
 completion?: CompletionController;
	gateway: TaskNotesGateway;
	store: TimerStore;
	cardOrder: CardOrderStore;
	controller: Pick<TimerController, "stop" | "start" | "stopAll" | "complete" | "pause" | "resume" | "stopPaused" | "pauseAll" | "resumeAll" | "completionAvailable" | "isBusy" | "subscribeBusy">;
	countdown?: Pick<TimerController, "countdownDraft" | "setCountdownDraft">;
	staging?: StagingStore;
	stagingController?: StagingController;
	stagedOrder?: StagedOrderStore;
	taskCreation?: PickerCreationController;
}

const PANE_STATES: readonly PaneState[] = ["running", "idle", "loading", "missing", "incompatible"];
const FOCUS_SETUP_REQUIRED = "Configure TaskNotes in Task Control settings to stage and focus tasks";
export type PaneTab = "staged" | "timers";
let nextPaneId = 0;

interface TabElements {
	button: HTMLButtonElement;
	count: HTMLElement;
	panel: HTMLElement;
	heading: HTMLElement;
	body: HTMLElement;
	meta: HTMLElement;
	retry?: HTMLButtonElement;
}

interface PaneElements {
	root: HTMLElement;
	start: HTMLButtonElement;
	focusFilter: HTMLElement;
	filterAll: HTMLButtonElement;
	filterFocused: HTMLButtonElement;
	bulkControls: HTMLElement;
	pauseAll: HTMLButtonElement;
	resumeAll: HTMLButtonElement;
	stopAll: HTMLButtonElement;
	pomodoroNote: HTMLElement;
	cards: HTMLElement;
	heading: HTMLElement;
	body: HTMLElement;
	meta: HTMLElement;
	tabs: Record<PaneTab, TabElements>;
}

function setTextIfChanged(el: HTMLElement, text: string): void {
 if (el.textContent !== text) el.setText(text);
}

export class TimerPaneView extends ItemView {
	private readonly services: TimerPaneServices;
	private els: PaneElements | null = null;
	/** Cards by timer key, in display order. */
	private cards: CardList<TaskCardModel, TaskCard> | null = null;
	private stagedCards: CardList<TaskCardModel, TaskCard> | null = null;
	private stagedRelationships = new Map<string, CardRelationshipSnapshot>();
	private stagedDetails = new Map<string, { focused: boolean; expanded: boolean }>();
	private relationships: CardRelationships | null = null;
	private tab: PaneTab = "timers";
	private focusedOnly = false;
	private filterRestored = false;
	private readonly paneId = `tntp-pane-${++nextPaneId}`;
	/** Wall-clock time of the previous tick, for sleep/wake gap detection. */
	private lastTickMs: number | null = null;
	/** Whether the content was visible on the previous tick, for reveal detection. */
	private wasShown = false;
	private picker: TaskPickerModal | null = null;
	private completionReady = false;
	private completionGeneration = 0;
	private closed = true;

	constructor(leaf: WorkspaceLeaf, services: TimerPaneServices) {
		super(leaf);
		this.services = services;
	}

	getViewType(): string {
		return VIEW_TYPE_TIMER_PANE;
	}

	getDisplayText(): string {
		return "TaskNotes Task Control";
	}

	getIcon(): string {
		return "timer";
	}

	override getState(): Record<string, unknown> {
		return { ...super.getState(), tab: this.tab, focusedOnly: this.focusedOnly };
	}

	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		if (state !== null && typeof state === "object" && "focusedOnly" in state && typeof state.focusedOnly === "boolean") {
			this.focusedOnly = state.focusedOnly; this.filterRestored = true;
		}
		this.tab = state !== null && typeof state === "object" && !Array.isArray(state) &&
			"tab" in state && (state.tab === "staged" || state.tab === "timers") ? state.tab : "timers";
		this.updateTabs();
		await super.setState(state, result);
	}

	onOpen(): Promise<void> {
		this.closed = false;
		const { gateway, store } = this.services;
		this.contentEl.empty();
		this.lastTickMs = null;
		this.wasShown = false;
		this.cards?.dispose();
		this.stagedCards?.dispose();
		this.cards = null;
		this.relationships?.dispose();
		this.stagedRelationships.clear();
		this.stagedDetails.clear();
		const relationships = new CardRelationships(gateway);
		this.relationships = relationships;
		this.register(() => relationships.dispose());
		const root = this.contentEl.createDiv({ cls: ["tntp-pane", "tntp-pane--loading"] });
		const reorderStatus = root.createDiv({ cls: ["tntp-visually-hidden", "tntp-reorder-status"], attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" } });
		const announceMove = (card: TaskCard, position: number, count: number) => reorderStatus.setText(`${card.currentModel.title}, position ${position} of ${count}`);
		const row = root.createDiv({ cls: "tntp-tab-row" });
		const navigation = row.createDiv({ cls: "tntp-navigation" });
		const strip = navigation.createDiv({ cls: "tntp-tabs", attr: { role: "tablist", "aria-label": "Task views" } });
		const refresh = navigation.createEl("button", { cls: "tntp-refresh", attr: { "aria-label": "Refresh task titles" } });
		setIcon(refresh, "refresh-cw");
		setTooltip(refresh, "Refresh task titles");
		this.registerDomEvent(refresh, "click", () => {
			for (const card of this.cards?.values() ?? []) card.refreshTitles();
			for (const card of this.stagedCards?.values() ?? []) card.refreshTitles();
		});
		const stagedButton = strip.createEl("button", { text: "Staged", cls: "tntp-tabs__tab" });
		const timersButton = strip.createEl("button", { text: "Timers", cls: "tntp-tabs__tab" });
		const stagedCount = stagedButton.createSpan({ cls: "tntp-tabs__count", text: " 0" });
		const focusFilter = row.createDiv({ cls: "tntp-focus-filter", attr: { role: "group", "aria-label": "Staged task filter" } });
		const filterAll = focusFilter.createEl("button", { text: "All", attr: { type: "button" } });
		const filterFocused = focusFilter.createEl("button", { text: "Focused", attr: { type: "button" } });
		for (const [button, focusedOnly] of [[filterAll, false], [filterFocused, true]] as const) {
			this.registerDomEvent(button, "click", () => {
				if (this.focusedOnly === focusedOnly) return;
				this.focusedOnly = focusedOnly;
				this.filterRestored = true;
				void this.services.focusFilter?.save(focusedOnly).catch(() => new Notice("Couldn't save the staged filter. It may reset when reopening."));
				this.render(); this.app.workspace.requestSaveLayout();
			});
		}
		const timersCount = timersButton.createSpan({ cls: "tntp-tabs__count", text: " 0" });
		const stagedPanel = root.createDiv({ cls: ["tntp-panel", "tntp-panel--staged"] });
		const timersPanel = root.createDiv({ cls: ["tntp-panel", "tntp-panel--timers"] });
		const stagedList = stagedPanel.createDiv({ cls: "tntp-cards" });
		let stagedRenderScheduled = false;
		this.stagedCards = new CardList(stagedList, {
			key: timer => timer.taskPath,
			create: (parent, timer) => new TaskCard(parent, timer, {
				app: this.app, gateway, relationships,
				controller: this.services.controller, completion: this.services.completion, isBusy: () => this.isBusy(),
				countdown: this.services.countdown, onCountdownChange: () => this.render(),
				unstage: this.services.stagingController ? target => this.services.stagingController!.unstage(target) : undefined,
				onDetailsToggle: (task, expanded) => {
					const path = normalizeTimerPath(task.taskPath);
					const focused = !!task.focused;
					if (expanded === focused) this.stagedDetails.delete(path);
					else this.stagedDetails.set(path, { focused, expanded });
					this.render();
				},
				setFocused: this.services.stagingController ? async (target, focused) => {
					const doc = this.containerEl.doc;
					const restoreFocus = !!doc.activeElement && stagedPanel.contains(doc.activeElement);
					const result = await this.services.stagingController!.setFocused(target, focused);
					// Disabling the busy button can blur it before its filtered card disappears.
					if (!this.closed && result.kind === "updated" && this.focusedOnly && !focused && restoreFocus &&
						(!doc.activeElement || doc.activeElement === doc.body)) this.els?.filterFocused.focus();
					return result;
				} : undefined,
				onRelationships: snapshot => {
					this.stagedRelationships.set(timer.taskPath, snapshot);
					if (stagedRenderScheduled) return;
					stagedRenderScheduled = true;
					queueMicrotask(() => {
						stagedRenderScheduled = false;
						if (this.relationships === relationships) this.render();
					});
				},
			}),
			update: (card, timer) => card.update(timer, false),
			dispose: card => card.dispose(),
			commitOrder: order => this.services.stagedOrder?.reorder(order),
			onMove: announceMove,
			scrollContainer: stagedPanel,
		});
		const stagedMessage = stagedPanel.createDiv({ cls: "tntp-message", attr: { "aria-live": "polite" } });
		const stagedHeading = stagedMessage.createDiv({ cls: "tntp-message__heading" });
		const stagedBody = stagedMessage.createDiv({ cls: "tntp-message__body" });
		const stagedMeta = stagedMessage.createDiv({ cls: "tntp-message__meta" });
		const stagedRetry = stagedMessage.createEl("button", { cls: "tntp-message__retry", text: "Check for TaskNotes" });
		this.registerDomEvent(stagedRetry, "click", () => { gateway.probe(); void this.services.staging?.refreshNow(); });
		this.registerDomEvent(stagedButton, "click", () => this.selectTab("staged"));
		this.registerDomEvent(timersButton, "click", () => this.selectTab("timers"));
		const start = row.createEl("button", { text: "+", cls: "tntp-start" });
		const header = row.createDiv({ cls: "tntp-header" });
		const pauseAll = header.createEl("button", { text: "Pause all", cls: "tntp-pause-all" });
		const resumeAll = header.createEl("button", { text: "Resume all", cls: "tntp-resume-all" });
		const stopAll = header.createEl("button", { text: "Stop all", cls: "tntp-stop-all" });
		this.registerDomEvent(start, "click", () => this.tab === "staged" ? this.openStagePicker(null) : this.openPicker());
		this.registerDomEvent(pauseAll, "click", () => {
			if (!this.services.controller.isBusy() && !pauseAll.disabled) void this.services.controller.pauseAll();
		});
		this.registerDomEvent(resumeAll, "click", () => {
			if (!this.services.controller.isBusy() && !resumeAll.disabled) void this.services.controller.resumeAll();
		});
		this.registerDomEvent(stopAll, "click", () => {
			if (!this.services.controller.isBusy() && !stopAll.disabled) void this.services.controller.stopAll();
		});
		// D-15: shown only while TaskNotes is ready but Pomodoro ownership cannot be read.
		const pomodoroNote = timersPanel.createDiv({ cls: ["tntp-label", "tntp-pomodoro-note"], text: "Can't check Pomodoro. Showing all timers." });
		const cards = timersPanel.createDiv({ cls: "tntp-cards" });
		this.cards = new CardList(cards, {
			key: timerCardKey,
			create: (parent, timer) => new TaskCard(parent, timer, { app: this.app, gateway, relationships, controller: this.services.controller, completion: this.services.completion, isBusy: () => this.isBusy(), countdown: this.services.countdown, onCountdownChange: () => this.render(), removeIdle: path => this.services.idleCards!.remove(path), startIdle: (path, title, countdownMs) => this.services.idleCards!.start(path, title, countdownMs) }),
			update: (card, timer) => card.update(timer, this.completionReady),
			dispose: card => card.dispose(),
			commitOrder: order => this.services.cardOrder.reorder(order),
			onMove: announceMove,
			scrollContainer: timersPanel,
		});

		const message = timersPanel.createDiv({ cls: "tntp-message", attr: { "aria-live": "polite" } });
		const heading = message.createDiv({ cls: "tntp-message__heading" });
		const body = message.createDiv({ cls: "tntp-message__body" });
		const meta = message.createDiv({ cls: ["tntp-label", "tntp-message__meta"] });
		const retry = message.createEl("button", { cls: "tntp-message__retry", text: "Check for TaskNotes" });
		this.registerDomEvent(retry, "click", () => gateway.probe());

		this.els = { root, start, focusFilter, filterAll, filterFocused, bulkControls: header, pauseAll, resumeAll, stopAll, pomodoroNote, cards, heading, body, meta, tabs: {
			staged: { button: stagedButton, count: stagedCount, panel: stagedPanel, heading: stagedHeading, body: stagedBody, meta: stagedMeta, retry: stagedRetry },
			timers: { button: timersButton, count: timersCount, panel: timersPanel, heading, body, meta },
		} };
		for (const tab of ["staged", "timers"] as const) {
			const { button, panel } = this.els.tabs[tab];
			const tabId = `${this.paneId}-${tab}-tab`;
			const panelId = `${this.paneId}-${tab}-panel`;
			button.setAttribute("id", tabId);
			button.setAttribute("role", "tab");
			button.setAttribute("aria-controls", panelId);
			panel.setAttribute("id", panelId);
			panel.setAttribute("role", "tabpanel");
			panel.setAttribute("aria-labelledby", tabId);
			this.registerDomEvent(button, "keydown", event => this.tabKeydown(event));
		}
		this.updateTabs();

		this.register(store.subscribe(() => { this.render(); void this.refreshCompletion(); }));
		if (this.services.idleCards) this.register(this.services.idleCards.subscribe(() => this.render()));
		if (this.services.staging) this.register(this.services.staging.subscribe(rename => {
			if (rename) {
				const { from, to } = rename;
				for (const [path, details] of [...this.stagedDetails]) {
					if (path !== from && !path.startsWith(`${from}/`)) continue;
					this.stagedDetails.delete(path);
					this.stagedDetails.set(to + path.slice(from.length), details);
				}
			}
			this.render();
		}));
		if (this.services.completions) this.register(this.services.completions.subscribe(() => this.render()));
		if (this.services.stagingController) this.register(this.services.stagingController.subscribeBusy(() => this.render()));
		if (this.services.taskCreation) this.register(this.services.taskCreation.subscribe(() => this.render()));
		this.register(gateway.onState(() => { this.render(); void this.refreshCompletion(); }));
		this.register(this.services.controller.subscribeBusy(() => this.render()));
		// Keeps two open panes in the same order.
		this.register(this.services.cardOrder.subscribe(() => this.render()));
		if (this.services.stagedOrder) this.register(this.services.stagedOrder.subscribe(() => this.render()));
		this.registerInterval(window.setInterval(() => this.tick(), 1000));
		// The pane's own document and window, so this also works in a pop-out window.
		// Electron may suspend timers in the background or during OS sleep: tick at once
		// from the wall clock and re-read TaskNotes when the pane can be seen again.
		this.registerDomEvent(this.containerEl.doc, "visibilitychange", () => {
			if (this.containerEl.doc.visibilityState !== "visible") return;
			this.tick();
			store.requestRefresh();
			this.services.staging?.requestRefresh();
			void this.services.idleCards?.refresh();
		});
		this.registerDomEvent(this.containerEl.win, "focus", () => {
			this.tick();
			store.requestRefresh();
			this.services.staging?.requestRefresh();
			void this.services.idleCards?.refresh();
		});
		gateway.probe();
		void this.services.idleCards?.refresh();
		this.render();
		void this.refreshCompletion();
		if (!this.filterRestored) void this.services.focusFilter?.load().then(focusedOnly => {
			if (this.closed || this.filterRestored) return;
			this.focusedOnly = focusedOnly; this.render();
		}).catch(() => { /* Default to All when preferences cannot be loaded. */ });
		return Promise.resolve();
	}

	onClose(): Promise<void> {
		this.closed = true;
		this.completionGeneration++;
		this.completionReady = false;
		this.picker?.close();
		this.picker = null;
		this.cards?.dispose();
		this.stagedCards?.dispose();
		this.stagedCards = null;
		this.stagedRelationships.clear();
		this.stagedDetails.clear();
		this.relationships?.dispose();
		this.relationships = null;
		this.els = null;
		this.cards = null;
		return Promise.resolve();
	}

	private selectTab(tab: PaneTab): void {
		const changed = this.tab !== tab;
		this.tab = tab;
		this.updateTabs();
		if (changed) this.app.workspace.requestSaveLayout();
	}

	private tabKeydown(event: KeyboardEvent): void {
		if (!this.els) return;
		let next: PaneTab;
		switch (event.key) {
			case "ArrowLeft":
			case "ArrowRight": next = this.tab === "staged" ? "timers" : "staged"; break;
			case "Home": next = "staged"; break;
			case "End": next = "timers"; break;
			case "Tab": {
				if (event.shiftKey) return;
				const panel = this.els.tabs[this.tab].panel;
				if (panel.getAttribute("tabindex") === "0") {
					event.preventDefault();
					panel.focus();
				}
				return;
			}
			default: return;
		}
		event.preventDefault();
		this.selectTab(next);
		this.els.tabs[next].button.focus();
	}

	private updateTabs(): void {
		if (!this.els) return;
		if (this.tab === "timers") this.els.bulkControls.removeAttribute("hidden");
		else this.els.bulkControls.setAttribute("hidden", "");
		for (const tab of ["staged", "timers"] as const) {
			const { button, panel } = this.els.tabs[tab];
			button.toggleClass("tntp-tabs__tab--active", tab === this.tab);
			button.setAttribute("aria-selected", String(tab === this.tab));
			button.setAttribute("tabindex", tab === this.tab ? "0" : "-1");
			if (tab === this.tab) panel.removeAttribute("hidden");
			else panel.setAttribute("hidden", "");
		}
		this.render();
	}

	private updatePanelFocus(): void {
		if (!this.els) return;
		for (const tab of ["staged", "timers"] as const) {
			const { panel } = this.els.tabs[tab];
			// Headers precede the body, so their enabled actions are the first Tab target.
			const enabled = Array.from(panel.querySelectorAll<HTMLButtonElement>("button"))
				.some(button => !button.disabled && (!button.classList.contains("tntp-message__retry") ||
					panel.classList.contains("tntp-panel--missing") || panel.classList.contains("tntp-panel--incompatible") || panel.classList.contains("tntp-panel--staging-retry")));
			panel.setAttribute("tabindex", tab === this.tab && !enabled ? "0" : "-1");
		}
	}

	private openPicker(): void {
  const { gateway, idleCards, taskCreation } = this.services;
  if (this.picker || this.isBusy() || !idleCards?.availability().available) return;
  const creation = taskCreation ? {
   coordinator: taskCreation,
   destinationAvailability: () => this.services.controller.isBusy() || idleCards.isBusy()
    ? { available: false, reason: "Another task action is in progress" }
    : idleCards.availability(),
   subscribeDestination: (listener: () => void) => {
    const offs = [idleCards.subscribe(listener), this.services.controller.subscribeBusy(listener)];
    return () => { for (const off of offs) off(); };
   },
  } : undefined;
  const modal = new TaskPickerModal(this.app, { mode: "add", gateway, controller: idleCards, creation, onClose: () => {
   if (this.picker === modal) this.picker = null;
  } });
  this.picker = modal;
  modal.open();
 }

	private isBusy(): boolean { return this.services.controller.isBusy() || !!this.services.stagingController?.isBusy() || !!this.services.idleCards?.isBusy() || !!this.services.taskCreation?.isBusy(); }

	private openStagePicker(beforePath?: string | null): void {
		const { gateway, staging, stagingController, taskCreation } = this.services;
		if (this.picker || !stagingController || !staging?.getSnapshot().canStage || stagingController.isBusy() || this.services.controller.isBusy()) return;
		const focused = this.focusedOnly;
		if (focused && !staging.getSnapshot().canFocus) return;
		const creation = taskCreation ? {
			coordinator: taskCreation,
			destinationAvailability: () => {
				const snapshot = staging.getSnapshot();
				if (!snapshot.canStage) return { available: false, reason: "Staging is unavailable" };
				if (focused && !snapshot.canFocus) return { available: false, reason: FOCUS_SETUP_REQUIRED };
				if (stagingController.isBusy() || this.services.controller.isBusy()) return { available: false, reason: "Another task action is in progress" };
				return gateway.stagingAvailability();
			},
			subscribeDestination: (listener: () => void) => {
				const offs = [staging.subscribe(listener), stagingController.subscribeBusy(listener), this.services.controller.subscribeBusy(listener)];
				return () => { for (const off of offs) off(); };
			},
		} : undefined;
		const modal = new TaskPickerModal(this.app, { mode: "stage", gateway, controller: stagingController, beforePath, focused, creation, onClose: () => { if (this.picker === modal) this.picker = null; } });
		this.picker = modal; modal.open();
	}

	/** Every open timer in display order (the saved order, new timers on top); none unless running. */
	private currentTimers(): { state: PaneState; timers: TaskCardModel[] } {
		const snapshot = this.services.store.getSnapshot();
		const state = derivePaneState(this.services.gateway.getState(), snapshot);
		if (state !== "running" && state !== "idle") return { state, timers: [] };
		const active: OpenTimer[] = snapshot?.primary ? [snapshot.primary, ...snapshot.others] : [];
		const represented = new Set(active.map(timer => normalizeTimerPath(timer.taskPath)));
		const idle = this.services.idleCards?.models().filter(timer => !represented.has(normalizeTimerPath(timer.taskPath))) ?? [];
		return { state, timers: orderTimers<TaskCardModel>([...idle, ...active], this.services.cardOrder.get(), timerCardKey) };
	}

	private render(): void {
		const els = this.els;
		if (!els) return;
		const { state, timers } = this.currentTimers();
		els.focusFilter.hidden = this.tab !== "staged";
		els.filterAll.setAttribute("aria-pressed", String(!this.focusedOnly));
		els.filterFocused.setAttribute("aria-pressed", String(this.focusedOnly));
		const connected = state === "running" || state === "idle";
		els.root.toggleClass("tntp-pane--tasknotes-v5", connected && this.services.gateway.getTaskNotesMajorVersion?.() === 5);
		const stageLabel = this.focusedOnly ? "Stage and focus tasks" : "Stage tasks";
		els.start.setAttribute("aria-label", this.tab === "staged" ? stageLabel : "Add task");
		const stagedSnapshot = this.services.staging?.getSnapshot();
		const needsFocusSetup = this.focusedOnly && !stagedSnapshot?.canFocus;
		const gate = this.tab === "staged" ? {
			available: !!stagedSnapshot?.canStage && !needsFocusSetup,
			reason: stagedSnapshot?.canStage && needsFocusSetup ? FOCUS_SETUP_REQUIRED : stageLabel,
		} : this.services.idleCards?.availability() ?? { available: false, reason: "Loading saved tasks" };
		els.start.disabled = !connected || !gate.available || this.isBusy();
		setTooltip(els.start, gate.reason);
		const header = this.services.store.getHeaderState();
		const busy = this.isBusy();
		const busyTip = "A timer action is in progress";
		els.pauseAll.disabled = !connected || busy || !header.readable || header.eligibleCount === 0;
		setTooltip(els.pauseAll, busy ? busyTip : !header.readable ? "Cannot verify Pomodoro ownership" : header.eligibleCount === 0 ? "No running timers to pause" : "Pause all running timers");
		els.resumeAll.disabled = !connected || busy || header.pausedCount === 0;
		setTooltip(els.resumeAll, busy ? busyTip : header.pausedCount === 0 ? "No paused timers to resume" : "Resume all paused timers");
		const nothingToStop = header.eligibleCount === 0 && header.pausedCount === 0;
		els.stopAll.disabled = !connected || busy || !header.readable || nothingToStop;
		setTooltip(els.stopAll, busy ? "A timer action is in progress" : !header.readable ? "Cannot verify Pomodoro ownership" : nothingToStop ? "No timers to stop" : "Stop all timers and clear paused ones");
		for (const candidate of PANE_STATES) els.root.toggleClass(`tntp-pane--${candidate}`, candidate === state);
		els.root.toggleClass("tntp-pane--pomodoro-unknown", this.services.gateway.getState().kind === "ready" && !header.readable);
		const staging = this.services.staging?.getSnapshot();
		const stagedPaths = new Set(connected ? staging?.items.map(item => item.taskPath) : []);
		const stagedByPath = new Map(connected ? staging?.items.map(item => [item.taskPath, item]) : []);
		this.cards?.reconcile(timers.map(timer => ({ ...timer, stagedMetadata: stagedByPath.get(normalizeTimerPath(timer.taskPath))?.metadata })));
		els.tabs.timers.panel.toggleClass("tntp-panel--has-cards", connected && timers.length > 0);
		const runningCount = connected ? header.eligibleCount : 0;
		setTextIfChanged(els.tabs.staged.count, ` ${stagedPaths.size}`);
		setTextIfChanged(els.tabs.timers.count, ` ${runningCount}`);
		els.tabs.timers.count.toggleClass("tntp-tabs__count--running", runningCount > 0);
		if (connected) {
			for (const path of this.stagedDetails.keys()) if (!stagedPaths.has(path)) this.stagedDetails.delete(path);
		}
		const stagedModels: TaskCardModel[] = connected ? orderStaged(staging?.items ?? [], this.services.stagedOrder?.get() ?? []).map(item => {
			const matches = timers.filter(timer => timer.state !== "idle" && normalizeTimerPath(timer.taskPath) === item.taskPath);
			const timed = matches.find(timer => timer.state === "running") ?? matches[0];
			// The staged projection excludes completed and archived tasks. Reopening an
			// externally completed task restores focus if its staged and focused fields remain.
			const focused = isFocused(item.task);
			const details = this.stagedDetails.get(item.taskPath);
			// Compare every staged task before filtering so even hidden focus changes reset details.
			if (details && details.focused !== focused) this.stagedDetails.delete(item.taskPath);
			const detailsExpanded = details?.focused === focused ? details.expanded : focused;
			return {
				...(timed ?? { state: "idle" as const, title: displayTitle(item.task.title, item.taskPath), displayKey: taskDisplayKey(item.task) }),
				taskPath: item.taskPath, task: item.task, stagedCard: true, stagedMetadata: item.metadata,
				focused, canFocus: !!staging?.canFocus, detailsExpanded,
			};
		}) : [];
		for (const path of this.stagedRelationships.keys()) if (!stagedPaths.has(path)) this.stagedRelationships.delete(path);
		const visibleModels = this.focusedOnly ? stagedModels.filter(model => model.focused) : stagedModels;
		const activeElement = this.containerEl.doc.activeElement;
		const hadFocus = !!activeElement && els.tabs.staged.panel.contains(activeElement);
		this.stagedCards?.reconcile(visibleModels, stagedHierarchy(visibleModels.map(model => model.taskPath), this.stagedRelationships));
		if (hadFocus && activeElement && !els.tabs.staged.panel.contains(activeElement)) els.filterFocused.focus();
		const staged = els.tabs.staged;
		if (connected) {
			setTextIfChanged(staged.heading, "");
			setTextIfChanged(staged.body, "");
			setTextIfChanged(staged.meta, "");
			if (staging) {
				let heading = staging.loaded ? "" : "Loading staged tasks…";
				let body = "";
				if (!staging.supported) { heading = "Staging needs a TaskNotes update"; body = "Staging requires TaskNotes 4.13.0 or newer and the staging APIs. Update TaskNotes to use this tab."; }
				else if (staging.field.kind === "missing" || staging.field.kind === "wrong-type") { heading = "Set up the staged field"; body = "In TaskNotes settings → Task Properties → Custom User Fields, register key staged with type Date and no default value."; }
				else if (staging.field.kind === "ok" && staging.field.hasDefault) { heading = "Remove the staged field default"; body = "In TaskNotes settings → Task Properties → Custom User Fields, remove the default value from the staged Date field. Existing tasks remain usable."; }
				if (staging.warning) { heading = "Couldn't refresh staging"; body = staging.warning; }
				if (!heading && staging.loaded && visibleModels.length === 0) {
					heading = this.focusedOnly ? "No focused tasks" : "No staged tasks";
					if (!this.focusedOnly) body = "Choose + to stage tasks for upcoming work.";
					else if (staging.canFocus) body = "Choose + to stage and focus a task, or focus an existing staged task from All.";
					else body = FOCUS_SETUP_REQUIRED + ".";
				}
				setTextIfChanged(staged.heading, heading); setTextIfChanged(staged.body, body);
				staged.panel.toggleClass("tntp-panel--has-staged", visibleModels.length > 0);
				// `refreshNow()` temporarily marks the field unknown while checking TaskNotes.
				// Show Retry only when the completed read reports a real warning, not during that gap.
				staged.panel.toggleClass("tntp-panel--staging-retry", !!staging.warning);
				staged.retry?.setText("Retry");
			}
		} else this.renderMessage(staged, state);
		for (const candidate of PANE_STATES) {
			els.tabs.timers.panel.toggleClass(`tntp-panel--${candidate}`, candidate === state);
			staged.panel.toggleClass(`tntp-panel--${candidate}`, !connected && candidate === state);
		}
		this.updatePanelFocus();
		if (timers.length > 0) {
			this.writeTimes(Date.now());
			return;
		}
		this.renderMessage(els, state);
	}

	private async refreshCompletion(): Promise<void> {
		const generation = ++this.completionGeneration;
		this.completionReady = false;
		this.render();
		const ready = await this.services.controller.completionAvailable();
		if (this.closed || generation !== this.completionGeneration) return;
		this.completionReady = ready;
		this.render();
	}

	private renderMessage(els: Pick<TabElements, "heading" | "body" | "meta">, state: PaneState): void {
		let heading = "";
		let body = "";
		let meta = "";
		switch (state) {
			case "idle":
				heading = "No task is being timed";
				body = "Choose + beside the tabs, then Start on its card when you are ready to time it.";
				break;
			case "loading":
				body = "Connecting to TaskNotes…";
				break;
			case "missing":
				heading = "TaskNotes is not enabled";
				body =
					"This pane needs the TaskNotes plugin. Install or enable it in Settings → Community plugins, and the pane will connect on its own.";
				break;
			case "incompatible": {
				heading = "TaskNotes needs an update";
				body =
					"This pane needs TaskNotes 4.10 or later. Update it in Settings → Community plugins, and the pane will connect on its own.";
				const bridge = this.services.gateway.getState();
				const version = bridge.kind === "incompatible" ? bridge.version : null;
				if (version) meta = `Installed version: ${version}`;
				break;
			}
			case "running":
				break;
		}
		setTextIfChanged(els.heading, heading);
		setTextIfChanged(els.body, body);
		setTextIfChanged(els.meta, meta);
	}

	private writeTimes(nowMs: number): void {
  for (const card of this.cards?.values() ?? []) card.writeTimes(nowMs);
  for (const card of this.stagedCards?.values() ?? []) card.writeTimes(nowMs);
 }

	/**
	 * Wall-clock tick: every duration is recomputed from startTime and Date.now(), never
	 * counted, so the first tick after sleep is already right. It never calls TaskNotes;
	 * after a wake gap or a reveal it asks the store for a (debounced) refresh.
	 */
	private tick(): void {
		const now = Date.now();
		this.services.staging?.checkDay(now);
		const { store } = this.services;
		// A wake or throttle gap: data may have changed while timers were suspended.
		if (detectWakeGap(this.lastTickMs, now)) { store.requestRefresh(); this.services.staging?.requestRefresh(); }
		this.lastTickMs = now;
		const shown = this.contentEl.isShown();
		// Revealed (sidebar tab switched back, pane expanded): re-read TaskNotes.
		if (shown && !this.wasShown) { store.requestRefresh(); this.services.staging?.requestRefresh(); }
		this.wasShown = shown;
		// Hidden: no DOM writes.
		if (!shown) return;
		this.writeTimes(now);
	}
}
