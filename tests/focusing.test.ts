import { expect, test, vi } from "vitest";
import { isFocused } from "../src/model/focusing";
import { configureFocusedField } from "../src/tasknotes/configureStagedField";
import type { TaskInfo } from "../src/tasknotes/runtime-api.types";

const task = { path: "Task.md", title: "Task", status: "open", archived: false };
test("only Boolean true means focused; explicit false/null overrides nested data", () => {
 for (const value of [undefined, null, false, "true", 1]) {
  expect(isFocused({ ...task, focused: value, customProperties: { focused: true } } as TaskInfo)).toBe(false);
 }
 expect(isFocused({ ...task, customProperties: { focused: true } } as TaskInfo)).toBe(true);
 expect(isFocused({ ...task, focused: true } as TaskInfo)).toBe(true);
});

test("explicit focus setup registers once without defaults or changing existing settings", async () => {
 const fields = [{ key: "staged", type: "date" }];
 const settings = { userFields: fields, other: { untouched: true } };
 const plugin = { settings, saveSettings: vi.fn(async () => {}) };
 expect(await configureFocusedField(plugin)).toContain("Registered");
 await configureFocusedField(plugin);
 expect(plugin.saveSettings).toHaveBeenCalledOnce();
 expect(fields).toHaveLength(2);
 expect(fields).toMatchObject([{ key: "staged", type: "date" }, { key: "focused", displayName: "Focused", type: "boolean" }]);
 expect(fields[1]).not.toHaveProperty("defaultValue");
 expect(settings.other).toEqual({ untouched: true });
});

test("focus setup preserves conflicting definitions and rolls back failed saves", async () => {
 for (const fields of [[{ key: "focused", type: "text" }], [{ key: "focused", type: "boolean", defaultValue: "true" }]]) {
  const plugin = { settings: { userFields: fields }, saveSettings: vi.fn(async () => {}) };
  expect(await configureFocusedField(plugin)).toContain("already uses");
  expect(plugin.saveSettings).not.toHaveBeenCalled();
 }
 const plugin = { settings: { userFields: [] }, saveSettings: vi.fn(async () => { throw new Error("disk"); }) };
 await expect(configureFocusedField(plugin)).rejects.toThrow("could not save");
 expect(plugin.settings.userFields).toEqual([]);
});
