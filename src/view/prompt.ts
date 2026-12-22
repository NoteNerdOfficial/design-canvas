import { App, Modal } from "obsidian";

/** Asks for a short name, such as a new style's; resolves to null when dismissed. */
export function promptName(app: App, title: string, value: string, action = "Save"): Promise<string | null> {
	return new Promise((resolve) => {
		let done = false;
		const modal = new (class extends Modal {
			onOpen(): void {
				this.titleEl.setText(title);
				this.modalEl.addClass("dc-prompt");
				const input = this.contentEl.createEl("input", { type: "text", cls: "dc-prompt-input", value });
				const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
				const ok = buttons.createEl("button", { cls: "mod-cta", text: action });
				buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
				const submit = () => {
					if (!input.value.trim()) return;
					done = true;
					resolve(input.value.trim());
					this.close();
				};
				ok.addEventListener("click", submit);
				input.addEventListener("keydown", (e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						submit();
					}
				});
				window.setTimeout(() => input.select(), 0);
			}
			onClose(): void {
				if (!done) resolve(null);
			}
		})(app);
		modal.open();
	});
}
