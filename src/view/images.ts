import { App, FuzzySuggestModal, TFile, normalizePath } from "obsidian";
import { ImageSource } from "../engine/images";
import { IMAGE_EXTENSIONS } from "../engine/types";

const MIME: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	svg: "image/svg+xml",
	bmp: "image/bmp",
	avif: "image/avif",
};

export function isImageFile(file: TFile): boolean {
	return IMAGE_EXTENSIONS.includes(file.extension.toLowerCase());
}

interface Entry {
	img: HTMLImageElement | null;
	url: string | null;
	promise: Promise<HTMLImageElement | null>;
}

/**
 * Loads vault images through blob URLs. Blob URLs share the page's origin,
 * so canvases that draw them can still be exported.
 */
export class VaultImages implements ImageSource {
	private entries = new Map<string, Entry>();

	constructor(private readonly app: App, private readonly onLoad: () => void) {}

	get(path: string): HTMLImageElement | null {
		return this.entries.get(path)?.img ?? null;
	}

	load(path: string): Promise<HTMLImageElement | null> {
		const existing = this.entries.get(path);
		if (existing) return existing.promise;
		const entry: Entry = { img: null, url: null, promise: Promise.resolve(null) };
		entry.promise = this.read(path, entry);
		this.entries.set(path, entry);
		return entry.promise;
	}

	private async read(path: string, entry: Entry): Promise<HTMLImageElement | null> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return null;
		try {
			const data = await this.app.vault.readBinary(file);
			const url = URL.createObjectURL(new Blob([data], { type: MIME[file.extension.toLowerCase()] ?? "application/octet-stream" }));
			const img = new Image();
			img.decoding = "async";
			await new Promise<void>((resolve, reject) => {
				img.onload = () => resolve();
				img.onerror = () => reject(new Error("decode"));
				img.src = url;
			});
			entry.img = img;
			entry.url = url;
			this.onLoad();
			return img;
		} catch {
			return null;
		}
	}

	async dataUrl(path: string): Promise<string | null> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return null;
		const data = await this.app.vault.readBinary(file);
		const bytes = new Uint8Array(data);
		let bin = "";
		for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		return `data:${MIME[file.extension.toLowerCase()] ?? "application/octet-stream"};base64,${btoa(bin)}`;
	}

	/** Forgets a path so the next draw reads the file again (after it changed). */
	forget(path: string): void {
		const e = this.entries.get(path);
		if (e?.url) URL.revokeObjectURL(e.url);
		this.entries.delete(path);
	}

	dispose(): void {
		for (const e of this.entries.values()) if (e.url) URL.revokeObjectURL(e.url);
		this.entries.clear();
	}
}

/** Saves image bytes into the vault's attachment folder and returns the new file. */
export async function saveAttachment(app: App, name: string, data: ArrayBuffer, sourcePath: string): Promise<TFile> {
	const path = await app.fileManager.getAvailablePathForAttachment(name, sourcePath);
	return app.vault.createBinary(normalizePath(path), data);
}

/** Natural size of an image file, or a square fallback when it cannot be read. */
export async function naturalSize(images: VaultImages, path: string): Promise<{ width: number; height: number }> {
	const img = await images.load(path);
	return img ? { width: img.naturalWidth || 100, height: img.naturalHeight || 100 } : { width: 100, height: 100 };
}

/** Picks an image file from the vault. */
export class ImagePickerModal extends FuzzySuggestModal<TFile> {
	constructor(app: App, private readonly onChoose: (file: TFile) => void, private readonly only?: string) {
		super(app);
		this.setPlaceholder(only === "svg" ? "Choose an SVG file from the vault" : "Choose an image from the vault");
	}

	getItems(): TFile[] {
		return this.app.vault
			.getFiles()
			.filter((f) => (this.only ? f.extension.toLowerCase() === this.only : isImageFile(f)))
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		this.onChoose(file);
	}
}

export function pickImage(app: App, only?: string): Promise<TFile | null> {
	return new Promise((resolve) => {
		let chosen = false;
		const modal = new ImagePickerModal(
			app,
			(f) => {
				chosen = true;
				resolve(f);
			},
			only,
		);
		const close = modal.onClose.bind(modal);
		modal.onClose = () => {
			close();
			// onChooseItem runs after onClose, so wait a tick before reporting nothing chosen.
			window.setTimeout(() => {
				if (!chosen) resolve(null);
			}, 0);
		};
		modal.open();
	});
}
