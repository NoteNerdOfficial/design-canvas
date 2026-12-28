import { fixLinks, setLinks } from "../engine/node-links";
import { App, FuzzySuggestModal, Notice, TFile, TFolder, normalizePath } from "obsidian";
import { NoteImage, noteToNodes, parseNote } from "../engine/note";
import { linkMeant, splitLink } from "../engine/references";
import { MY_KIT } from "./my-kit";
import { BUILT_IN_TEMPLATES, copyWithNewIds } from "../engine/templates";
import { libraryLinks, moveLibrary } from "../engine/libraries";
import { DesignFile, IMAGE_EXTENSIONS, type LibraryLink } from "../engine/types";
import { designViewFor } from "../mcp/tools";
import { DESIGN_EXTENSION, DesignView, VIEW_TYPE_DESIGN, parseFile } from "./DesignView";
import { VaultImages, naturalSize } from "./images";

/** What these features need from the plugin. */
export interface NotesHost {
	app: App;
	templateFolder(): string;
	createDesign(folder?: TFolder, at?: string, focus?: boolean, content?: DesignFile): Promise<TFile>;
}

/** A free path like "Folder/Name.design", adding " 1", " 2"… when taken. */
export function availablePath(app: App, folder: string, name: string, ext = DESIGN_EXTENSION): string {
	const dir = folder && folder !== "/" ? `${folder}/` : "";
	const clean = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").trim() || "Untitled design";
	let path = normalizePath(`${dir}${clean}.${ext}`);
	for (let i = 1; app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${dir}${clean} ${i}.${ext}`);
	return path;
}

// ------------------------------------------------------------- templates

type TemplateChoice = { kind: "built-in"; id: string; name: string; description: string } | { kind: "file"; file: TFile; name: string; description: string };

class TemplateModal extends FuzzySuggestModal<TemplateChoice> {
	constructor(app: App, private readonly choices: TemplateChoice[], private readonly onChoose: (c: TemplateChoice) => void) {
		super(app);
		this.setPlaceholder("Choose a template for the new design");
	}
	getItems(): TemplateChoice[] {
		return this.choices;
	}
	getItemText(c: TemplateChoice): string {
		return c.name;
	}
	renderSuggestion(match: { item: TemplateChoice }, el: HTMLElement): void {
		el.createDiv({ text: match.item.name });
		el.createDiv({ cls: "suggestion-note", text: match.item.description });
	}
	onChooseItem(c: TemplateChoice): void {
		this.onChoose(c);
	}
}

function templateFiles(host: NotesHost): TFile[] {
	const folder = host.app.vault.getAbstractFileByPath(normalizePath(host.templateFolder()));
	if (!(folder instanceof TFolder)) return [];
	const out: TFile[] = [];
	const visit = (f: TFolder) => {
		for (const c of f.children) {
			if (c instanceof TFolder) visit(c);
			else if (c instanceof TFile && c.extension === DESIGN_EXTENSION && c.basename !== MY_KIT) out.push(c);
		}
	};
	visit(folder);
	return out.sort((a, b) => a.basename.localeCompare(b.basename));
}

/** Asks for a template (the vault's own first, then the built-in ones) and creates a design from it. */
export function newDesignFromTemplate(host: NotesHost, folder?: TFolder): void {
	const files = templateFiles(host);
	const choices: TemplateChoice[] = [
		...files.map((file): TemplateChoice => ({ kind: "file", file, name: file.basename, description: `Template in ${file.parent?.path ?? "/"}` })),
		...BUILT_IN_TEMPLATES.map((t): TemplateChoice => ({ kind: "built-in", id: t.id, name: t.name, description: t.description })),
	];
	new TemplateModal(host.app, choices, (c) => {
		void (async () => {
			let content: DesignFile;
			if (c.kind === "file") {
				try {
					content = copyWithNewIds(parseFile(await host.app.vault.read(c.file)));
				} catch (err) {
					new Notice(`Could not read ${c.file.name}: ${err instanceof Error ? err.message : String(err)}`);
					return;
				}
			} else {
				content = BUILT_IN_TEMPLATES.find((t) => t.id === c.id)?.build() ?? BUILT_IN_TEMPLATES[0].build();
			}
			const parent = folder ?? host.app.fileManager.getNewFileParent(host.app.workspace.getActiveFile()?.path ?? "");
			const at = availablePath(host.app, parent.isRoot() ? "" : parent.path, c.kind === "file" ? c.file.basename : `${c.name} design`);
			await host.createDesign(undefined, at, true, content);
		})();
	}).open();
}

/** Copies a design into the template folder. */
export async function saveAsTemplate(host: NotesHost, view: DesignView): Promise<void> {
	if (!view.file) return;
	const folder = normalizePath(host.templateFolder());
	if (!host.app.vault.getAbstractFileByPath(folder)) await host.app.vault.createFolder(folder);
	const path = availablePath(host.app, folder, view.file.basename);
	await host.app.vault.create(path, view.getViewData());
	new Notice(`Saved as a template: ${path}`);
}

// ------------------------------------------------------------- notes

/** Lays a note out as a design next to it, linked back to the note. */
export async function noteToDesign(host: NotesHost, note: TFile): Promise<void> {
	const { app } = host;
	const blocks = parseNote(await app.vault.cachedRead(note));
	if (!blocks.length) {
		new Notice(`${note.basename} is empty.`);
		return;
	}
	// Image sizes are needed before layout.
	const images = new VaultImages(app, () => undefined);
	const found = new Map<string, NoteImage>();
	try {
		for (const b of blocks) {
			if (b.kind !== "image" || found.has(b.target)) continue;
			const file = app.metadataCache.getFirstLinkpathDest(splitLink(b.target).path, note.path);
			if (!file || !IMAGE_EXTENSIONS.includes(file.extension.toLowerCase())) continue;
			found.set(b.target, { path: file.path, ...(await naturalSize(images, file.path)) });
		}
	} finally {
		images.dispose();
	}
	const path = availablePath(app, note.parent && !note.parent.isRoot() ? note.parent.path : "", note.basename);
	await host.createDesign(undefined, path, true);
	const view = await designViewFor(app, path);
	const nodes = noteToNodes(blocks, {
		title: note.basename,
		image: (t) => found.get(t) ?? null,
		embedLink: (t) => {
			const { path: target, subpath } = splitLink(t);
			const file = app.metadataCache.getFirstLinkpathDest(target, note.path);
			return file ? app.metadataCache.fileToLinktext(file, path, true) + subpath : null;
		},
	});
	nodes[0].link = app.metadataCache.fileToLinktext(note, path, true);
	view.editor.addTree(nodes, "Turn note into design");
	view.editor.select([]);
	view.editor.zoomToFit();
}

// ------------------------------------------------------------- renames

/**
 * After a file or folder moves, points image fills and layer links in every
 * design at the new path: open designs as an undoable edit, closed ones on disk.
 */
export async function updateReferences(app: App, file: TFile | TFolder, oldPath: string): Promise<void> {
	const moved = (p: string): string | null => {
		if (p === oldPath) return file.path;
		if (file instanceof TFolder && p.startsWith(`${oldPath}/`)) return file.path + p.slice(oldPath.length);
		return null;
	};
	const fixFor = (designPath: string) => ({
		image: moved,
		link: (link: string): string | null => {
			const { path, subpath } = splitLink(link);
			if (/^[a-z][a-z0-9+.-]*:\/\//i.test(link) || app.metadataCache.getFirstLinkpathDest(path, designPath)) return null;
			if (file instanceof TFile) return linkMeant(link, oldPath) ? app.metadataCache.fileToLinktext(file, designPath, true) + subpath : null;
			return path.startsWith(`${oldPath}/`) ? file.path + path.slice(oldPath.length) + subpath : null;
		},
	});
	// A library is called what its file is called.
	const nameOf = (path: string) => (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "");
	const renamed = (l: LibraryLink, path: string) => (l.name === nameOf(l.path) ? nameOf(path) : l.name);
	const open = new Set<string>();
	for (const leaf of app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN)) {
		const view = leaf.view;
		if (!(view instanceof DesignView) || !view.file || !view.isLoaded) continue;
		open.add(view.file.path);
		view.editor.applyReferenceFix(fixFor(view.file.path));
		for (const l of [...libraryLinks(view.editor.doc)]) {
			const p = moved(l.path);
			if (p) moveLibrary(view.editor, l.id, p, renamed(l, p));
		}
	}
	const needle = (oldPath.split("/").pop() ?? oldPath).replace(/\.md$/, "");
	for (const design of app.vault.getFiles()) {
		if (design.extension !== DESIGN_EXTENSION || open.has(design.path) || design === file) continue;
		const text = await app.vault.cachedRead(design);
		if (!text.includes(needle)) continue;
		await app.vault.process(design, (data) => {
			let parsed: DesignFile;
			try {
				parsed = parseFile(data);
			} catch {
				return data;
			}
			const fix = fixFor(design.path);
			let changed = false;
			for (const n of Object.values(parsed.nodes)) {
				for (const l of n.libraries ?? []) {
					const p = moved(l.path);
					if (!p) continue;
					l.name = renamed(l, p);
					l.path = p;
					changed = true;
				}
				for (const f of n.fills) {
					if (f.type !== "image") continue;
					const p = fix.image(f.path);
					if (p !== null) {
						f.path = p;
						changed = true;
					}
				}
				const links = fixLinks(n, (l) => fix.link(l));
				if (links) {
					setLinks(n, links);
					changed = true;
				}
			}
			return changed ? JSON.stringify(parsed, null, "\t") + "\n" : data;
		});
	}
}
