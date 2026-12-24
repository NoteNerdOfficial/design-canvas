/**
 * The skills the user's agents can use, read from disk (desktop only):
 * their own (~/.claude/skills), a project's (.claude/skills in the vault and
 * in the codebase folder), and those of the Claude Code plugins they have
 * turned on. A skill is a folder with a SKILL.md whose front matter names
 * and describes it.
 */

export interface SkillInfo {
	name: string;
	description: string;
}

type Fs = typeof import("fs");
type PathMod = typeof import("path");

function frontmatter(text: string): Record<string, string> {
	const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
	const out: Record<string, string> = {};
	if (!m) return out;
	for (const line of m[1].split(/\r?\n/)) {
		const kv = /^(\w[\w-]*):\s*(.*)$/.exec(line);
		if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, "").trim();
	}
	return out;
}

/** SKILL.md files under a folder, a few levels down (plugins group skills in subfolders). */
function findSkills(fs: Fs, path: PathMod, dir: string, depth = 3): string[] {
	const out: string[] = [];
	let entries: import("fs").Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const e of entries) {
		if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules") continue;
		const sub = path.join(dir, e.name);
		const file = path.join(sub, "SKILL.md");
		if (fs.existsSync(file)) out.push(file);
		else if (depth > 1) out.push(...findSkills(fs, path, sub, depth - 1));
	}
	return out;
}

function readSkill(fs: Fs, path: PathMod, file: string, prefix = ""): SkillInfo | null {
	try {
		const fm = frontmatter(fs.readFileSync(file, "utf8"));
		const name = fm.name || path.basename(path.dirname(file));
		return { name: prefix ? `${prefix}:${name}` : name, description: fm.description ?? "" };
	} catch {
		return null;
	}
}

/** Every skill found, each name once, sorted. Empty where Node isn't available. */
export function listSkills(folders: string[]): SkillInfo[] {
	let fs: Fs, path: PathMod, os: typeof import("os");
	try {
		// Node modules come from Electron at run time and are loaded with its require() in Obsidian; desktop only.
		const nodeRequire = (window as unknown as { require?: (id: string) => unknown }).require;
		if (!nodeRequire) return [];
		const load = (id: string): unknown => nodeRequire(id);
		fs = load("fs") as Fs;
		path = load("path") as PathMod;
		os = load("os") as typeof import("os");
	} catch {
		return [];
	}
	const home = path.join(os.homedir(), ".claude");
	const found = new Map<string, SkillInfo>();
	const add = (s: SkillInfo | null) => s && !found.has(s.name) && found.set(s.name, s);
	for (const dir of [path.join(home, "skills"), ...folders.filter(Boolean).map((f) => path.join(f, ".claude", "skills"))]) {
		for (const file of findSkills(fs, path, dir, 1)) add(readSkill(fs, path, file));
	}
	// Plugins the user turned on in Claude Code, from where they're installed.
	try {
		const settings = JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf8")) as { enabledPlugins?: Record<string, boolean> };
		const installed = JSON.parse(fs.readFileSync(path.join(home, "plugins", "installed_plugins.json"), "utf8")) as { plugins?: Record<string, { installPath?: string }[]> };
		for (const [id, on] of Object.entries(settings.enabledPlugins ?? {})) {
			if (!on) continue;
			const install = installed.plugins?.[id]?.[0]?.installPath;
			if (!install) continue;
			const plugin = id.split("@")[0];
			for (const file of findSkills(fs, path, path.join(install, "skills"))) add(readSkill(fs, path, file, plugin));
		}
	} catch {
		// No Claude Code settings or plugins: just the user's and project skills.
	}
	return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
