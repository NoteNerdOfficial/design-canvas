import { AbstractInputSuggest, App, TFile, prepareFuzzySearch } from "obsidian";

interface LinkOption {
	file: TFile;
	/** A heading in the note, or null for the note itself. */
	heading: string | null;
}

/** Suggests notes (and their headings, after "#") as link text for a layer. */
export class LinkSuggest extends AbstractInputSuggest<LinkOption> {
	constructor(
		app: App,
		private readonly input: HTMLInputElement,
		private readonly sourcePath: () => string,
		private readonly onChoose: (link: string) => void,
	) {
		super(app, input);
	}

	protected getSuggestions(query: string): LinkOption[] {
		const hash = query.indexOf("#");
		if (hash >= 0) {
			const file = this.app.metadataCache.getFirstLinkpathDest(query.slice(0, hash), this.sourcePath());
			if (!file) return [];
			const match = prepareFuzzySearch(query.slice(hash + 1));
			const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
			return headings.filter((h) => !query.slice(hash + 1) || match(h.heading)).slice(0, 30).map((h) => ({ file, heading: h.heading }));
		}
		const match = prepareFuzzySearch(query);
		const files = this.app.vault.getFiles().filter((f) => f.extension !== "design" || query);
		const scored: [number, TFile][] = [];
		for (const f of files) {
			const r = query ? match(f.path) : { score: f.extension === "md" ? -1 : -2 };
			if (r) scored.push([r.score, f]);
		}
		scored.sort((a, b) => b[0] - a[0] || b[1].stat.mtime - a[1].stat.mtime);
		return scored.slice(0, 30).map(([, file]) => ({ file, heading: null }));
	}

	renderSuggestion(o: LinkOption, el: HTMLElement): void {
		if (o.heading) {
			el.createDiv({ text: o.heading });
			el.createDiv({ cls: "suggestion-note", text: o.file.basename });
			return;
		}
		el.createDiv({ text: o.file.extension === "md" ? o.file.basename : o.file.name });
		if (o.file.parent && !o.file.parent.isRoot()) el.createDiv({ cls: "suggestion-note", text: o.file.parent.path });
	}

	selectSuggestion(o: LinkOption): void {
		const link = this.app.metadataCache.fileToLinktext(o.file, this.sourcePath(), true) + (o.heading ? `#${o.heading}` : "");
		this.input.value = link;
		this.onChoose(link);
		this.close();
	}
}
