import { App, Modal, Notice, Setting, TAbstractFile, TFile, TFolder, getIcon, getIconIds, normalizePath, requestUrl, setIcon } from "obsidian";
import { iconDrawing } from "../engine/icons";
import { DOWNLOADABLE_SETS, type DownloadedSet, downloadedSvg, packSet } from "./icon-sets";

/**
 * The icons icon layers can use: the app's built-in Lucide set, and sets
 * the user imports, kept as SVG files in a vault folder (one subfolder per
 * set) so they travel with the vault.
 */

export interface IconSet {
	id: string;
	label: string;
}

const LUCIDE = "lucide-";
/** Imported sets are named "vault:" and the folder's name. */
const VAULT = "vault:";
/** SVG files straight in the icon folder form this set. */
export const DEFAULT_IMPORT_SET = "My icons";

let lucide: string[] | null = null;
/** Sets downloaded into the icon folder, by id. */
const downloaded = new Map<string, DownloadedSet>();
/** Imported icons: set id to icon name to SVG markup. */
const imported = new Map<string, Map<string, string>>();
let app: App | null = null;
let folder = "Design icons";
let onChange: (() => void) | null = null;

function lucideNames(): string[] {
	if (!lucide) lucide = getIconIds().filter((id) => id.startsWith(LUCIDE)).map((id) => id.slice(LUCIDE.length)).sort();
	return lucide;
}

/** The icon folder's sets, read from the vault; called on load and whenever the folder changes. */
export async function loadImportedIcons(a: App, iconFolder: string, changed: () => void): Promise<void> {
	app = a;
	folder = normalizePath(iconFolder.trim() || "Design icons");
	onChange = changed;
	imported.clear();
	downloaded.clear();
	const root = a.vault.getAbstractFileByPath(folder);
	if (root instanceof TFolder) {
		const read = async (f: TFile, set: string) => {
			const svg = await a.vault.cachedRead(f);
			if (!imported.has(set)) imported.set(set, new Map());
			imported.get(set)?.set(f.basename, svg);
		};
		const jobs: Promise<void>[] = [];
		for (const child of root.children) {
			if (child instanceof TFile && child.extension === "svg") jobs.push(read(child, VAULT + DEFAULT_IMPORT_SET));
			if (child instanceof TFile && child.name.endsWith(".icons.json"))
				jobs.push(
					a.vault.cachedRead(child).then((text) => {
						try {
							const set = JSON.parse(text) as DownloadedSet;
							if (set && typeof set.id === "string" && set.icons && typeof set.icons === "object") downloaded.set(set.id, set);
						} catch {
							// A damaged file just leaves its set out.
						}
					}),
				);
			if (child instanceof TFolder) for (const f of child.children) if (f instanceof TFile && f.extension === "svg") jobs.push(read(f, VAULT + child.name));
		}
		await Promise.all(jobs);
	}
	changed();
}

/** Whether a vault file belongs to the icon folder, so a change to it reloads the sets. */
export function inIconFolder(file: TAbstractFile, oldPath?: string): boolean {
	const p = (path: string) => path === folder || path.startsWith(folder + "/");
	return p(file.path) || (!!oldPath && p(oldPath));
}

export function iconFolder(): string {
	return folder;
}

export function iconSets(): IconSet[] {
	const sets: IconSet[] = [{ id: "lucide", label: "Lucide" }];
	for (const d of [...downloaded.values()].sort((a, b) => a.name.localeCompare(b.name))) sets.push({ id: d.id, label: d.name });
	const names = [...imported.keys()].sort((a, b) => a.localeCompare(b));
	for (const id of names) sets.push({ id, label: id.slice(VAULT.length) });
	return sets;
}

export function iconNames(set: string): string[] {
	if (set === "lucide") return lucideNames();
	const d = downloaded.get(set);
	if (d) return Object.keys(d.icons).sort();
	return [...(imported.get(set)?.keys() ?? [])].sort();
}

/** SVG markup of an icon, for the canvas to draw. */
export function iconSvg(set: string, name: string): string | null {
	if (set.startsWith(VAULT)) return imported.get(set)?.get(name) ?? null;
	const d = downloaded.get(set);
	if (d) return downloadedSvg(d, name);
	if (set !== "lucide") return null;
	const el = getIcon(LUCIDE + name) ?? getIcon(name);
	return el ? el.outerHTML : null;
}

/** Finds icons by name: names starting with the query first, then names containing it. */
export function searchIcons(set: string, query: string, limit = 240): string[] {
	const all = iconNames(set);
	const q = query.trim().toLowerCase().replace(/\s+/g, "-");
	if (!q) return all.slice(0, limit);
	const starts: string[] = [];
	const contains: string[] = [];
	for (const n of all) {
		const k = n.toLowerCase();
		if (k.startsWith(q)) starts.push(n);
		else if (k.includes(q)) contains.push(n);
		if (starts.length >= limit) break;
	}
	return [...starts, ...contains].slice(0, limit);
}

/**
 * Shows an icon in the interface. Imported icons are rebuilt from their
 * shapes rather than inserted as markup, so nothing in a file can run.
 */
export function renderIcon(el: HTMLElement, set: string, name: string): void {
	el.empty();
	if (set === "lucide") {
		setIcon(el, name);
		return;
	}
	const d = iconDrawing(set, name);
	if (!d) return;
	const svg = el.createSvg("svg", { cls: "svg-icon", attr: { viewBox: d.box.join(" "), "aria-hidden": "true" } });
	for (const s of d.shapes) {
		svg.createSvg("path", {
			attr: {
				d: s.d,
				fill: s.filled ? "currentColor" : "none",
				stroke: s.stroked ? "currentColor" : "none",
				"stroke-width": String(s.width),
				"stroke-linecap": d.linecap,
				"stroke-linejoin": d.linejoin,
			},
		});
	}
}

/** An icon name from a file name: lower case, words joined by hyphens. */
export function iconNameFrom(fileName: string): string {
	return (
		fileName
			.replace(/\.svg$/i, "")
			.trim()
			.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "") || "icon"
	);
}

/** Asks for SVG files, then which set they go in, and copies them into the icon folder. Resolves to the set's id. */
export function importIcons(a: App, into?: string): Promise<string | null> {
	return new Promise((resolve) => {
		const input = activeDocument.body.createEl("input", { type: "file", attr: { accept: ".svg,image/svg+xml", multiple: "" } });
		input.hide();
		input.addEventListener("change", () => {
			const files = [...(input.files ?? [])];
			input.remove();
			if (!files.length) return resolve(null);
			new ImportIconsModal(a, files, into?.startsWith(VAULT) ? into.slice(VAULT.length) : DEFAULT_IMPORT_SET, resolve).open();
		});
		input.click();
	});
}

class ImportIconsModal extends Modal {
	private done = false;

	constructor(
		app: App,
		private readonly files: File[],
		private set: string,
		private readonly resolve: (set: string | null) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		this.setTitle(`Import ${this.files.length} icon${this.files.length === 1 ? "" : "s"}`);
		contentEl.createEl("p", { cls: "setting-item-description", text: `They're saved as SVG files in ${folder}, one folder per set. Icons draw in one colour: the icon layer's fill.` });
		const existing = iconSets().filter((s) => s.id.startsWith(VAULT)).map((s) => s.label);
		new Setting(contentEl)
			.setName("Set")
			.setDesc(existing.length ? `A new name makes a new set. Existing: ${existing.join(", ")}.` : "A name for this group of icons.")
			.addText((t) => {
				t.setValue(this.set).onChange((v) => (this.set = v));
				t.inputEl.addEventListener("keydown", (e) => {
					if (e.key === "Enter") void this.save();
				});
				window.setTimeout(() => t.inputEl.select(), 0);
			});
		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) => b.setButtonText("Import").setCta().onClick(() => void this.save()));
	}

	private async save(): Promise<void> {
		const set = this.set.trim().replace(/[\\/:*?"<>|]/g, "-") || DEFAULT_IMPORT_SET;
		const dir = normalizePath(set === DEFAULT_IMPORT_SET ? folder : `${folder}/${set}`);
		const vault = this.app.vault;
		for (const d of [folder, dir]) if (!vault.getAbstractFileByPath(d)) await vault.createFolder(d).catch(() => undefined);
		let added = 0;
		let skipped = 0;
		for (const f of this.files) {
			const text = await f.text();
			if (!/<svg[\s>]/i.test(text)) {
				skipped++;
				continue;
			}
			const path = normalizePath(`${dir}/${iconNameFrom(f.name)}.svg`);
			const existing = vault.getAbstractFileByPath(path);
			if (existing instanceof TFile) await vault.modify(existing, text);
			else await vault.create(path, text);
			added++;
		}
		new Notice(`Imported ${added} icon${added === 1 ? "" : "s"} into ${set}${skipped ? `; ${skipped} file${skipped === 1 ? " wasn't" : "s weren't"} SVG` : ""}.`);
		this.done = true;
		this.resolve(VAULT + set);
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.done) this.resolve(null);
	}
}

/** Reloads the sets after an import, then tells the caller. */
export async function reloadIcons(): Promise<void> {
	if (app && onChange) await loadImportedIcons(app, folder, onChange);
}

/** Whether a downloadable set is in the icon folder. */
export function hasSet(id: string): boolean {
	return downloaded.has(id);
}

/** Downloads a set into the icon folder as one file, then reloads the sets. */
export async function downloadSet(a: App, id: string): Promise<void> {
	const info = DOWNLOADABLE_SETS.find((s) => s.id === id);
	if (!info) throw new Error(`Unknown icon set: ${id}`);
	const res = await requestUrl({ url: info.url, throw: true });
	const set = packSet(info, res.json);
	const vault = a.vault;
	if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder).catch(() => undefined);
	const path = normalizePath(`${folder}/${info.name}.icons.json`);
	const text = JSON.stringify(set);
	const existing = vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) await vault.modify(existing, text);
	else await vault.create(path, text);
	await reloadIcons();
}

/** Moves a downloaded set's file to the system trash. */
export async function removeSet(a: App, id: string): Promise<void> {
	const d = downloaded.get(id);
	if (!d) return;
	const f = a.vault.getAbstractFileByPath(normalizePath(`${folder}/${d.name}.icons.json`));
	if (f) await a.vault.trash(f, true);
	await reloadIcons();
}

/** Lists the sets that can be downloaded, each with Download or Remove. */
export class IconSetsModal extends Modal {
	constructor(app: App, private readonly changed?: (id: string | null) => void) {
		super(app);
	}

	onOpen(): void {
		this.setTitle("Icon sets");
		this.render();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("p", { cls: "setting-item-description", text: `Sets are downloaded once from the jsDelivr CDN and saved in ${folder}, so they work offline and travel with the vault. Lucide is built in.` });
		for (const info of DOWNLOADABLE_SETS) {
			const have = hasSet(info.id);
			const row = new Setting(contentEl).setName(info.name).setDesc(`${info.count} icons · ${info.style} · ${info.license}, ${info.author} · ${info.size}`);
			if (have)
				row.addButton((b) =>
					b.setButtonText("Remove").onClick(async () => {
						b.setDisabled(true);
						await removeSet(this.app, info.id);
						this.changed?.(null);
						this.render();
					}),
				);
			else
				row.addButton((b) =>
					b
						.setButtonText("Download")
						.setCta()
						.onClick(async () => {
							b.setDisabled(true).setButtonText("Downloading…");
							try {
								await downloadSet(this.app, info.id);
								new Notice(`${info.name} icons are ready.`);
								this.changed?.(info.id);
							} catch (err) {
								new Notice(`Couldn't download ${info.name}: ${err instanceof Error ? err.message : String(err)}`);
							}
							this.render();
						}),
				);
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
