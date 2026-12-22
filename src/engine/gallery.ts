/** One design file, as the gallery lists it. */
export interface GalleryEntry {
	path: string;
	name: string;
	folder: string;
	mtime: number;
}

/** The folder a vault path sits in, "" for the vault root. */
export function folderOf(path: string): string {
	const i = path.lastIndexOf("/");
	return i < 0 ? "" : path.slice(0, i);
}

/**
 * The designs to show: in the folder (and its subfolders) when one is chosen,
 * matching every word of the search in the name or folder, newest edit first.
 */
export function filterDesigns(entries: GalleryEntry[], query: string, folder: string | null): GalleryEntry[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	return entries
		.filter((e) => folder === null || e.folder === folder || e.folder.startsWith(`${folder}/`) || folder === "")
		.filter((e) => {
			const hay = `${e.name} ${e.folder}`.toLowerCase();
			return words.every((w) => hay.includes(w));
		})
		.sort((a, b) => b.mtime - a.mtime);
}

/** The folders that hold designs, each once, sorted. */
export function designFolders(entries: GalleryEntry[]): string[] {
	return [...new Set(entries.map((e) => e.folder))].sort((a, b) => a.localeCompare(b));
}

/** A short age for a menu: "now", "5m", "3h", "2d", "6w", "1y". */
export function shortAge(then: number, now: number): string {
	const m = Math.max(0, Math.floor((now - then) / 60000));
	if (m < 1) return "now";
	if (m < 60) return `${m}m`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h}h`;
	const d = Math.floor(h / 24);
	if (d < 7) return `${d}d`;
	if (d < 365) return `${Math.floor(d / 7)}w`;
	return `${Math.floor(d / 365)}y`;
}
