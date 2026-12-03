import { fieldStatus, STAGED_FIELD_KEY } from "../model/stagedField";

interface TaskNotesSettingsHost {
	settings?: { userFields?: unknown; fieldMapping?: Record<string, unknown> };
	saveSettings?: () => Promise<void>;
}

/** TaskNotes has no public field registration API. Keep the internal write isolated here. */
export async function configureStagedField(plugin: unknown): Promise<string> {
 return configureField(plugin, STAGED_FIELD_KEY, "date", "Staged");
}

export async function configureFocusedField(plugin: unknown): Promise<string> {
 return configureField(plugin, "focused", "boolean", "Focused");
}

async function configureField(plugin: unknown, key: string, type: string, displayName: string): Promise<string> {
	const typeLabel = type === "date" ? "Date" : "Boolean";
	const host = plugin as TaskNotesSettingsHost | null;
	const fields = host?.settings?.userFields;
	if (!Array.isArray(fields) || typeof host?.saveSettings !== "function") {
		return "TaskNotes field setup is unavailable. Enable TaskNotes or use its Custom User Fields settings.";
	}
	const status = fieldStatus(fields, key, type);
	if (status.kind === "ok" && !status.hasDefault) return `The ${key} ${typeLabel} field is already configured.`;
	if (status.kind !== "missing" || fields.some((field: unknown) => typeof field === "object" && field !== null && "key" in field && typeof field.key === "string" && field.key.trim() === key)
		|| Object.values(host.settings?.fieldMapping ?? {}).includes(key)) {
		return `TaskNotes already uses the ${key} key. Review its field settings and use type ${typeLabel} with no default.`;
	}

	const field = { id: "field_" + crypto.randomUUID(), key, displayName, type };
	fields.push(field);
	try {
		await host.saveSettings();
	} catch {
		const index = fields.indexOf(field);
		if (index >= 0) fields.splice(index, 1);
		throw new Error(`TaskNotes could not save the ${key} field.`);
	}
	return `Registered the ${key} ${typeLabel} field in TaskNotes.`;
}
