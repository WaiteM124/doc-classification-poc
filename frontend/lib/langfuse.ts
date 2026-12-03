/**
 * Langfuse v4 tracing wrapper — OTLP HTTP/JSON + v4 scores, fail-open, PII-redacted.
 *
 * Traces/spans → POST ${baseUrl}/api/public/otel/v1/traces
 *   header: x-langfuse-ingestion-version: 4
 * Scores      → POST ${baseUrl}/api/public/scores  (one per score, Promise.allSettled)
 *
 * Zero SDK dependency. Public interface is unchanged — callers (pipeline.ts,
 * decide/route.ts) require no modifications.
 *
 * PII is stripped from ALL metadata / snippets before they reach Langfuse.
 * Raw document text is NEVER sent.
 */

import crypto from "crypto";

// ── PII redaction ──────────────────────────────────────────────────────────

const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/gi;
const UK_PHONE_RE =
  /(?<!\d)(\+44[\s\-]?\d{2,4}[\s\-]?\d{3,4}[\s\-]?\d{3,4}|0\d{3,4}[\s\-]?\d{3,4}[\s\-]?\d{3,4})(?!\d)/gi;
const UK_NI_RE = /\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/gi;
const UK_POSTCODE_RE = /\b[A-Z]{1,2}\d{1,2}[A-Z]?\s?\d[A-Z]{2}\b/gi;
const CURRENCY_RE =
  /£\s*[\d,]+(?:\.\d{2})?|\$\s*[\d,]+(?:\.\d{2})?|\b\d{1,3}(?:,\d{3})*(?:\.\d{2})?\s*(?:GBP|USD|EUR)\b/gi;

export function redactPii(text: string): string {
  return text
    .replace(EMAIL_RE, "[EMAIL]")
    .replace(UK_PHONE_RE, "[PHONE]")
    .replace(UK_NI_RE, "[NI]")
    .replace(UK_POSTCODE_RE, "[POSTCODE]")
    .replace(CURRENCY_RE, "[AMOUNT]");
}

/** Redact all string values in a plain object (1 level deep). */
export function redactObject(
  obj: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = typeof v === "string" ? redactPii(v) : v;
  }
  return out;
}

// ── Config ─────────────────────────────────────────────────────────────────

function envTrimmed(key: string): string | undefined {
  const val = process.env[key]?.trim();
  return val || undefined;
}

function getConfig(): {
  enabled: boolean;
  publicKey: string;
  secretKey: string;
  baseUrl: string;
} {
  const publicKey = envTrimmed("LANGFUSE_PUBLIC_KEY") ?? "";
  const secretKey = envTrimmed("LANGFUSE_SECRET_KEY") ?? "";
  const enabled = Boolean(publicKey && secretKey);
  const rawUrl = envTrimmed("LANGFUSE_BASE_URL") ?? "https://cloud.langfuse.com";
  const baseUrl = rawUrl.replace(/\/+$/, "");
  return { enabled, publicKey, secretKey, baseUrl };
}

// ── OTLP helpers ───────────────────────────────────────────────────────────

/** Current time as nanosecond string (OTLP timeUnixNano).
 * Avoids BigInt literal for ES2017 target compatibility.
 * Date.now() gives milliseconds; multiply by 1,000,000 to get nanoseconds.
 * We use string arithmetic to stay exact without BigInt syntax.
 */
function nowNano(): string {
  // Date.now() is ms; pad to nanoseconds by appending 6 zeros
  return String(Date.now()) + "000000";
}

/** W3C/OTLP-valid 32-char lowercase hex traceId. */
function newTraceId(): string {
  return crypto.randomBytes(16).toString("hex");
}

/** OTLP-valid 16-char lowercase hex spanId. */
function newSpanId(): string {
  return crypto.randomBytes(8).toString("hex");
}

/** Build an OTLP KeyValue `{ stringValue }` attribute. */
function strAttr(key: string, value: string): OtlpAttr {
  return { key, value: { stringValue: value } };
}

type OtlpAttrValue =
  | { stringValue: string }
  | { arrayValue: { values: { stringValue: string }[] } };

type OtlpAttr = { key: string; value: OtlpAttrValue };

/** Convert a PII-redacted metadata object to OTLP attributes. */
function metaAttrs(meta: Record<string, unknown>, prefix: string): OtlpAttr[] {
  return Object.entries(meta).map(([k, v]) =>
    strAttr(`${prefix}.${k}`, typeof v === "string" ? v : JSON.stringify(v))
  );
}

type OtlpSpan = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtlpAttr[];
};

// ── Trace + span helpers ───────────────────────────────────────────────────

export type TraceHandle = {
  trace_id: string;
  langfuse_enabled: boolean;
  finish: () => Promise<void>;
  span: (params: SpanParams) => SpanHandle;
  score: (params: ScoreParams) => void;
};

type SpanHandle = { end: (output?: Record<string, unknown>) => void };
type SpanParams = { name: string; input?: Record<string, unknown> };
type ScoreParams = { name: string; value: number; comment?: string };

type BufferedScore = { name: string; value: number; comment?: string };

export function startTrace(params: {
  name: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
}): TraceHandle {
  // Always generate IDs — trace_id is returned even when disabled
  const trace_id = newTraceId();
  const rootSpanId = newSpanId();
  const traceStartNano = nowNano();

  const { enabled, publicKey, secretKey, baseUrl } = getConfig();
  const langfuse_enabled = enabled;

  const childSpans: OtlpSpan[] = [];
  const scores: BufferedScore[] = [];

  return {
    trace_id,
    langfuse_enabled,

    span({ name, input }: SpanParams): SpanHandle {
      const spanId = newSpanId();
      const startNano = nowNano();
      const redactedInput = input ? redactObject(input) : undefined;

      return {
        end(output?: Record<string, unknown>) {
          if (!enabled) return;
          const endNano = nowNano();
          const attrs: OtlpAttr[] = [
            strAttr("langfuse.observation.type", "span"),
            strAttr("langfuse.trace.name", params.name),
          ];
          if (redactedInput) {
            attrs.push(
              strAttr("langfuse.observation.input", JSON.stringify(redactedInput))
            );
          }
          if (output) {
            attrs.push(
              strAttr(
                "langfuse.observation.output",
                JSON.stringify(redactObject(output))
              )
            );
          }
          childSpans.push({
            traceId: trace_id,
            spanId,
            parentSpanId: rootSpanId,
            name,
            kind: 1,
            startTimeUnixNano: startNano,
            endTimeUnixNano: endNano,
            attributes: attrs,
          });
        },
      };
    },

    score({ name, value, comment }: ScoreParams) {
      if (!enabled) return;
      scores.push({ name, value, comment });
    },

    async finish() {
      if (!enabled) return;

      const authHeader =
        "Basic " + Buffer.from(`${publicKey}:${secretKey}`).toString("base64");
      const endNano = nowNano();

      // ── Build root span ──────────────────────────────────────────────────
      const rootAttrs: OtlpAttr[] = [
        strAttr("langfuse.trace.name", params.name),
        strAttr("langfuse.observation.type", "span"),
      ];
      if (params.tags && params.tags.length > 0) {
        rootAttrs.push({
          key: "langfuse.trace.tags",
          value: {
            arrayValue: {
              values: params.tags.map((t) => ({ stringValue: t })),
            },
          },
        });
      }
      if (params.metadata) {
        const redactedMeta = redactObject(params.metadata);
        rootAttrs.push(...metaAttrs(redactedMeta, "langfuse.trace.metadata"));
      }

      const rootSpan: OtlpSpan = {
        traceId: trace_id,
        spanId: rootSpanId,
        name: params.name,
        kind: 1,
        startTimeUnixNano: traceStartNano,
        endTimeUnixNano: endNano,
        attributes: rootAttrs,
      };

      const otlpBody = {
        resourceSpans: [
          {
            resource: {
              attributes: [
                strAttr("service.name", "doc-classification-poc"),
              ],
            },
            scopeSpans: [
              {
                scope: { name: "doc-classification-poc" },
                spans: [rootSpan, ...childSpans],
              },
            ],
          },
        ],
      };

      // ── POST OTLP traces ─────────────────────────────────────────────────
      try {
        const res = await fetch(`${baseUrl}/api/public/otel/v1/traces`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: authHeader,
            "x-langfuse-ingestion-version": "4",
          },
          body: JSON.stringify(otlpBody),
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) {
          const snippet = (await res.text()).slice(0, 300);
          console.error("[langfuse] otel HTTP", res.status, snippet);
        }
      } catch (err) {
        console.error("[langfuse] otel failed:", err);
      }

      // ── POST scores (parallel, independent of trace result) ───────────────
      if (scores.length > 0) {
        await Promise.allSettled(
          scores.map(async ({ name, value, comment }) => {
            try {
              const res = await fetch(`${baseUrl}/api/public/scores`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: authHeader,
                },
                body: JSON.stringify({ traceId: trace_id, name, value, comment }),
                signal: AbortSignal.timeout(3000),
              });
              if (!res.ok) {
                const snippet = (await res.text()).slice(0, 300);
                console.error("[langfuse] score HTTP", res.status, snippet);
              }
            } catch (err) {
              console.error("[langfuse] score failed:", err);
            }
          })
        );
      }
    },
  };
}

// ── Compatibility stubs ─────────────────────────────────────────────────────
export function resetClient(): void {}
export function getClient(): null { return null; }
