import path from "node:path";
import { describe, expect, it } from "vitest";
import { searchDocs } from "../agent/docs";
import { creditsForUsage } from "../billing/credits";
import { resolveSafe } from "../sandbox/workspace";

describe("resolveSafe", () => {
  const root = path.resolve("/tmp/project");

  it("resolves normal relative paths inside the root", () => {
    expect(resolveSafe(root, "src/App.tsx")).toBe(path.join(root, "src", "App.tsx"));
  });

  it("strips leading slashes instead of treating them as absolute", () => {
    expect(resolveSafe(root, "/src/main.tsx")).toBe(path.join(root, "src", "main.tsx"));
  });

  it("rejects traversal outside the root", () => {
    expect(() => resolveSafe(root, "../../etc/passwd")).toThrow(/escapes/);
    expect(() => resolveSafe(root, "src/../../secret")).toThrow(/escapes/);
  });

  it("rejects writes into node_modules and .git", () => {
    expect(() => resolveSafe(root, "node_modules/react/index.js")).toThrow(/not allowed/);
    expect(() => resolveSafe(root, ".git/config")).toThrow(/not allowed/);
  });
});

describe("creditsForUsage", () => {
  it("charges at least one credit", () => {
    expect(creditsForUsage("claude-opus-5-5", { input_tokens: 1, output_tokens: 1 })).toBe(1);
  });

  it("prices output tokens higher than input tokens", () => {
    const input = creditsForUsage("claude-opus-5-5", { input_tokens: 1_000_000, output_tokens: 0 });
    const output = creditsForUsage("claude-opus-5-5", { input_tokens: 0, output_tokens: 1_000_000 });
    expect(input).toBe(4_000); // $4 => 4000 credits
    expect(output).toBe(20_000); // $20 => 20000 credits
  });

  it("discounts cache reads", () => {
    const cached = creditsForUsage("claude-opus-5-5", {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 1_000_000,
    });
    expect(cached).toBe(200);
  });
});

describe("searchDocs", () => {
  it("finds recharts docs for chart queries", () => {
    expect(searchDocs("line chart for expenses")).toContain("recharts");
  });

  it("lists topics when nothing matches", () => {
    expect(searchDocs("kubernetes")).toContain("Available topics");
  });
});
