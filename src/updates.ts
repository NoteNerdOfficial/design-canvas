import { requestUrl } from "obsidian";
import { isNewer } from "./engine/version";
import type DesignCanvasPlugin from "./main";

const LATEST = "https://api.github.com/repos/NoteNerdOfficial/design-canvas/releases/latest";
const RELEASES = "https://github.com/NoteNerdOfficial/design-canvas/releases/tag/";
const HOUR = 3_600_000;

/** Knows whether a later version is out. Asks GitHub at most once a day, and only says so: Obsidian installs it. */
export class Updates {
	private asking = false;

	constructor(private readonly plugin: DesignCanvasPlugin, private readonly changed: () => void) {}

	start(): void {
		void this.check();
		// For an app left open for days.
		this.plugin.registerInterval(window.setInterval(() => void this.check(), HOUR));
	}

	/** The later version that is out, or null. */
	get available(): string | null {
		const { checkUpdates, latestRelease } = this.plugin.settings;
		return checkUpdates && latestRelease && isNewer(latestRelease.version, this.plugin.manifest.version) ? latestRelease.version : null;
	}

	/** Shows what is new in a version. */
	openNotes(version: string): void {
		window.open(RELEASES + version);
	}

	async check(): Promise<void> {
		const s = this.plugin.settings;
		if (this.asking || !s.checkUpdates || Date.now() - (s.latestRelease?.checked ?? 0) < 24 * HOUR) return;
		this.asking = true;
		try {
			const res = await requestUrl({ url: LATEST, throw: false });
			const version: unknown = res.status === 200 ? (res.json as { tag_name?: unknown }).tag_name : null;
			if (typeof version !== "string") return;
			s.latestRelease = { version, checked: Date.now() };
			await this.plugin.saveSettings();
			this.changed();
		} catch {
			// Offline: asked again in an hour.
		} finally {
			this.asking = false;
		}
	}
}
