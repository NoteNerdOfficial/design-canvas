/** What a font file says about itself: its family, its features with their names, and its variable axes. */
export interface FontInfo {
	family: string;
	/** Named optional features, by tag; an unnamed one has "". */
	features: Map<string, string>;
	axes: FontAxis[];
	weight: number;
	italic: boolean;
}

export interface FontAxis {
	tag: string;
	name: string;
	min: number;
	max: number;
	def: number;
}

type Inflate = (data: Uint8Array) => Uint8Array;
export interface Inflaters {
	/** zlib, for WOFF. */
	zlib?: Inflate;
	/** Brotli, for WOFF2. */
	brotli?: Inflate;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const tagAt = (d: DataView, o: number) => String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3));

/** The WOFF2 spec's numbering of common tables. */
const WOFF2_TAGS = "cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill".match(/.{4}(?: |$)/g)!.map((t) => t.slice(0, 4));

/** The tables this reads, from a TTF, OTF, TTC, WOFF or WOFF2 file. */
function tables(b: Uint8Array, inflate: Inflaters): Map<string, Uint8Array> {
	const want = new Set(["name", "GSUB", "GPOS", "fvar", "OS/2"]);
	const out = new Map<string, Uint8Array>();
	const d = view(b);
	const kind = tagAt(d, 0);
	if (kind === "wOF2") {
		if (!inflate.brotli) return out;
		const count = d.getUint16(12);
		let o = 48;
		const uint = () => {
			let v = 0;
			for (let i = 0; i < 5; i++) {
				const x = d.getUint8(o++);
				v = v * 128 + (x & 127);
				if (!(x & 128)) break;
			}
			return v;
		};
		const dir: { tag: string; size: number }[] = [];
		for (let i = 0; i < count; i++) {
			const flags = d.getUint8(o++);
			let tag = WOFF2_TAGS[flags & 63];
			if ((flags & 63) === 63) {
				tag = tagAt(d, o);
				o += 4;
			}
			const size = uint();
			const version = flags >> 6;
			// Outlines are stored rearranged unless marked otherwise; other tables only when marked.
			const changed = tag === "glyf" || tag === "loca" ? version !== 3 : version !== 0;
			dir.push({ tag, size: changed ? uint() : size });
		}
		if (tagAt(d, 4) === "ttcf") return out;
		const data = inflate.brotli(b.subarray(o, o + d.getUint32(20)));
		let at = 0;
		for (const t of dir) {
			if (want.has(t.tag)) out.set(t.tag, data.subarray(at, at + t.size));
			at += t.size;
		}
		return out;
	}
	if (kind === "wOFF") {
		const count = d.getUint16(12);
		for (let i = 0; i < count; i++) {
			const o = 44 + i * 20;
			const tag = tagAt(d, o);
			if (!want.has(tag)) continue;
			const at = d.getUint32(o + 4);
			const packed = d.getUint32(o + 8);
			const raw = b.subarray(at, at + packed);
			if (packed === d.getUint32(o + 12)) out.set(tag, raw);
			else if (inflate.zlib) out.set(tag, inflate.zlib(raw));
		}
		return out;
	}
	const base = kind === "ttcf" ? d.getUint32(12) : 0;
	const count = d.getUint16(base + 4);
	for (let i = 0; i < count; i++) {
		const o = base + 12 + i * 16;
		const tag = tagAt(d, o);
		if (want.has(tag)) out.set(tag, b.subarray(d.getUint32(o + 8), d.getUint32(o + 8) + d.getUint32(o + 12)));
	}
	return out;
}

/** Names by id, English where there is a choice. */
function names(b: Uint8Array | undefined): Map<number, string> {
	const out = new Map<number, string>();
	if (!b) return out;
	const d = view(b);
	const count = d.getUint16(2);
	const strings = d.getUint16(4);
	const rank = new Map<number, number>();
	for (let i = 0; i < count; i++) {
		const o = 6 + i * 12;
		const platform = d.getUint16(o);
		const lang = d.getUint16(o + 4);
		const id = d.getUint16(o + 6);
		const score = platform === 3 ? (lang === 0x409 ? 3 : 1) : platform === 0 ? 2 : lang === 0 ? 1.5 : 0;
		if (score <= (rank.get(id) ?? -1)) continue;
		const at = strings + d.getUint16(o + 10);
		const len = d.getUint16(o + 8);
		let s = "";
		if (platform === 1) for (let k = 0; k < len; k++) s += String.fromCharCode(d.getUint8(at + k));
		else for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(d.getUint16(at + k));
		rank.set(id, score);
		out.set(id, s);
	}
	return out;
}

function features(b: Uint8Array | undefined, name: Map<number, string>, out: Map<string, string>): void {
	if (!b) return;
	const d = view(b);
	const list = d.getUint16(6);
	if (!list) return;
	const count = d.getUint16(list);
	for (let i = 0; i < count; i++) {
		const tag = tagAt(d, list + 2 + i * 6);
		if (out.get(tag)) continue;
		const at = list + d.getUint16(list + 2 + i * 6 + 4);
		const params = d.getUint16(at);
		// Stylistic sets and character variants may carry a name; both keep its id second.
		const id = params && /^(ss|cv)\d\d$/.test(tag) ? d.getUint16(at + params + 2) : 0;
		out.set(tag, (id && name.get(id)) || "");
	}
}

/** Reads a font file; null when it isn't one, or is damaged. */
export function readFont(data: ArrayBuffer | Uint8Array, inflate: Inflaters = {}): FontInfo | null {
	try {
		const t = tables(data instanceof Uint8Array ? data : new Uint8Array(data), inflate);
		if (!t.size) return null;
		const name = names(t.get("name"));
		const found = new Map<string, string>();
		features(t.get("GSUB"), name, found);
		features(t.get("GPOS"), name, found);
		const axes: FontAxis[] = [];
		const fvar = t.get("fvar");
		if (fvar) {
			const d = view(fvar);
			const at = d.getUint16(4);
			const size = d.getUint16(10);
			for (let i = 0; i < d.getUint16(8); i++) {
				const o = at + i * size;
				const fixed = (k: number) => Math.round((d.getInt32(k) / 65536) * 100) / 100;
				// A hidden axis is not meant to be set by hand.
				if (d.getUint16(o + 16) & 1) continue;
				const tag = tagAt(d, o);
				axes.push({ tag, name: name.get(d.getUint16(o + 18)) || tag, min: fixed(o + 4), def: fixed(o + 8), max: fixed(o + 12) });
			}
		}
		const os2 = t.get("OS/2");
		const weight = os2 ? view(os2).getUint16(4) : 400;
		const italic = !!os2 && !!(view(os2).getUint16(62) & 1);
		return { family: name.get(16) || name.get(1) || "", features: found, axes, weight, italic };
	} catch {
		return null;
	}
}

export interface FeatureGroup {
	title: string;
	items: { tag: string; label: string }[];
}

const GROUPS: [string, [string, string][]][] = [
	["Letter case", [["case", "Case-sensitive forms"], ["cpsp", "Capital spacing"], ["c2sc", "Capitals to small capitals"], ["unic", "Unicase"], ["titl", "Titling capitals"]]],
	["Numbers", [["frac", "Fractions"], ["afrc", "Stacked fractions"], ["zero", "Slashed zero"], ["ordn", "Ordinals"]]],
	["Letterforms", [["liga", "Ligatures"], ["dlig", "Rare ligatures"], ["hlig", "Historical ligatures"], ["calt", "Contextual alternates"], ["clig", "Contextual ligatures"], ["swsh", "Swashes"], ["cswh", "Contextual swashes"], ["hist", "Historical forms"]]],
	["Spacing", [["kern", "Kerning pairs"]]],
	["More features", [["dnom", "Fraction denominators"], ["numr", "Fraction numerators"], ["sinf", "Scientific inferiors"], ["ornm", "Ornaments"], ["ruby", "Ruby forms"], ["palt", "Proportional widths"], ["vert", "Vertical forms"]]],
];
/** Features that are on unless turned off. */
export const ON_BY_DEFAULT = new Set(["liga", "clig", "calt", "kern"]);

/** A font's optional features in groups to choose from. Ones that shape a script correctly are left alone. */
export function featureGroups(info: FontInfo): FeatureGroup[] {
	const has = info.features;
	const named = (re: RegExp, fallback: string) =>
		[...has.keys()]
			.filter((t) => re.test(t))
			.sort()
			.map((tag) => ({ tag, label: has.get(tag) || `${fallback} ${Number(tag.slice(2))}` }));
	const groups = GROUPS.map(([title, list]) => ({ title, items: list.filter(([t]) => has.has(t)).map(([tag, label]) => ({ tag, label })) }));
	const sets = named(/^ss\d\d$/, "Set");
	if (has.has("salt")) sets.unshift({ tag: "salt", label: "Stylistic alternates" });
	groups.splice(3, 0, { title: "Stylistic sets", items: sets }, { title: "Character variants", items: named(/^cv\d\d$/, "Variant") });
	return groups.filter((g) => g.items.length);
}
