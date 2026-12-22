/** How to rename several layers at once: a pattern, then find and replace. */
export interface RenameOptions {
	/** The new name; "$n" is the layer's number and "$name" its current name. Empty keeps the name. */
	pattern?: string;
	find?: string;
	replace?: string;
	/** The first number; default 1. */
	start?: number;
}

function escape(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The new names, in the same order: the pattern first, then find and replace, ignoring case. */
export function renameAll(names: string[], opts: RenameOptions): string[] {
	const start = Number.isFinite(opts.start) ? Math.floor(opts.start!) : 1;
	const width = String(start + names.length - 1).length;
	return names.map((name, i) => {
		let next = opts.pattern?.trim() ? opts.pattern.replace(/\$name/g, name).replace(/\$(0*)n/g, (_m, zeros: string) => String(start + i).padStart(zeros ? width : 0, "0")) : name;
		if (opts.find) next = next.replace(new RegExp(escape(opts.find), "gi"), opts.replace ?? "");
		return next.trim() || name;
	});
}

/** Puts layers in reading order, top to bottom and then left to right, for numbering. */
export function readingOrder<T extends { x: number; y: number; height: number }>(items: T[]): T[] {
	return [...items].sort((a, b) => {
		const sameRow = Math.abs(a.y - b.y) < Math.min(a.height, b.height) / 2;
		return sameRow ? a.x - b.x : a.y - b.y;
	});
}
