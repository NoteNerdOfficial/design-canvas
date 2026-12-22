import { ShaderPaint } from "./types";

/**
 * Shader fills: small fragment programs drawn with WebGL into the layer's
 * shape. A program is the body of a fragment shader; this header comes first,
 * so it can use these inputs and helpers without declaring them.
 */
export const SHADER_HEADER = `precision highp float;
varying vec2 v_uv;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_seed;
uniform vec3 u_color0;
uniform vec3 u_color1;
uniform vec3 u_color2;
uniform vec3 u_color3;
uniform float u_colorCount;
float dc_hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float dc_perm(float x) { return mod((x * 34.0 + 1.0) * x, 289.0); }
float dc_lattice(vec2 i) { i = mod(i, 289.0); return dc_perm(dc_perm(i.x) + i.y) / 288.0; }
float dc_noise(vec2 p) {
	vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(dc_lattice(i), dc_lattice(i + vec2(1.0, 0.0)), u.x), mix(dc_lattice(i + vec2(0.0, 1.0)), dc_lattice(i + vec2(1.0, 1.0)), u.x), u.y);
}
float dc_fbm(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 5; i++) { v += a * dc_noise(p); p = p * 2.03 + 11.7; a *= 0.5; } return v; }
vec3 dc_ramp(float t) {
	t = clamp(t, 0.0, 1.0) * (u_colorCount - 1.0);
	if (t < 1.0) return mix(u_color0, u_color1, t);
	if (t < 2.0) return mix(u_color1, u_color2, t - 1.0);
	return mix(u_color2, u_color3, t - 2.0);
}
`;

/** Lines of the header, so compile errors can point at the program's own lines. */
const HEADER_LINES = SHADER_HEADER.split("\n").length - 1;

export interface ShaderParam {
	name: string;
	label: string;
	min: number;
	max: number;
	value: number;
}

export interface BuiltinShader {
	id: string;
	name: string;
	/** Default colours. */
	colors: string[];
	source: string;
}

export const BUILTIN_SHADERS: BuiltinShader[] = [
	{
		id: "mesh",
		name: "Mesh gradient",
		colors: ["#7c5cff", "#22d3ee", "#f472b6", "#fde68a"],
		source: `uniform float u_softness; // 0.05..1 = 0.35 Softness
uniform float u_grain; // 0..0.4 = 0.04 Grain
void main() {
	float t = u_time * 0.25;
	vec2 p = v_uv + 0.12 * vec2(dc_noise(v_uv * 2.5 + t + u_seed) - 0.5, dc_noise(v_uv * 2.5 - t + u_seed + 7.0) - 0.5);
	vec2 a = vec2(0.15 + 0.1 * sin(t * 1.1), 0.2 + 0.1 * cos(t * 0.9));
	vec2 b = vec2(0.85 + 0.1 * cos(t * 0.8), 0.25 + 0.12 * sin(t * 1.2));
	vec2 c = vec2(0.2 + 0.12 * cos(t * 1.3), 0.85 + 0.08 * sin(t * 0.7));
	vec2 d = vec2(0.8 + 0.1 * sin(t * 0.6), 0.8 + 0.1 * cos(t * 1.4));
	float k = u_softness * u_softness;
	float wa = 1.0 / (dot(p - a, p - a) + k * 0.1);
	float wb = 1.0 / (dot(p - b, p - b) + k * 0.1);
	float wc = 1.0 / (dot(p - c, p - c) + k * 0.1);
	float wd = 1.0 / (dot(p - d, p - d) + k * 0.1);
	vec3 col = (u_color0 * wa + u_color1 * wb + u_color2 * wc + u_color3 * wd) / (wa + wb + wc + wd);
	col += (dc_hash(gl_FragCoord.xy + u_seed) - 0.5) * u_grain;
	gl_FragColor = vec4(col, 1.0);
}
`,
	},
	{
		id: "aurora",
		name: "Aurora",
		colors: ["#0b1026", "#1b2a5c", "#34d399", "#a78bfa"],
		source: `uniform float u_scale; // 0.3..4 = 1 Scale
uniform float u_glow; // 0..2 = 1 Glow
void main() {
	vec2 p = v_uv;
	float t = u_time * 0.3;
	float n = dc_fbm(vec2(p.x * 2.0 * u_scale + t, p.y * 0.7 * u_scale - t * 0.4 + u_seed));
	float band = smoothstep(0.35, 1.0, sin((p.y + n * 0.7) * 5.0 * u_scale + t) * 0.5 + 0.5);
	vec3 base = mix(u_color0, u_color1, p.y);
	vec3 light = mix(u_color2, u_color3, smoothstep(0.2, 0.8, n));
	vec3 col = base + light * band * u_glow * (1.0 - p.y * 0.4);
	gl_FragColor = vec4(col, 1.0);
}
`,
	},
	{
		id: "grain",
		name: "Grainy gradient",
		colors: ["#ff7a59", "#ffb36b", "#6b5bff"],
		source: `uniform float u_angle; // 0..360 = 135 Angle
uniform float u_grain; // 0..0.6 = 0.18 Grain
uniform float u_warp; // 0..1 = 0.25 Warp
void main() {
	float a = radians(u_angle);
	vec2 dir = vec2(sin(a), -cos(a));
	float t = dot(v_uv - 0.5, dir) / (abs(dir.x) + abs(dir.y)) + 0.5;
	t += (dc_noise(v_uv * 3.0 + u_time * 0.2 + u_seed) - 0.5) * u_warp;
	vec3 col = dc_ramp(t);
	col += (dc_hash(gl_FragCoord.xy + u_seed * 17.0 + floor(u_time * 12.0)) - 0.5) * u_grain;
	gl_FragColor = vec4(col, 1.0);
}
`,
	},
	{
		id: "liquid",
		name: "Liquid",
		colors: ["#0f172a", "#2563eb", "#22d3ee", "#f0abfc"],
		source: `uniform float u_scale; // 0.3..5 = 1.5 Scale
uniform float u_flow; // 0..8 = 4 Flow
void main() {
	vec2 p = v_uv * u_scale * 2.0;
	float t = u_time * 0.15;
	vec2 q = vec2(dc_fbm(p + t + u_seed), dc_fbm(p + vec2(5.2, 1.3) - t));
	vec2 r = vec2(dc_fbm(p + u_flow * q + vec2(1.7, 9.2) + t), dc_fbm(p + u_flow * q + vec2(8.3, 2.8)));
	float f = dc_fbm(p + u_flow * r);
	vec3 col = mix(u_color0, u_color1, clamp(f * f * 3.0, 0.0, 1.0));
	col = mix(col, u_color2, clamp(length(q) * 0.9, 0.0, 1.0));
	col = mix(col, u_color3, clamp(r.x * r.x, 0.0, 1.0) * 0.6);
	gl_FragColor = vec4(col, 1.0);
}
`,
	},
	{
		id: "halftone",
		name: "Halftone",
		colors: ["#111111", "#f5f0e6"],
		source: `uniform float u_size; // 3..48 = 12 Dot size
uniform float u_angle; // 0..90 = 45 Angle
uniform float u_detail; // 0..1 = 0.5 Detail
void main() {
	float a = radians(u_angle);
	mat2 rot = mat2(cos(a), -sin(a), sin(a), cos(a));
	vec2 px = rot * (v_uv * u_resolution);
	vec2 cell = floor(px / u_size);
	vec2 local = fract(px / u_size) - 0.5;
	vec2 at = (mat2(cos(a), sin(a), -sin(a), cos(a)) * ((cell + 0.5) * u_size)) / u_resolution;
	float tone = mix(1.0 - at.y, dc_fbm(at * 4.0 + u_time * 0.2 + u_seed), u_detail);
	float r = sqrt(clamp(tone, 0.0, 1.0)) * 0.6;
	float aa = 1.5 / u_size;
	float ink = 1.0 - smoothstep(r - aa, r + aa, length(local));
	gl_FragColor = vec4(mix(u_color1, u_color0, ink), 1.0);
}
`,
	},
];

/** A fresh shader fill using a built-in program. */
export function defaultShader(id = "mesh"): ShaderPaint {
	const b = BUILTIN_SHADERS.find((s) => s.id === id) ?? BUILTIN_SHADERS[0];
	const params: Record<string, number> = { speed: 0.5, seed: 0 };
	for (const p of shaderParams(b.source)) params[p.name] = p.value;
	return { type: "shader", shader: b.id, colors: [...b.colors], params, opacity: 1, visible: true };
}

export function builtinShader(id: string): BuiltinShader | null {
	return BUILTIN_SHADERS.find((s) => s.id === id) ?? null;
}

export function isShaderFile(shader: string): boolean {
	return /\.(glsl|frag)$/i.test(shader);
}

/**
 * The adjustable inputs a program declares: each line like
 * `uniform float u_glow; // 0..2 = 1 Glow` is a slider from 0 to 2, starting at 1.
 */
export function shaderParams(source: string): ShaderParam[] {
	const out: ShaderParam[] = [];
	const re = /^\s*uniform\s+float\s+u_(\w+)\s*;\s*\/\/\s*(-?[\d.]+)\s*\.\.\s*(-?[\d.]+)(?:\s*=\s*(-?[\d.]+))?[ \t]*([^\n]*)$/gm;
	for (let m = re.exec(source); m; m = re.exec(source)) {
		const min = Number(m[2]);
		const max = Number(m[3]);
		const value = m[4] !== undefined ? Number(m[4]) : min;
		const name = m[1];
		if (name === "speed" || name === "seed") continue;
		const label = m[5]?.trim() || name.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
		if ([min, max, value].every(Number.isFinite)) out.push({ name, label, min, max, value });
	}
	return out;
}

/** The full fragment shader for a program body. */
export function fragmentSource(body: string): string {
	return SHADER_HEADER + body;
}

/** Turns a compile log's line numbers into the program's own. */
export function programLog(log: string): string {
	return log.replace(/\0/g, "").replace(/ERROR:\s*\d+:(\d+):/g, (_, line: string) => `Line ${Math.max(1, Number(line) - HEADER_LINES)}:`).trim();
}

/** Colours padded to four by repeating, as floats. */
export function shaderColors(colors: string[]): { rgb: [number, number, number][]; count: number } {
	const list = colors.length ? colors.slice(0, 4) : ["#000000", "#ffffff"];
	const rgb = list.map((hex): [number, number, number] => {
		const h = hex.replace("#", "").padEnd(6, "0");
		const n = parseInt(h.slice(0, 6), 16);
		return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
	});
	const count = rgb.length;
	while (rgb.length < 4) rgb.push(rgb[rgb.length - 1]);
	return { rgb, count: Math.max(1, count) };
}

/** Reads the program of .glsl files in the vault; null while loading or when missing. */
export interface ShaderSource {
	get(path: string): string | null;
	load(path: string): Promise<string | null>;
}

interface Program {
	program: WebGLProgram;
	uniforms: Map<string, WebGLUniformLocation>;
}

const VERTEX = `attribute vec2 a_pos;
varying vec2 v_uv;
void main() { v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5); gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

/**
 * Draws shader programs with one shared WebGL canvas. Results are copied out
 * by drawImage straight away, so one canvas serves every layer.
 */
class ShaderRunner {
	private canvas: HTMLCanvasElement | null = null;
	private gl: WebGLRenderingContext | null = null;
	private failed = false;
	private programs = new Map<string, Program | null>();
	/** Compile errors by program body. */
	readonly errors = new Map<string, string>();

	private context(): WebGLRenderingContext | null {
		if (this.gl || this.failed) return this.gl;
		try {
			// A page canvas: copies from it with drawImage are complete, which isn't so for every offscreen one.
			const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
			const gl = canvas?.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
			if (!canvas || !gl) {
				this.failed = true;
				return null;
			}
			const buf = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, buf);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
			this.canvas = canvas;
			this.gl = gl;
		} catch {
			this.failed = true;
		}
		return this.gl;
	}

	private compile(gl: WebGLRenderingContext, body: string): Program | null {
		if (this.programs.has(body)) return this.programs.get(body) ?? null;
		const shader = (type: number, src: string): WebGLShader | string => {
			const s = gl.createShader(type);
			if (!s) return "Could not create a shader";
			gl.shaderSource(s, src);
			gl.compileShader(s);
			if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
				const log = gl.getShaderInfoLog(s) ?? "Compile failed";
				gl.deleteShader(s);
				return log;
			}
			return s;
		};
		const vs = shader(gl.VERTEX_SHADER, VERTEX);
		const fs = shader(gl.FRAGMENT_SHADER, fragmentSource(body));
		let result: Program | null = null;
		if (typeof fs === "string" || typeof vs === "string") {
			this.errors.set(body, programLog(typeof fs === "string" ? fs : typeof vs === "string" ? vs : "Compile failed"));
		} else {
			const program = gl.createProgram();
			if (program) {
				gl.attachShader(program, vs);
				gl.attachShader(program, fs);
				gl.bindAttribLocation(program, 0, "a_pos");
				gl.linkProgram(program);
				if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
					const uniforms = new Map<string, WebGLUniformLocation>();
					const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
					for (let i = 0; i < count; i++) {
						const info = gl.getActiveUniform(program, i);
						const loc = info && gl.getUniformLocation(program, info.name);
						if (info && loc) uniforms.set(info.name, loc);
					}
					result = { program, uniforms };
					this.errors.delete(body);
				} else {
					this.errors.set(body, programLog(gl.getProgramInfoLog(program) ?? "Link failed"));
				}
			}
		}
		this.programs.set(body, result);
		return result;
	}

	/** The compile error of a program body, compiling it if needed; null when it is fine or WebGL is missing. */
	check(body: string): string | null {
		const gl = this.context();
		if (!gl) return null;
		this.compile(gl, body);
		return this.errors.get(body) ?? null;
	}

	/** Renders the program at w × h device pixels; null when it cannot (no WebGL, or the program fails). */
	render(body: string, paint: ShaderPaint, w: number, h: number, size: { width: number; height: number }, seconds: number): HTMLCanvasElement | OffscreenCanvas | null {
		const gl = this.context();
		if (!gl || !this.canvas) return null;
		const prog = this.compile(gl, body);
		if (!prog) return null;
		if (this.canvas.width !== w || this.canvas.height !== h) {
			this.canvas.width = w;
			this.canvas.height = h;
		}
		gl.viewport(0, 0, w, h);
		gl.useProgram(prog.program);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		const u = prog.uniforms;
		const set1 = (name: string, v: number) => {
			const loc = u.get(name);
			if (loc) gl.uniform1f(loc, v);
		};
		const res = u.get("u_resolution");
		if (res) gl.uniform2f(res, size.width, size.height);
		const params = paint.params ?? {};
		set1("u_time", seconds * (params.speed ?? 0.5));
		set1("u_seed", params.seed ?? 0);
		const { rgb, count } = shaderColors(paint.colors);
		rgb.forEach((c, i) => {
			const loc = u.get(`u_color${i}`);
			if (loc) gl.uniform3f(loc, c[0], c[1], c[2]);
		});
		set1("u_colorCount", count);
		for (const p of shaderParams(body)) set1(`u_${p.name}`, params[p.name] ?? p.value);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		return this.canvas;
	}
}

export const shaderRunner = new ShaderRunner();

/** The program body of a shader fill: a built-in's, or a vault file's once loaded. */
export function shaderBody(paint: ShaderPaint, files: ShaderSource | null | undefined): string | null {
	const b = builtinShader(paint.shader);
	if (b) return b.source;
	if (!files) return null;
	const src = files.get(paint.shader);
	if (src === null) void files.load(paint.shader);
	return src;
}

/** Whether a shader fill changes over time. */
export function isAnimated(paint: ShaderPaint): boolean {
	return paint.visible && (paint.params?.speed ?? 0.5) > 0;
}

/** The program a new shader file starts with: it explains the inputs and draws a slow wave of the colours. */
export const STARTER_SHADER = `// A shader fill for Design Canvas. This program runs for every pixel of
// the layer; set gl_FragColor to that pixel's colour.
//
// Ready to use, no need to declare them:
//   v_uv            where this pixel is, from 0,0 (top left) to 1,1
//   u_resolution    the layer's size
//   u_time          seconds, times the fill's Speed
//   u_seed          the fill's Seed
//   u_color0..3     the fill's colours (u_colorCount of them are set)
//   dc_noise(p), dc_fbm(p), dc_hash(p), dc_ramp(t)   noise and colour helpers
//
// Add a setting by declaring a uniform with a range and a start value; it
// shows as a field in the fill's settings:
uniform float u_waves; // 1..12 = 3 Waves
uniform float u_softness; // 0..1 = 0.5 Softness

void main() {
	float t = u_time * 0.5;
	float wave = sin((v_uv.x + dc_noise(v_uv * 2.0 + u_seed) * u_softness) * u_waves * 3.14159 + t);
	float k = smoothstep(-1.0, 1.0, wave + (v_uv.y - 0.5) * 2.0);
	gl_FragColor = vec4(dc_ramp(k), 1.0);
}
`;
