import { App, FileSystemAdapter, Platform } from "obsidian";

/**
 * Read-only views of a design's Git history, run with the git command in the
 * vault folder (desktop only), plus committing one design when asked. Nothing
 * here fetches or pushes.
 */

export interface Commit {
	sha: string;
	time: number;
	author: string;
	subject: string;
	/** The design's path in that commit, from the repository root: it may have been renamed since. */
	path: string;
}

function run(cwd: string, args: string[]): Promise<string> {
	if (!Platform.isDesktop) return Promise.reject(new Error("Version history needs the desktop app."));
	// eslint-disable-next-line @typescript-eslint/no-require-imports -- Node modules come from Electron at run time and must be loaded with require() in Obsidian.
	const { execFile } = require("child_process") as typeof import("child_process");
	return new Promise((resolve, reject) => {
		execFile("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (err: Error | null, stdout: string, stderr: string) => (err ? reject(new Error(stderr.trim() || err.message)) : resolve(stdout)));
	});
}

export class DesignGit {
	private constructor(
		private readonly cwd: string,
		/** The vault's folder inside the repository, "" when the vault is its root. */
		private readonly prefix: string,
	) {}

	/** Why Git can't be used here, or null when it can. */
	static unavailable(app: App): string | null {
		if (!Platform.isDesktopApp || !(app.vault.adapter instanceof FileSystemAdapter)) return "Version history comes from Git, which needs the desktop app.";
		return null;
	}

	/** The repository the vault is in, or null when it isn't in one (or git isn't installed). */
	static async open(app: App): Promise<DesignGit | null> {
		if (DesignGit.unavailable(app)) return null;
		const cwd = (app.vault.adapter as FileSystemAdapter).getBasePath();
		try {
			const prefix = (await run(cwd, ["rev-parse", "--show-prefix"])).trim();
			return new DesignGit(cwd, prefix);
		} catch {
			return null;
		}
	}

	/** The name in the user's Git settings for the vault, or "" when there is none or Git can't be used. */
	static async userName(app: App): Promise<string> {
		if (DesignGit.unavailable(app)) return "";
		try {
			return (await run((app.vault.adapter as FileSystemAdapter).getBasePath(), ["config", "user.name"])).trim();
		} catch {
			return "";
		}
	}

	/** Whether git itself is installed. */
	static async installed(app: App): Promise<boolean> {
		if (DesignGit.unavailable(app)) return false;
		try {
			await run((app.vault.adapter as FileSystemAdapter).getBasePath(), ["--version"]);
			return true;
		} catch {
			return false;
		}
	}

	/** Makes the vault a Git repository. */
	static async init(app: App): Promise<DesignGit | null> {
		if (DesignGit.unavailable(app)) return null;
		await run((app.vault.adapter as FileSystemAdapter).getBasePath(), ["init"]);
		return DesignGit.open(app);
	}

	/** Commits that changed a design, newest first, following it through renames. */
	async log(path: string, limit = 200): Promise<Commit[]> {
		const out = await run(this.cwd, ["log", "--follow", `-${limit}`, "--format=%x1e%H%x09%at%x09%an%x09%s", "--name-only", "--", path]);
		const commits: Commit[] = [];
		for (const block of out.split("\x1e")) {
			const lines = block.split("\n").filter((l) => l.trim());
			if (!lines.length) continue;
			const [sha, at, author, ...subject] = lines[0].split("\t");
			commits.push({ sha, time: Number(at) * 1000, author, subject: subject.join("\t"), path: lines[1] ?? this.prefix + path });
		}
		return commits;
	}

	/** The design as it was in a commit. */
	show(commit: Commit): Promise<string> {
		return run(this.cwd, ["show", `${commit.sha}:${commit.path}`]);
	}

	/** The commit before this one that changed the design, if any. */
	parentOf(commits: Commit[], commit: Commit): Commit | null {
		const i = commits.indexOf(commit);
		return i >= 0 ? (commits[i + 1] ?? null) : null;
	}

	/** Whether the design on disk differs from its last commit, or was never committed. */
	async changed(path: string): Promise<boolean> {
		const out = await run(this.cwd, ["status", "--porcelain", "--", path]);
		return out.trim().length > 0;
	}

	/** Commits this design alone, leaving anything else staged or changed as it was. */
	async commit(path: string, message: string): Promise<void> {
		await run(this.cwd, ["add", "--", path]);
		await run(this.cwd, ["commit", "-m", message, "--only", "--", path]);
	}
}
