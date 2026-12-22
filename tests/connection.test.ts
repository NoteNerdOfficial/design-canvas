import { describe, expect, it } from "vitest";
import { bypassesLoopback, claudeStatus, proxySettings } from "../src/connection-parse";

describe("connection check", () => {
	it("reads proxy settings from a shell's environment", () => {
		expect(proxySettings("PATH=/bin\nhttps_proxy=http://proxy:8080\nno_proxy=.corp,localhost\n")).toEqual({ proxy: "http://proxy:8080", noProxy: ".corp,localhost" });
		expect(proxySettings("PATH=/bin")).toEqual({ proxy: null, noProxy: "" });
	});

	it("knows when NO_PROXY leaves this computer out", () => {
		expect(bypassesLoopback(".corp.example, localhost")).toBe(true);
		expect(bypassesLoopback("127.0.0.0/8")).toBe(true);
		expect(bypassesLoopback("*")).toBe(true);
		expect(bypassesLoopback(".corp.example")).toBe(false);
		expect(bypassesLoopback("")).toBe(false);
	});

	it("reads Claude Code's server list", () => {
		expect(claudeStatus("Checking MCP server health...\n\ndesign-canvas: http://127.0.0.1:7860/mcp (HTTP) - ✓ Connected\n")).toBe("connected");
		expect(claudeStatus("design-canvas: http://127.0.0.1:7860/mcp (HTTP) - ✗ Failed to connect")).toBe("failed");
		expect(claudeStatus("other: x - ✓ Connected")).toBe("missing");
	});
});
