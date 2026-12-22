import { App, TFile } from "obsidian";
import { ShaderSource } from "../engine/shader";

/** Reads shader programs from .glsl files in the vault, keeping each until the file changes. */
export class VaultShaders implements ShaderSource {
	private texts = new Map<string, string | null>();
	private pending = new Map<string, Promise<string | null>>();

	constructor(private readonly app: App, private readonly onLoad: () => void) {}

	get(path: string): string | null {
		return this.texts.get(path) ?? null;
	}

	load(path: string): Promise<string | null> {
		if (this.texts.has(path)) return Promise.resolve(this.texts.get(path) ?? null);
		const existing = this.pending.get(path);
		if (existing) return existing;
		const p = (async () => {
			const file = this.app.vault.getAbstractFileByPath(path);
			const text = file instanceof TFile ? await this.app.vault.cachedRead(file).catch(() => null) : null;
			this.texts.set(path, text);
			this.pending.delete(path);
			if (text !== null) this.onLoad();
			return text;
		})();
		this.pending.set(path, p);
		return p;
	}

	/** True when this path has been read, so a change to it should redraw. */
	uses(path: string): boolean {
		return this.texts.has(path);
	}

	/** Reads the file again next time, such as after it changed. */
	forget(path: string): void {
		this.texts.delete(path);
	}
}
