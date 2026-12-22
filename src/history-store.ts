import { App, FileSystemAdapter, Platform, normalizePath } from "obsidian";
import { autoToPrune, historyKey, parseSnapshotFileName, snapshotFileName } from "./engine/history";

/** One past version of a design: kept by the plugin, or a Git commit. */
export interface Version {
	id: string;
	time: number;
	/** A saved version's name, or a commit's subject. */
	name: string | null;
	source: "auto" | "saved" | "git";
	read(): Promise<string>;
}

const AUTO_EVERY = 10 * 60 * 1000;
const AUTO_KEEP = 50;
const GIT_LIMIT = 50;

/**
 * Past versions of designs, kept in the plugin's own folder on this device:
 * one when a design opens, one at most every ten minutes while it is edited,
 * and the ones you save by name. Commits are listed too when the vault is a
 * Git repository.
 */
export class VersionStore {
	private readonly lastAuto = new Map<string, number>();

	constructor(private readonly app: App, private readonly dir: string) {}

	private folder(path: string): string {
		return normalizePath(`${this.dir}/history/${historyKey(path)}`);
	}

	private async ensure(folder: string): Promise<void> {
		const adapter = this.app.vault.adapter;
		const parent = normalizePath(`${this.dir}/history`);
		if (!(await adapter.exists(parent))) await adapter.mkdir(parent);
		if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
	}

	private async files(path: string): Promise<{ file: string; time: number; name: string | null }[]> {
		const folder = this.folder(path);
		if (!(await this.app.vault.adapter.exists(folder))) return [];
		const listed = await this.app.vault.adapter.list(folder);
		const out: { file: string; time: number; name: string | null }[] = [];
		for (const f of listed.files) {
			const parsed = parseSnapshotFileName(f.split("/").pop() ?? "");
			if (parsed) out.push({ file: f, ...parsed });
		}
		return out.sort((a, b) => b.time - a.time);
	}

	/** Whether an automatic version is due for a design: none kept in the last ten minutes. */
	due(path: string): boolean {
		return Date.now() - (this.lastAuto.get(path) ?? 0) >= AUTO_EVERY;
	}

	/** Saves a version. Automatic ones are skipped when the last was recent or the design hasn't changed. */
	async save(path: string, content: string, name: string | null = null): Promise<boolean> {
		const now = Date.now();
		if (!name && now - (this.lastAuto.get(path) ?? 0) < AUTO_EVERY) return false;
		const existing = await this.files(path);
		const latest = existing[0];
		if (!name && latest && (await this.app.vault.adapter.read(latest.file)) === content) {
			this.lastAuto.set(path, now);
			return false;
		}
		const folder = this.folder(path);
		await this.ensure(folder);
		await this.app.vault.adapter.write(normalizePath(`${folder}/${snapshotFileName(now, name)}`), content);
		if (!name) {
			this.lastAuto.set(path, now);
			for (const old of autoToPrune(existing, AUTO_KEEP - 1)) {
				const f = existing.find((e) => e.time === old.time && !e.name);
				if (f) await this.app.vault.adapter.remove(f.file);
			}
		}
		return true;
	}

	/** Writes a version at a given time: renaming one keeps its place in the list. */
	async saveAt(path: string, content: string, name: string, time: number): Promise<void> {
		const folder = this.folder(path);
		await this.ensure(folder);
		await this.app.vault.adapter.write(normalizePath(`${folder}/${snapshotFileName(time, name)}`), content);
	}

	async list(path: string): Promise<Version[]> {
		const own: Version[] = (await this.files(path)).map((f) => ({
			id: f.file,
			time: f.time,
			name: f.name,
			source: f.name ? "saved" : "auto",
			read: () => this.app.vault.adapter.read(f.file),
		}));
		const git = await this.gitVersions(path).catch(() => []);
		return [...own, ...git].sort((a, b) => b.time - a.time);
	}

	async remove(version: Version): Promise<void> {
		if (version.source !== "git") await this.app.vault.adapter.remove(version.id);
	}

	/** Keeps a design's history with it when it is renamed or moved. */
	async rename(oldPath: string, newPath: string): Promise<void> {
		const from = this.folder(oldPath);
		const to = this.folder(newPath);
		const adapter = this.app.vault.adapter;
		if (from === to || !(await adapter.exists(from)) || (await adapter.exists(to))) return;
		await adapter.rename(from, to);
	}

	private async gitVersions(path: string): Promise<Version[]> {
		const adapter = this.app.vault.adapter;
		if (!Platform.isDesktopApp || !(adapter instanceof FileSystemAdapter) || !(await adapter.exists(".git"))) return [];
		const cwd = adapter.getBasePath();
		const out = await git(cwd, ["log", `-${GIT_LIMIT}`, "--format=%H%x09%at%x09%s", "--", path]);
		return out
			.split("\n")
			.filter(Boolean)
			.map((line) => {
				const [sha, at, ...subject] = line.split("\t");
				return { id: sha, time: Number(at) * 1000, name: subject.join("\t") || sha.slice(0, 7), source: "git" as const, read: () => git(cwd, ["show", `${sha}:${path}`]) };
			});
	}
}

/** Runs git in the vault folder (desktop only) and returns what it printed. */
function git(cwd: string, args: string[]): Promise<string> {
	// eslint-disable-next-line @typescript-eslint/no-require-imports -- Node modules come from Electron at run time and must be loaded with require() in Obsidian.
	const { execFile } = require("child_process") as typeof import("child_process");
	return new Promise((resolve, reject) => {
		execFile("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (err: Error | null, stdout: string) => (err ? reject(err) : resolve(stdout)));
	});
}
