import { AbstractInputSuggest, App, TFolder, prepareFuzzySearch } from "obsidian";

/** Suggests the vault's folders while typing in a box. `rooted` writes them with a leading slash, for boxes where a plain name means beside the design. */
export class FolderSuggest extends AbstractInputSuggest<TFolder> {
	constructor(app: App, private readonly input: HTMLInputElement, private readonly chose: (path: string) => void, private readonly rooted = false) {
		super(app, input);
	}
	protected getSuggestions(query: string): TFolder[] {
		const typed = query.trim().replace(/^\/(?=.)/, "");
		const match = prepareFuzzySearch(typed);
		const all = this.app.vault.getAllLoadedFiles().filter((f): f is TFolder => f instanceof TFolder);
		return all
			.map((f) => ({ f, m: typed ? match(f.path || "/") : { score: 0 } }))
			.filter((x) => x.m)
			.sort((a, b) => (b.m?.score ?? 0) - (a.m?.score ?? 0))
			.slice(0, 50)
			.map((x) => x.f);
	}
	renderSuggestion(f: TFolder, el: HTMLElement): void {
		el.setText(f.isRoot() ? "/" : f.path);
	}
	selectSuggestion(f: TFolder): void {
		this.input.value = f.isRoot() ? "/" : (this.rooted ? "/" : "") + f.path;
		this.chose(this.input.value);
		this.close();
	}
}
