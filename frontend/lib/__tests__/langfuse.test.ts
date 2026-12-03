/**
 * Unit tests for frontend/lib/langfuse.ts
 *
 * Tests:
 * 1. redactPii — masks emails, UK phones, NI numbers, postcodes, amounts
 * 2. Fail-open behaviour — startTrace works without env keys set
 * 3. getClient() fails open on invalid / malformed credentials without throwing
 */

import { redactPii, startTrace, getClient, resetClient } from "../langfuse";
import { mockControl } from "../../__mocks__/langfuse";

// ── redactPii ────────────────────────────────────────────────────────────────

describe("redactPii", () => {
  test("redacts email addresses", () => {
    const result = redactPii("Contact john.smith@example.com for details");
    expect(result).not.toContain("john.smith@example.com");
    expect(result).toContain("[EMAIL]");
  });

  test("redacts UK mobile numbers", () => {
    const result = redactPii("Call 07712 345678 anytime");
    expect(result).not.toContain("07712 345678");
    expect(result).toContain("[PHONE]");
  });

  test("redacts UK landline numbers", () => {
    const result = redactPii("Office: 0121 234 5678");
    expect(result).not.toContain("0121 234 5678");
    expect(result).toContain("[PHONE]");
  });

  test("redacts UK National Insurance numbers", () => {
    const result = redactPii("NI number AB 12 34 56 C");
    expect(result).not.toContain("AB 12 34 56 C");
    expect(result).toContain("[NI]");
  });

  test("redacts UK postcodes", () => {
    const result = redactPii("Address: Nottingham NG1 1AA");
    expect(result).not.toContain("NG1 1AA");
    expect(result).toContain("[POSTCODE]");
  });

  test("redacts GBP amounts", () => {
    const result = redactPii("Total: £12,345.67");
    expect(result).not.toContain("£12,345.67");
    expect(result).toContain("[AMOUNT]");
  });

  test("does not alter clean text", () => {
    const clean = "Invoice reference Q3-2024. See clause 3.2 for terms.";
    expect(redactPii(clean)).toBe(clean);
  });

  test("redacts multiple PII types in one string", () => {
    const messy =
      "From: alice@corp.com, 07700 900123, NI: AB 12 34 56 C, £50,000";
    const result = redactPii(messy);
    expect(result).toContain("[EMAIL]");
    expect(result).toContain("[PHONE]");
    expect(result).toContain("[NI]");
    expect(result).toContain("[AMOUNT]");
    expect(result).not.toContain("alice@corp.com");
    expect(result).not.toContain("07700 900123");
  });
});

// ── fail-open (no keys) ───────────────────────────────────────────────────────

describe("startTrace (fail-open, no keys)", () => {
  const origPub = process.env.LANGFUSE_PUBLIC_KEY;
  const origSec = process.env.LANGFUSE_SECRET_KEY;

  beforeEach(() => {
    delete process.env.LANGFUSE_PUBLIC_KEY;
    delete process.env.LANGFUSE_SECRET_KEY;
    resetClient();
  });

  afterEach(() => {
    if (origPub !== undefined) process.env.LANGFUSE_PUBLIC_KEY = origPub;
    if (origSec !== undefined) process.env.LANGFUSE_SECRET_KEY = origSec;
    resetClient();
  });

  test("returns a trace_id even when keys are absent", () => {
    const trace = startTrace({ name: "test-trace" });
    expect(trace.trace_id).toBeTruthy();
    expect(typeof trace.trace_id).toBe("string");
    expect(trace.trace_id.length).toBeGreaterThan(8);
  });

  test("langfuse_enabled is false when keys are absent", () => {
    const trace = startTrace({ name: "test-trace" });
    expect(trace.langfuse_enabled).toBe(false);
  });

  test("span().end() does not throw when disabled", () => {
    const trace = startTrace({ name: "test-trace" });
    const span = trace.span({ name: "extract", input: { file_type: "pdf" } });
    expect(() => span.end({ chars_extracted: 42 })).not.toThrow();
  });

  test("score() does not throw when disabled", () => {
    const trace = startTrace({ name: "test-trace" });
    expect(() =>
      trace.score({ name: "calibrated_confidence", value: 0.87 })
    ).not.toThrow();
  });

  test("finish() resolves without error when disabled", async () => {
    const trace = startTrace({ name: "test-trace" });
    await expect(trace.finish()).resolves.toBeUndefined();
  });

  test("each trace gets a unique trace_id", () => {
    const t1 = startTrace({ name: "a" });
    const t2 = startTrace({ name: "b" });
    expect(t1.trace_id).not.toBe(t2.trace_id);
  });
});

// ── getClient() fails open on invalid credentials ─────────────────────────────

describe("getClient (fail-open on bad credentials)", () => {
  const origPub = process.env.LANGFUSE_PUBLIC_KEY;
  const origSec = process.env.LANGFUSE_SECRET_KEY;
  const origUrl = process.env.LANGFUSE_BASE_URL;

  beforeEach(() => {
    mockControl.shouldThrow = false;
    resetClient();
  });

  afterEach(() => {
    mockControl.shouldThrow = false;
    if (origPub !== undefined) process.env.LANGFUSE_PUBLIC_KEY = origPub;
    else delete process.env.LANGFUSE_PUBLIC_KEY;
    if (origSec !== undefined) process.env.LANGFUSE_SECRET_KEY = origSec;
    else delete process.env.LANGFUSE_SECRET_KEY;
    if (origUrl !== undefined) process.env.LANGFUSE_BASE_URL = origUrl;
    else delete process.env.LANGFUSE_BASE_URL;
    resetClient();
  });

  test("returns null (not throw) when both keys are whitespace-only", () => {
    process.env.LANGFUSE_PUBLIC_KEY = "   ";
    process.env.LANGFUSE_SECRET_KEY = "   ";
    expect(() => getClient()).not.toThrow();
    expect(getClient()).toBeNull();
  });

  test("returns null when public key is empty string", () => {
    process.env.LANGFUSE_PUBLIC_KEY = "";
    process.env.LANGFUSE_SECRET_KEY = "sk-valid";
    expect(getClient()).toBeNull();
  });

  test("returns null when secret key is empty string", () => {
    process.env.LANGFUSE_PUBLIC_KEY = "pk-valid";
    process.env.LANGFUSE_SECRET_KEY = "";
    expect(getClient()).toBeNull();
  });

  test("returns null (not throw) when Langfuse constructor throws", () => {
    // Simulate a malformed env var that makes the SDK constructor throw.
    process.env.LANGFUSE_PUBLIC_KEY = "pk-test-key";
    process.env.LANGFUSE_SECRET_KEY = "sk-test-key";
    mockControl.shouldThrow = true;
    expect(() => getClient()).not.toThrow();
    expect(getClient()).toBeNull();
  });

  test("startTrace does not throw when getClient() returns null", () => {
    delete process.env.LANGFUSE_PUBLIC_KEY;
    delete process.env.LANGFUSE_SECRET_KEY;
    expect(() => startTrace({ name: "safety-check" })).not.toThrow();
  });

  test("getClient() returns non-null when valid keys are present", () => {
    process.env.LANGFUSE_PUBLIC_KEY = "pk-valid";
    process.env.LANGFUSE_SECRET_KEY = "sk-valid";
    const client = getClient();
    expect(client).not.toBeNull();
  });
});
