import { expect, test, vi } from "vitest";
import { StagingController } from "../src/state/StagingController";
import { StagingStore } from "../src/state/StagingStore";
import { WriteQueue } from "../src/state/WriteQueue";
import { createFakeGateway } from "./fakes/fakeGateway";
import type { TaskInfo } from "../src/tasknotes/runtime-api.types";
import { makeActiveEntry } from "./fakes/fakeTaskNotes";
import { PauseStore } from "../src/state/PauseStore";
import { StagedOrderStore } from "../src/state/StagedOrderStore";

export function commandFixture() {
	const gateway = createFakeGateway();
	const target = { taskPath: "Task.md", title: "Task" };
	let task: TaskInfo & { staged?: unknown } = { path: target.taskPath, title: target.title, status: "open", archived: false };
	gateway.setUserFields([{ id: "s", key: "staged", displayName: "Staged", type: "date" }]);
	gateway.getTask = () => Promise.resolve(task);
	gateway.listTasks = () => Promise.resolve([task]);
	const update = gateway.updateTask.bind(gateway);
	gateway.updateTask = async (path, patch, context) => { await update(path, patch, context); task = { ...task, ...patch }; };
	const staging = new StagingStore({ gateway, log: vi.fn(), schedule: () => () => undefined, now: () => new Date(2026, 10, 14, 12).getTime() });
	const queue = new WriteQueue(); const refreshNow = vi.fn(() => Promise.resolve());
	const deps = { gateway, staging, store: { refreshNow }, queue, settingsReady: () => Promise.resolve(), getSettings: () => ({ completionStatus: null }), timerBusy: () => false, log: vi.fn(), newCorrelationId: () => "test", now: () => new Date(2026, 10, 14, 12).getTime() };
	const controller = new StagingController(deps);
	return { gateway, staging, queue, controller, deps, target, refreshNow, task: () => task, change: (patch: object) => { task = { ...task, ...patch }; } };
}

test.each(["archived", "completed"] as const)("Stage reports the completed or archived message for an initially %s task", async state => {
	const s = commandFixture();
	if (state === "archived") s.change({ archived: true });
	else { s.change({ status: "closed" }); s.gateway.statuses = () => Promise.resolve([{ value: "closed", isCompleted: true }]); }
	const result = await s.controller.stage(s.target);
	expect(result).toEqual({ kind: "blocked", message: "Completed/archived tasks cannot be staged" });
	expect(s.gateway.updateCalls).toHaveLength(0); s.staging.dispose();
});

test("Stage keeps the missing-task message", async () => {
	const s = commandFixture(); s.gateway.getTask = () => Promise.resolve(null);
	expect(await s.controller.stage(s.target)).toEqual({ kind: "blocked", message: "This task is no longer available to stage." });
	expect(s.gateway.updateCalls).toHaveLength(0); s.staging.dispose();
});

test.each(["archived", "completed"] as const)("Stage reports the completed or archived message when the final task read becomes %s", async state => {
	const s = commandFixture();
	if (state === "completed") s.gateway.statuses = () => Promise.resolve([{ value: "closed", isCompleted: true }]);
	let reads = 0;
	s.gateway.getTask = () => Promise.resolve(++reads === 1
		? { path: s.target.taskPath, title: s.target.title, status: "open", archived: false }
		: state === "archived"
			? { path: s.target.taskPath, title: s.target.title, status: "open", archived: true }
			: { path: s.target.taskPath, title: s.target.title, status: "closed", archived: false });
	const result = await s.controller.stage(s.target);
	expect(result).toEqual({ kind: "blocked", message: "Completed/archived tasks cannot be staged" });
	expect(s.gateway.updateCalls).toHaveLength(0); s.staging.dispose();
});

test("a task staged during the final registration check is not overwritten", async () => {
	const s = commandFixture();
	const original = s.gateway.userFields.bind(s.gateway); let reads = 0;
	s.gateway.userFields = () => { if (++reads === 2) s.change({ staged: "2026-12-31" }); return original(); };
	const outcome = await s.controller.stage(s.target);
	expect(s.gateway.updateCalls.length).toBe(0);
	expect(outcome.kind).toBe("already-staged");
	s.staging.dispose();
});

test.each(["staged", "future", "archived", "completed", "default", "missing", "unavailable"])("queued fresh checks protect %s changes", async change => {
	const s = commandFixture(); let release!: () => void;
	const barrier = s.queue.run(() => new Promise<void>(resolve => { release = resolve; })); await Promise.resolve();
	const pending = s.controller.stage(s.target);
	if (change === "staged" || change === "future") s.change({ staged: change === "future" ? "2026-12-31" : "2026-11-13" });
	if (change === "archived") s.change({ archived: true });
	if (change === "completed") { s.change({ status: "closed" }); s.gateway.statuses = () => Promise.resolve([{ value: "closed", isCompleted: true }]); }
	if (change === "default") s.gateway.setUserFields([{ id: "s", key: "staged", type: "date", displayName: "Staged", defaultValue: "2026-11-14" }]);
	if (change === "missing") s.gateway.setUserFields([]);
	if (change === "unavailable") s.gateway.setStagingAvailable(false);
	release(); await barrier; const result = await pending;
	expect(s.gateway.updateCalls.length).toBe(0); expect(["blocked", "already-staged"]).toContain(result.kind); expect(s.controller.isBusy()).toBe(false); s.staging.dispose();
});
test.each(["getTask", "userFields", "statuses"] as const)("a rejected %s check does not write and can retry", async method => {
	const s = commandFixture(); const read = vi.spyOn(s.gateway, method).mockRejectedValueOnce(new Error("private details"));
	expect((await s.controller.stage(s.target)).kind).toBe("failed"); expect(s.gateway.updateCalls.length).toBe(0); expect(s.controller.isBusy()).toBe(false);
	read.mockRestore(); expect((await s.controller.stage(s.target)).kind).toBe("staged"); expect(s.gateway.updateCalls.length).toBe(1); s.staging.dispose();
});
test("duplicate pending calls make one update and timer work on the shared queue stays serialized", async () => {
	const s = commandFixture(); let release!: () => void; const order: string[] = [];
	const timer = s.queue.run(() => new Promise<void>(resolve => { order.push("timer"); release = resolve; })); await Promise.resolve();
	const original = s.gateway.updateTask.bind(s.gateway); s.gateway.updateTask = async (...args) => { order.push("stage"); await original(...args); };
	const first = s.controller.stage(s.target); expect((await s.controller.stage(s.target)).kind).toBe("busy"); expect(s.gateway.updateCalls.length).toBe(0);
	release(); await timer; expect((await first).kind).toBe("staged"); expect(order).toEqual(["timer", "stage"]); expect(s.gateway.updateCalls).toHaveLength(1); s.staging.dispose();
});
test("field-write success remains successful after refresh or order-save failure", async () => {
	const s = commandFixture(); const controller = new StagingController({ ...s.deps, commitOrder: () => Promise.reject(new Error("save failed")) });
	s.refreshNow.mockRejectedValueOnce(new Error("read failed"));
	const result = await controller.stage(s.target); expect(result.kind).toBe("staged"); expect(result.warning).toContain("staged"); expect(s.gateway.updateCalls).toHaveLength(1); expect(controller.isBusy()).toBe(false); s.staging.dispose();
});
test("a retired read generation blocks a stage before its write", async () => {
	const s = commandFixture(); const read = s.gateway.userFields.bind(s.gateway); let calls = 0;
	s.gateway.userFields = () => { if (++calls === 2) s.gateway.setState({ kind: "missing" }); return read(); };
	expect((await s.controller.stage(s.target)).kind).toBe("blocked"); expect(s.gateway.updateCalls.length).toBe(0); s.staging.dispose();
});

const regular = (startTime = "2026-11-14T10:00:00Z") => makeActiveEntry({ taskPath: "Task.md", title: "Task", startTime });
test.each(["idle", "paused", "running", "owned", "same-path-regular"])("Unstage handles %s with exactly the null patch", async state => {
	const s = commandFixture(); s.change({ staged: "2026-11-13" });
	const pauses = new PauseStore({ log: vi.fn() });
	pauses.load(state === "paused" ? [{ state: "paused", taskPath: "Task.md", title: "Task", sessionStartedAt: "2026-11-14T09:00:00Z", pausedAt: "2026-11-14T09:05:00Z", lastEntryStart: "2026-11-14T09:00:00Z", accumulatedMs: 300000 }] : []);
	if (["running", "owned", "same-path-regular"].includes(state)) s.gateway.setActive([regular()]);
	if (state === "owned" || state === "same-path-regular") s.gateway.setOwnership({ readable: true, owner: { taskPath: "Task.md", startTime: state === "owned" ? regular().entry.startTime : "2026-11-14T11:00:00Z" } });
	const calls: string[] = []; const stop = s.gateway.stop.bind(s.gateway); const update = s.gateway.updateTask.bind(s.gateway);
	s.gateway.stop = async (...args) => { calls.push("stop"); return stop(...args); }; s.gateway.updateTask = async (...args) => { calls.push("null"); await update(...args); };
	const controller = new StagingController({ ...s.deps, pauses });
	expect((await controller.unstage(s.target)).kind).toBe("unstaged");
	expect(s.gateway.updateCalls.map(call => call.patch)).toEqual([{ staged: null }]);
	expect(s.gateway.stopCalls).toHaveLength(state === "running" || state === "same-path-regular" ? 1 : 0);
	expect(calls).toEqual(state === "running" || state === "same-path-regular" ? ["stop", "null"] : ["null"]);
	expect(pauses.records()).toEqual([]); expect(s.task().staged).toBeNull(); expect(controller.isBusy()).toBe(false); s.staging.dispose();
});
test.each([false, true])("unreadable ownership permits Unstage only for a freshly empty active path (open=%s)", async open => {
	const s = commandFixture(); s.change({ staged: "2026-11-13" }); s.gateway.setOwnership({ readable: false }); if (open) s.gateway.setActive([regular()]);
	expect((await s.controller.unstage(s.target)).kind).toBe(open ? "blocked" : "unstaged"); expect(s.gateway.stopCalls.length).toBe(0); expect(s.gateway.updateCalls.length).toBe(open ? 0 : 1); s.staging.dispose();
});
test.each(["replacement", "takeover", "unknown"])("final active/ownership check protects %s", async change => {
	const s = commandFixture(); s.change({ staged: "2026-11-13" }); s.gateway.setActive([regular()]);
	if (change === "replacement") {
		const active = s.gateway.active.bind(s.gateway); let calls = 0;
		s.gateway.active = () => { if (++calls === 2) s.gateway.setActive([regular("2026-11-14T11:00:00Z")]); return active(); };
	} else {
		let calls = 0; s.gateway.pomodoroOwnership = () => Promise.resolve(++calls === 1 ? { readable: true, owner: null } : change === "unknown" ? { readable: false } : { readable: true, owner: { taskPath: "Task.md", startTime: regular().entry.startTime } });
	}
	const result = await s.controller.unstage(s.target); expect(s.gateway.stopCalls.length).toBe(0);
	expect(result.kind).toBe(change === "takeover" ? "unstaged" : "blocked"); expect(s.gateway.updateCalls.length).toBe(change === "takeover" ? 1 : 0); s.staging.dispose();
});
test("stop failure keeps staging; null failure after stop reports partial success without restart", async () => {
	const s = commandFixture(); s.change({ staged: "2026-11-13" }); s.gateway.setActive([regular()]); s.gateway.failStopWith(new Error("failed"));
	expect((await s.controller.unstage(s.target)).kind).toBe("failed"); expect(s.gateway.updateCalls.length).toBe(0);
	s.gateway.failStopWith(null); s.gateway.updateTask = vi.fn(() => Promise.reject(new Error("failed null")));
	expect((await s.controller.unstage(s.target)).kind).toBe("partial"); expect(s.task().staged).toBe("2026-11-13"); expect(s.gateway.startCalls.length).toBe(0); expect(s.controller.isBusy()).toBe(false); s.staging.dispose();
});
test("nonempty default permits Unstage but missing or failing registration blocks before stopping", async () => {
	for (const field of ["default", "missing", "failure"]) {
		const s = commandFixture(); s.change({ staged: "2026-11-13" }); s.gateway.setActive([regular()]);
		if (field === "default") s.gateway.setUserFields([{ id: "s", key: "staged", displayName: "Staged", type: "date", defaultValue: "today" }]);
		if (field === "missing") s.gateway.setUserFields([]);
		if (field === "failure") s.gateway.failUserFieldsWith(new Error("offline"));
		expect((await s.controller.unstage(s.target)).kind).toBe(field === "default" ? "unstaged" : field === "missing" ? "blocked" : "failed");
		expect(s.gateway.stopCalls.length).toBe(field === "default" ? 1 : 0); s.staging.dispose();
	}
});
test("a committed null stays successful after refresh/save failure and pending Unstage rejects duplicates", async () => {
	const s = commandFixture(); s.change({ staged: "2026-11-13" }); let release!: () => void;
	const hold = s.queue.run(() => new Promise<void>(resolve => { release = resolve; })); await Promise.resolve();
	const controller = new StagingController({ ...s.deps, commitOrder: () => Promise.reject(new Error("save")) });
	const first = controller.unstage(s.target); expect((await controller.unstage(s.target)).kind).toBe("busy");
	release(); await hold; s.refreshNow.mockRejectedValueOnce(new Error("refresh"));
	const result = await first; expect(result.kind).toBe("unstaged"); expect(result.warning).toBeDefined(); expect(s.gateway.updateCalls).toHaveLength(1); expect(controller.isBusy()).toBe(false); s.staging.dispose();
});

test("successful explicit Stage and Unstage commit independent order only after the field write", async () => {
	const s = commandFixture(); const persist = vi.fn(() => Promise.resolve()); const order = new StagedOrderStore({ persist, log: vi.fn() }); order.load(["Older.md"]);
	const controller = new StagingController({ ...s.deps, commitOrder: async (path, action) => {
		expect(s.gateway.updateCalls).toHaveLength(action === "stage" ? 1 : 2);
		if (action === "stage") order.append(path); else order.removePath(path, false); await order.commit();
	} });
	expect((await controller.stage(s.target)).kind).toBe("staged"); expect(order.get()).toEqual(["Older.md", "Task.md"]);
	expect((await controller.unstage(s.target)).kind).toBe("unstaged"); expect(order.get()).toEqual(["Older.md"]); expect(persist).toHaveBeenCalledTimes(2); s.staging.dispose();
});

test("focus is explicit, preserves a future staged date, and clears on unstage/restage", async () => {
 const s = commandFixture();
 s.gateway.setUserFields([{ id: "s", key: "staged", displayName: "Staged", type: "date" }, { id: "f", key: "focused", displayName: "Focused", type: "boolean" }]);
 s.change({ staged: "2027-01-01" });
 expect((await s.controller.setFocused(s.target, true)).kind).toBe("updated");
 expect(s.task()).toMatchObject({ staged: "2027-01-01", focused: true });
 expect(s.gateway.startCalls).toHaveLength(0);
 expect(s.staging.getSnapshot().items).toHaveLength(0);
 expect((await s.controller.setFocused(s.target, false)).kind).toBe("updated");
 expect(s.task()).toMatchObject({ staged: "2027-01-01", focused: false });
 await s.controller.setFocused(s.target, true);
 expect((await s.controller.unstage(s.target)).kind).toBe("unstaged");
 expect(s.task()).toMatchObject({ staged: null, focused: null });
 s.change({ focused: true });
 expect((await s.controller.stage(s.target)).kind).toBe("staged");
 expect(s.task()).toMatchObject({ focused: null });
 s.staging.dispose();
});

test.each(["missing-field", "wrong-type", "default", "unstaged", "archived", "complete", "stale"])("focus rejects %s without writing", async problem => {
 const s = commandFixture(); s.change({ staged: "2026-11-13" });
 s.gateway.setUserFields(problem === "missing-field" ? [] : [{ id: "f", key: "focused", displayName: "Focused", type: problem === "wrong-type" ? "text" : "boolean", ...(problem === "default" ? { defaultValue: "true" } : {}) }]);
 if (problem === "unstaged") s.change({ staged: null });
 if (problem === "archived") s.change({ archived: true });
 if (problem === "complete") { s.change({ status: "done" }); s.gateway.statuses = async () => [{ value: "done", isCompleted: true }]; }
 if (problem === "stale") { const read = s.gateway.getTask.bind(s.gateway); s.gateway.getTask = path => { s.staging.invalidate(); return read(path); }; }
 expect((await s.controller.setFocused(s.target, true)).kind).toBe("blocked");
 expect(s.gateway.updateCalls).toHaveLength(0); s.staging.dispose();
});

test("focus shares the write queue and requires a confirmed saved value", async () => {
 const s = commandFixture(); s.change({ staged: "2026-11-13" });
 s.gateway.setUserFields([{ id: "f", key: "focused", displayName: "Focused", type: "boolean" }]);
 let release!: () => void;
 const blocking = s.queue.run(() => new Promise<void>(resolve => { release = resolve; }));
 await Promise.resolve();
 const pending = s.controller.setFocused(s.target, true);
 expect((await s.controller.setFocused(s.target, false)).kind).toBe("busy");
 expect(s.gateway.updateCalls).toHaveLength(0);
 release(); await blocking; expect((await pending).kind).toBe("updated");
 s.gateway.updateTask = async () => {}; // Acknowledged but not persisted upstream.
 expect((await s.controller.setFocused(s.target, false)).kind).toBe("failed");
 expect(s.controller.isBusy()).toBe(false); s.staging.dispose();
});


test("stage and focus saves both fields together, and unstage clears both", async () => {
 const s = commandFixture();
 s.gateway.setUserFields([{ id: "s", key: "staged", displayName: "Staged", type: "date" }, { id: "f", key: "focused", displayName: "Focused", type: "boolean" }]);
 expect((await s.controller.stage({ ...s.target, focused: true })).kind).toBe("staged");
 expect(s.gateway.updateCalls).toHaveLength(1);
 expect(s.gateway.updateCalls[0]!.patch).toEqual({ staged: "2026-11-14", focused: true });
 expect((await s.controller.unstage(s.target)).kind).toBe("unstaged");
 expect(s.task()).toMatchObject({ staged: null, focused: null });
 s.staging.dispose();
});

test("stage and focus does not stage when the focused field is missing", async () => {
 const s = commandFixture();
 expect((await s.controller.stage({ ...s.target, focused: true })).kind).toBe("blocked");
 expect(s.gateway.updateCalls).toHaveLength(0);
 s.staging.dispose();
});
