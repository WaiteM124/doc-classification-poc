/**
 * Tests for frontend/lib/langfuse.ts — Langfuse v4 OTLP implementation.
 *
 * Covers:
 * 1. PII redaction (redactPii / redactObject)
 * 2. No-op when keys absent — fetch not called
 * 3. OTLP trace POST: URL, Basic auth, x-langfuse-ingestion-version:4,
 *    32-hex traceId, 16-hex spanIds, root + child spans, PII-redacted attrs
 * 4. Score POST: correct URL, body shape, parallel with traces
 * 5. Fail-open: 401, 410, 500, network error
 * 6. Edge cases: whitespace keys trimmed, trailing slash stripped, tags
 */

import { redactPii, redactObject, startTrace } from "../langfuse";

// ── Helpers ───────────────────────────────────────────────────────────────

function setKeys(
  pub = "pk-test",
  sec = "sk-test",
  url = "https://test.langfuse.com"
) {
  process.env.LANGFUSE_PUBLIC_KEY = pub;
  process.env.LANGFUSE_SECRET_KEY = sec;
  process.env.LANGFUSE_BASE_URL = url;
}

function clearKeys() {
  delete process.env.LANGFUSE_PUBLIC_KEY;
  delete process.env.LANGFUSE_SECRET_KEY;
  delete process.env.LANGFUSE_BASE_URL;
}

/** Parse the OTLP body from the first fetch call that matches the otel path. */
function otlpBody(fetchSpy: jest.SpyInstance) {
  const call = (fetchSpy.mock.calls as [string, RequestInit][]).find(
    ([url]) => (url as string).includes("/otel/v1/traces")
  );
  if (!call) throw new Error("No OTLP fetch call found");
  return JSON.parse(call[1].body as string) as {
    resourceSpans: {
      resource: { attributes: { key: string; value: { stringValue: string } }[] };
      scopeSpans: {
        scope: { name: string };
        spans: {
          traceId: string;
          spanId: string;
          parentSpanId?: string;
          name: string;
          kind: number;
          startTimeUnixNano: string;
          endTimeUnixNano: string;
          attributes: { key: string; value: unknown }[];
        }[];
      }[];
    }[];
  };
}

/** Parse the body of the nth fetch call that matches the scores path. */
function scoreBody(fetchSpy: jest.SpyInstance, n = 0) {
  const calls = (fetchSpy.mock.calls as [string, RequestInit][]).filter(
    ([url]) => (url as string).includes("/api/public/scores")
  );
  return JSON.parse(calls[n][1].body as string) as {
    traceId: string;
    name: string;
    value: number;
    comment?: string;
  };
}

function mockFetch(status = 200, body = "{}") {
  return jest.spyOn(global, "fetch").mockResolvedValue(
    new Response(body, { status })
  );
}

// ── redactPii ────────────────────────────────────────────────────────────────

describe("redactPii", () => {
  test("strips emails", () => {
    expect(redactPii("From alice@example.com")).toContain("[EMAIL]");
    expect(redactPii("From alice@example.com")).not.toContain("alice@example.com");
  });
  test("strips UK mobile phones", () => {
    expect(redactPii("Call 07712 345678")).toContain("[PHONE]");
  });
  test("strips UK National Insurance numbers", () => {
    expect(redactPii("NI: AB 12 34 56 C")).toContain("[NI]");
  });
  test("strips UK postcodes", () => {
    expect(redactPii("NG1 1AA")).toContain("[POSTCODE]");
  });
  test("strips GBP amounts", () => {
    expect(redactPii("Total £12,345.67")).toContain("[AMOUNT]");
  });
  test("does not alter clean text", () => {
    const t = "Invoice Q3-2024 clause 3.2";
    expect(redactPii(t)).toBe(t);
  });
});

describe("redactObject", () => {
  test("redacts string values, preserves non-strings", () => {
    const r = redactObject({ email: "a@b.com", num: 42, flag: true });
    expect(r.email).toBe("[EMAIL]");
    expect(r.num).toBe(42);
    expect(r.flag).toBe(true);
  });
});

// ── No-op when keys absent ────────────────────────────────────────────────────

describe("startTrace — no-op when keys absent", () => {
  let spy: jest.SpyInstance;

  beforeEach(() => {
    clearKeys();
    spy = mockFetch();
  });
  afterEach(() => {
    spy.mockRestore();
  });

  test("trace_id is always a 32-char hex string", () => {
    const t = startTrace({ name: "test" });
    expect(t.trace_id).toMatch(/^[0-9a-f]{32}$/);
  });

  test("langfuse_enabled is false", () => {
    expect(startTrace({ name: "t" }).langfuse_enabled).toBe(false);
  });

  test("finish() does not call fetch", async () => {
    const t = startTrace({ name: "t" });
    t.span({ name: "s" }).end();
    t.score({ name: "conf", value: 0.9 });
    await t.finish();
    expect(spy).not.toHaveBeenCalled();
  });

  test("span().end() / score() / finish() do not throw", async () => {
    const t = startTrace({ name: "t" });
    expect(() => t.span({ name: "s" }).end({ x: 1 })).not.toThrow();
    expect(() => t.score({ name: "c", value: 1 })).not.toThrow();
    await expect(t.finish()).resolves.toBeUndefined();
  });

  test("whitespace-only keys are treated as absent", async () => {
    process.env.LANGFUSE_PUBLIC_KEY = "   ";
    process.env.LANGFUSE_SECRET_KEY = "  ";
    const t = startTrace({ name: "t" });
    expect(t.langfuse_enabled).toBe(false);
    await t.finish();
    expect(spy).not.toHaveBeenCalled();
    clearKeys();
  });

  test("each trace has a unique trace_id", () => {
    const ids = Array.from({ length: 5 }, () => startTrace({ name: "t" }).trace_id);
    expect(new Set(ids).size).toBe(5);
  });
});

// ── OTLP trace POST ───────────────────────────────────────────────────────────

describe("startTrace — OTLP POST to /api/public/otel/v1/traces", () => {
  let spy: jest.SpyInstance;

  beforeEach(() => {
    setKeys("pk-valid", "sk-valid", "https://lf.example.com");
    spy = mockFetch(200, "{}");
  });
  afterEach(() => {
    spy.mockRestore();
    clearKeys();
  });

  test("POSTs to the correct OTLP URL", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    const urls = (spy.mock.calls as [string][]).map(([u]) => u);
    expect(urls).toContain("https://lf.example.com/api/public/otel/v1/traces");
  });

  test("sends x-langfuse-ingestion-version: 4 header", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    const call = (spy.mock.calls as [string, RequestInit][]).find(
      ([u]) => u.includes("/otel/v1/traces")
    );
    expect((call![1].headers as Record<string, string>)["x-langfuse-ingestion-version"]).toBe("4");
  });

  test("sends Basic auth with base64(publicKey:secretKey)", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    const call = (spy.mock.calls as [string, RequestInit][]).find(
      ([u]) => u.includes("/otel/v1/traces")
    );
    const expected = "Basic " + Buffer.from("pk-valid:sk-valid").toString("base64");
    expect((call![1].headers as Record<string, string>)["Authorization"]).toBe(expected);
  });

  test("trace_id is a valid 32-char lowercase hex string", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    expect(t.trace_id).toMatch(/^[0-9a-f]{32}$/);
  });

  test("root span traceId matches trace_id", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    const body = otlpBody(spy);
    const rootSpan = body.resourceSpans[0].scopeSpans[0].spans[0];
    expect(rootSpan.traceId).toBe(t.trace_id);
  });

  test("root span spanId is a valid 16-char lowercase hex string", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    const body = otlpBody(spy);
    const rootSpan = body.resourceSpans[0].scopeSpans[0].spans[0];
    expect(rootSpan.spanId).toMatch(/^[0-9a-f]{16}$/);
  });

  test("root span has no parentSpanId", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    const body = otlpBody(spy);
    const rootSpan = body.resourceSpans[0].scopeSpans[0].spans[0];
    expect(rootSpan.parentSpanId).toBeUndefined();
  });

  test("root span kind is 1", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    const body = otlpBody(spy);
    const rootSpan = body.resourceSpans[0].scopeSpans[0].spans[0];
    expect(rootSpan.kind).toBe(1);
  });

  test("child span has parentSpanId matching root spanId", async () => {
    const t = startTrace({ name: "classify" });
    t.span({ name: "extract" }).end({ chars: 42 });
    await t.finish();
    const body = otlpBody(spy);
    const spans = body.resourceSpans[0].scopeSpans[0].spans;
    expect(spans.length).toBe(2); // root + child
    const child = spans[1];
    expect(child.parentSpanId).toBe(spans[0].spanId);
  });

  test("child span spanId is a valid 16-char hex string", async () => {
    const t = startTrace({ name: "classify" });
    t.span({ name: "s" }).end();
    await t.finish();
    const body = otlpBody(spy);
    const child = body.resourceSpans[0].scopeSpans[0].spans[1];
    expect(child.spanId).toMatch(/^[0-9a-f]{16}$/);
  });

  test("child span name matches span param", async () => {
    const t = startTrace({ name: "classify" });
    t.span({ name: "tier1_classify" }).end({ predicted: "Invoice" });
    await t.finish();
    const body = otlpBody(spy);
    const child = body.resourceSpans[0].scopeSpans[0].spans[1];
    expect(child.name).toBe("tier1_classify");
  });

  test("root span carries langfuse.trace.name attribute", async () => {
    const t = startTrace({ name: "document-classification" });
    await t.finish();
    const body = otlpBody(spy);
    const root = body.resourceSpans[0].scopeSpans[0].spans[0];
    const attr = root.attributes.find((a) => a.key === "langfuse.trace.name");
    expect((attr?.value as { stringValue: string })?.stringValue).toBe("document-classification");
  });

  test("root span carries langfuse.trace.tags as arrayValue", async () => {
    const t = startTrace({ name: "classify", tags: ["tier1", "auto_route"] });
    await t.finish();
    const body = otlpBody(spy);
    const root = body.resourceSpans[0].scopeSpans[0].spans[0];
    const attr = root.attributes.find((a) => a.key === "langfuse.trace.tags");
    const arr = (attr?.value as { arrayValue: { values: { stringValue: string }[] } })
      ?.arrayValue?.values;
    expect(arr).toEqual([{ stringValue: "tier1" }, { stringValue: "auto_route" }]);
  });

  test("metadata is attached as langfuse.trace.metadata.* attributes", async () => {
    const t = startTrace({
      name: "classify",
      metadata: { doc_hash: "abc123", file_type: "pdf", pii_redacted: true },
    });
    await t.finish();
    const body = otlpBody(spy);
    const root = body.resourceSpans[0].scopeSpans[0].spans[0];
    const hashAttr = root.attributes.find(
      (a) => a.key === "langfuse.trace.metadata.doc_hash"
    );
    expect((hashAttr?.value as { stringValue: string })?.stringValue).toBe("abc123");
    const boolAttr = root.attributes.find(
      (a) => a.key === "langfuse.trace.metadata.pii_redacted"
    );
    expect((boolAttr?.value as { stringValue: string })?.stringValue).toBe("true");
  });

  test("span input is PII-redacted before sending", async () => {
    const t = startTrace({ name: "classify" });
    t.span({ name: "s", input: { log: "user alice@corp.com" } }).end();
    await t.finish();
    const raw = (spy.mock.calls as [string, RequestInit][])
      .find(([u]) => u.includes("/otel/"))?.[1].body as string;
    expect(raw).not.toContain("alice@corp.com");
    expect(raw).toContain("[EMAIL]");
  });

  test("span output is PII-redacted before sending", async () => {
    const t = startTrace({ name: "classify" });
    t.span({ name: "s" }).end({ log: "NI: AB 12 34 56 C" });
    await t.finish();
    const raw = (spy.mock.calls as [string, RequestInit][])
      .find(([u]) => u.includes("/otel/"))?.[1].body as string;
    expect(raw).not.toContain("AB 12 34 56 C");
    expect(raw).toContain("[NI]");
  });

  test("metadata PII is redacted before sending", async () => {
    const t = startTrace({
      name: "classify",
      metadata: { note: "admin@corp.com" },
    });
    await t.finish();
    const raw = (spy.mock.calls as [string, RequestInit][])
      .find(([u]) => u.includes("/otel/"))?.[1].body as string;
    expect(raw).not.toContain("admin@corp.com");
    expect(raw).toContain("[EMAIL]");
  });

  test("trailing slash in LANGFUSE_BASE_URL is stripped", async () => {
    clearKeys();
    setKeys("pk-valid", "sk-valid", "https://lf.example.com///");
    const t = startTrace({ name: "classify" });
    await t.finish();
    const urls = (spy.mock.calls as [string][]).map(([u]) => u);
    expect(urls.some((u) => u.startsWith("https://lf.example.com/api"))).toBe(true);
    expect(urls.some((u) => u.includes("//api"))).toBe(false);
  });

  test("service.name attribute is doc-classification-poc", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    const body = otlpBody(spy);
    const svcAttr = body.resourceSpans[0].resource.attributes.find(
      (a) => a.key === "service.name"
    );
    expect((svcAttr?.value as { stringValue: string })?.stringValue).toBe(
      "doc-classification-poc"
    );
  });

  test("scope name is doc-classification-poc", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    const body = otlpBody(spy);
    expect(body.resourceSpans[0].scopeSpans[0].scope.name).toBe(
      "doc-classification-poc"
    );
  });

  test("multiple child spans all appear in scopeSpans", async () => {
    const t = startTrace({ name: "classify" });
    t.span({ name: "extract" }).end();
    t.span({ name: "tier1_classify" }).end();
    t.span({ name: "policy_gate" }).end();
    await t.finish();
    const body = otlpBody(spy);
    const spans = body.resourceSpans[0].scopeSpans[0].spans;
    expect(spans.length).toBe(4); // root + 3 children
    const names = spans.map((s) => s.name);
    expect(names).toContain("extract");
    expect(names).toContain("tier1_classify");
    expect(names).toContain("policy_gate");
  });
});

// ── Score POST ────────────────────────────────────────────────────────────────

describe("startTrace — scores POST to /api/public/scores", () => {
  let spy: jest.SpyInstance;

  beforeEach(() => {
    setKeys();
    spy = mockFetch(200, "{}");
  });
  afterEach(() => {
    spy.mockRestore();
    clearKeys();
  });

  test("score POSTs to /api/public/scores", async () => {
    const t = startTrace({ name: "classify" });
    t.score({ name: "auto_routed", value: 1 });
    await t.finish();
    const urls = (spy.mock.calls as [string][]).map(([u]) => u);
    expect(urls.some((u) => u.includes("/api/public/scores"))).toBe(true);
  });

  test("score body contains traceId, name, value", async () => {
    const t = startTrace({ name: "classify" });
    t.score({ name: "calibrated_confidence", value: 0.87, comment: "tier1" });
    await t.finish();
    const body = scoreBody(spy);
    expect(body.traceId).toBe(t.trace_id);
    expect(body.name).toBe("calibrated_confidence");
    expect(body.value).toBe(0.87);
    expect(body.comment).toBe("tier1");
  });

  test("two scores send two POST calls to /api/public/scores", async () => {
    const t = startTrace({ name: "classify" });
    t.score({ name: "conf", value: 0.9 });
    t.score({ name: "auto_routed", value: 1 });
    await t.finish();
    const scoreCalls = (spy.mock.calls as [string][]).filter(([u]) =>
      u.includes("/api/public/scores")
    );
    expect(scoreCalls.length).toBe(2);
  });

  test("score uses Basic auth", async () => {
    const t = startTrace({ name: "classify" });
    t.score({ name: "conf", value: 0.9 });
    await t.finish();
    const call = (spy.mock.calls as [string, RequestInit][]).find(([u]) =>
      u.includes("/api/public/scores")
    );
    const expected = "Basic " + Buffer.from("pk-test:sk-test").toString("base64");
    expect((call![1].headers as Record<string, string>)["Authorization"]).toBe(expected);
  });

  test("no score fetch when no scores added", async () => {
    const t = startTrace({ name: "classify" });
    await t.finish();
    const scoreCalls = (spy.mock.calls as [string][]).filter(([u]) =>
      u.includes("/api/public/scores")
    );
    expect(scoreCalls.length).toBe(0);
  });
});

// ── Fail-open ─────────────────────────────────────────────────────────────────

describe("startTrace — fails open on errors", () => {
  let spy: jest.SpyInstance;
  let consoleSpy: jest.SpyInstance;

  beforeEach(() => {
    setKeys();
    consoleSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    spy?.mockRestore();
    consoleSpy.mockRestore();
    clearKeys();
  });

  test("401 response does not throw", async () => {
    spy = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response("Unauthorized", { status: 401 })
    );
    const t = startTrace({ name: "test" });
    await expect(t.finish()).resolves.toBeUndefined();
  });

  test("401 logs [langfuse] otel HTTP 401", async () => {
    spy = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response("Unauthorized", { status: 401 })
    );
    const t = startTrace({ name: "test" });
    await t.finish();
    expect(consoleSpy).toHaveBeenCalledWith(
      "[langfuse] otel HTTP", 401, expect.any(String)
    );
  });

  test("410 Gone does not throw", async () => {
    spy = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response("Gone", { status: 410 })
    );
    const t = startTrace({ name: "test" });
    await expect(t.finish()).resolves.toBeUndefined();
  });

  test("500 does not throw", async () => {
    spy = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response("Internal Server Error", { status: 500 })
    );
    const t = startTrace({ name: "test" });
    await expect(t.finish()).resolves.toBeUndefined();
  });

  test("network error does not throw", async () => {
    spy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("ECONNREFUSED"));
    const t = startTrace({ name: "test" });
    await expect(t.finish()).resolves.toBeUndefined();
  });

  test("network error logs [langfuse] otel failed", async () => {
    const netErr = new Error("ECONNREFUSED");
    spy = jest.spyOn(global, "fetch").mockRejectedValue(netErr);
    const t = startTrace({ name: "test" });
    await t.finish();
    expect(consoleSpy).toHaveBeenCalledWith("[langfuse] otel failed:", netErr);
  });

  test("score 401 does not throw", async () => {
    spy = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response("Unauthorized", { status: 401 })
    );
    const t = startTrace({ name: "test" });
    t.score({ name: "conf", value: 0.9 });
    await expect(t.finish()).resolves.toBeUndefined();
  });
});
