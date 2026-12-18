import { describe, expect, it } from "vitest";
import { slugFromHost } from "./routing";

describe("slugFromHost", () => {
  it("extracts the slug from a production host", () => {
    expect(slugFromHost("abc123xyz0.preview.example.dev", "preview.example.dev")).toBe("abc123xyz0");
  });

  it("ignores ports on both host and domain", () => {
    expect(slugFromHost("abc123xyz0.preview.localhost:8080", "preview.localhost:8080")).toBe("abc123xyz0");
  });

  it("rejects nested subdomains and foreign hosts", () => {
    expect(slugFromHost("a.b.preview.example.dev", "preview.example.dev")).toBeNull();
    expect(slugFromHost("evil.com", "preview.example.dev")).toBeNull();
    expect(slugFromHost(undefined, "preview.example.dev")).toBeNull();
  });
});
