/**
 * Unit tests for frontend/lib/langfuse.ts
 *
 * Tests:
 * 1. redactPii — masks emails, UK phones, NI numbers, postcodes, amounts
 * 2. Fail-open behaviour — startTrace works without env keys set
 */

import { redactPii, startTrace } from "../lib/langfuse";

// ── redactPii ────────────────────────────────────────────────────────────────

describe("redactPii", () => {
  test("redacts email addresses", () => {
    expect(redactPii("Contact john.smith@example.com for details")).not.toContain(
      "john.smith@example.com"
    );
    expect(redactPii("Contact john.smith@example.com for details")).toContain("[EMAIL]");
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

// ── fail-open behaviour ───────────────────────────────────────────────────────

describe("startTrace (fail-open)", () => {
  const origPub = process.env.LANGFUSE_PUBLIC_KEY;
  const origSec = process.env.LANGFUSE_SECRET_KEY;

  beforeEach(() => {
    delete process.env.LANGFUSE_PUBLIC_KEY;
    delete process.env.LANGFUSE_SECRET_KEY;
  });

  afterEach(() => {
    if (origPub !== undefined) process.env.LANGFUSE_PUBLIC_KEY = origPub;
    if (origSec !== undefined) process.env.LANGFUSE_SECRET_KEY = origSec;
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
    expect(() => trace.score({ name: "calibrated_confidence", value: 0.87 })).not.toThrow();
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
