import { describe, expect, it } from "vitest";
import { designFolders, filterDesigns, folderOf, shortAge, type GalleryEntry } from "../src/engine/gallery";

const e = (path: string, mtime: number): GalleryEntry => ({ path, name: path.split("/").pop()!.replace(/\.design$/, ""), folder: folderOf(path), mtime });
const all = [e("Home.design", 1), e("Work/Checkout.design", 5), e("Work/Mobile/Cart.design", 3), e("Play/Poster.design", 4)];

describe("gallery", () => {
	it("sorts newest first and searches name and folder", () => {
		expect(filterDesigns(all, "", null).map((x) => x.name)).toEqual(["Checkout", "Poster", "Cart", "Home"]);
		expect(filterDesigns(all, "work cart", null).map((x) => x.name)).toEqual(["Cart"]);
		expect(filterDesigns(all, "POSTER", null).map((x) => x.name)).toEqual(["Poster"]);
	});
	it("keeps a folder and its subfolders", () => {
		expect(filterDesigns(all, "", "Work").map((x) => x.name)).toEqual(["Checkout", "Cart"]);
		expect(filterDesigns(all, "", "Wor")).toEqual([]);
	});
	it("lists folders once", () => {
		expect(designFolders(all)).toEqual(["", "Play", "Work", "Work/Mobile"]);
	});
	it("gives short ages", () => {
		const now = 10_000_000_000;
		expect([0, 5, 90, 60 * 30, 60 * 24 * 10, 60 * 24 * 400].map((min) => shortAge(now - min * 60000, now))).toEqual(["now", "5m", "1h", "1d", "1w", "1y"]);
	});
});
