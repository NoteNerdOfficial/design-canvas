import { App, Notice, TFile, TFolder } from "obsidian";
import { freeName, safeName } from "../engine/capture-files";

/** Makes a folder and those above it, using ones already there even if typed in another case. */
export async function makeFolder(app: App, path: string): Promise<TFolder> {
	let at = app.vault.getRoot();
	for (const part of path.split("/").filter(Boolean)) {
		const there = at.children.find((c): c is TFolder => c instanceof TFolder && c.name.toLowerCase() === part.toLowerCase());
		at = there ?? (await app.vault.createFolder(at.isRoot() ? part : `${at.path}/${part}`));
	}
	return at;
}

export const sameBytes = (a: ArrayBuffer, b: ArrayBuffer) => {
	if (a.byteLength !== b.byteLength) return false;
	const x = new Uint8Array(a);
	const y = new Uint8Array(b);
	return x.every((v, i) => v === y[i]);
};

/**
 * Saves a file in a vault folder, made if needed. One already there with the
 * same contents is used instead, so bringing the same drawing in twice
 * doesn't fill the folder with copies.
 */
export async function saveInFolder(app: App, path: string, name: string, data: ArrayBuffer): Promise<TFile> {
	const folder = await makeFolder(app, path);
	const files = folder.children.filter((f): f is TFile => f instanceof TFile);
	const dot = name.lastIndexOf(".");
	const ext = (dot > 0 ? name.slice(dot + 1) : "png").toLowerCase();
	for (const f of files) if (f.extension.toLowerCase() === ext && f.stat.size === data.byteLength && sameBytes(await app.vault.readBinary(f), data)) return f;
	const free = freeName(safeName(dot > 0 ? name.slice(0, dot) : name) || "image", ext, new Set(files.map((f) => f.name.toLowerCase())));
	return app.vault.createBinary(folder.isRoot() ? free : `${folder.path}/${free}`, data);
}

/** A notice with a button that does something about it. */
export function noticeWith(text: string, label: string, run: () => void): void {
	const words = createFragment((f) => {
		f.createSpan({ text: `${text} ` });
		f.createEl("button", { text: label }).addEventListener("click", run);
	});
	new Notice(words, 8000);
}
