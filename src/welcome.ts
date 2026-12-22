import { Notice, TFile, normalizePath } from "obsidian";
import type DesignCanvasPlugin from "./main";
import { DESIGN_EXTENSION } from "./view/DesignView";
import { DesignFile } from "./engine/types";
import welcome from "./welcome.json";

/** Where the welcome design is made, at the top of the vault. */
export const WELCOME_PATH = normalizePath(`Welcome to Design Canvas.${DESIGN_EXTENSION}`);

/** Opens the welcome design, making it from the copy in the plugin first if the vault has none. */
export async function openWelcome(plugin: DesignCanvasPlugin): Promise<void> {
	const existing = plugin.app.vault.getAbstractFileByPath(WELCOME_PATH);
	if (existing instanceof TFile) {
		await plugin.app.workspace.getLeaf(true).openFile(existing, { active: true });
		return;
	}
	try {
		await plugin.createDesign(undefined, WELCOME_PATH, true, welcome as unknown as DesignFile);
	} catch (err) {
		new Notice(`Could not make the welcome design: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/**
 * The first time the plugin runs, offers the welcome design in a notice.
 * Nothing is written to the vault unless the button is clicked.
 */
export async function offerWelcome(plugin: DesignCanvasPlugin): Promise<void> {
	if (plugin.settings.welcomeOffered) return;
	plugin.settings.welcomeOffered = true;
	await plugin.saveSettings();
	const body = createFragment((f) => {
		f.createEl("strong", { text: "Design Canvas is ready." });
		f.createDiv({ text: "A welcome design shows the effects, shader fills, layout, components and agents, with things to try. Open it any time with the command Open welcome design." });
		const row = f.createDiv({ cls: "dc-welcome-actions" });
		const open = row.createEl("button", { text: "Open the welcome design", cls: "mod-cta" });
		open.addEventListener("click", () => {
			notice.hide();
			void openWelcome(plugin);
		});
		const later = row.createEl("button", { text: "Not now" });
		later.addEventListener("click", () => notice.hide());
	});
	const notice = new Notice(body, 0);
}
