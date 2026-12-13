import { describe, it, expect, vi, afterEach } from "vitest";
import { parseInventory, fetchInventory, ApiError } from "./api";

const valid = {
  region: "ap-southeast-1",
  generatedAt: "2026-12-13T12:00:00Z",
  projectTag: "aws-infrastructure-automation",
  counts: { vpc: 1 },
  terraform: { managed: 1, unmanaged: 0, unknown: 0, coverage: 1 },
  resources: [
    { type: "vpc", id: "vpc-1", name: "main", detail: "10.20.0.0/16", state: "available", managedByTerraform: true },
  ],
};

describe("parseInventory", () => {
  it("accepts a schema 1 body and leaves new sections undefined", () => {
    const parsed = parseInventory(valid);
    expect(parsed.resources).toHaveLength(1);
    expect(parsed.s3Buckets).toBeUndefined();
    expect(parsed.sectionErrors).toBeUndefined();
  });

  it("accepts schema 2 sections", () => {
    const parsed = parseInventory({
      ...valid,
      s3Buckets: [{ name: "b", region: "ap-southeast-1", createdAt: "t", publicAccessBlock: "blocked", versioning: "Enabled", managedByTerraform: true }],
      iamRoles: [{ name: "r", arn: "arn:aws:iam::1:role/r", createdAt: "t", attachedPolicies: ["P"], managedByTerraform: false }],
      logGroups: [{ name: "/g", storedBytes: 0 }],
      sectionErrors: { s3Buckets: "AccessDenied" },
    });
    expect(parsed.s3Buckets?.[0].name).toBe("b");
    expect(parsed.iamRoles?.[0].attachedPolicies).toEqual(["P"]);
    expect(parsed.logGroups?.[0].retentionDays).toBeUndefined();
    expect(parsed.sectionErrors).toEqual({ s3Buckets: "AccessDenied" });
  });

  it.each([
    ["not an object", "text"],
    ["missing counts", { ...valid, counts: undefined }],
    ["resources not an array", { ...valid, resources: {} }],
    ["count not a number", { ...valid, counts: { vpc: "1" } }],
    ["managedByTerraform wrong type", { ...valid, resources: [{ ...valid.resources[0], managedByTerraform: "yes" }] }],
    ["section not an array", { ...valid, s3Buckets: {} }],
    ["section error not a string", { ...valid, sectionErrors: { s3Buckets: 403 } }],
  ])("rejects a malformed body: %s", (_label, body) => {
    expect(() => parseInventory(body)).toThrow(ApiError);
  });
});

describe("fetchInventory", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("turns a 200 with the wrong shape into an error instead of rendering it", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 200 }))));
    // API_BASE comes from VITE_API_URL in .env.test, which Vitest loads in test mode.
    await expect(fetchInventory()).rejects.toThrow(/Unexpected response shape/);
  });
});
