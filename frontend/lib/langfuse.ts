/**
 * Langfuse tracing wrapper — direct Batch Ingestion API, fail-open, PII-redacted.
 *
 * Bypasses the langfuse Node SDK entirely and POSTs directly to
 *   POST ${baseUrl}/api/public/ingestion
 * using Basic auth (publicKey:secretKey) and AbortSignal.timeout(3000).
 *
 * This avoids the SDK's internal dynamic import() which hangs on
 * Node 20+ Vercel serverless runtimes with flushAsync().
 *
 * Public interface is unchanged — callers (pipeline.ts, decide/route.ts)
 * require no modifications.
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

/** Trim the env var; return undefined when blank/unset. */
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
  const rawUrl =
    envTrimmed("LANGFUSE_BASE_URL") ?? "https://cloud.langfuse.com";
  const baseUrl = rawUrl.replace(/\/+$/, ""); // strip trailing slashes
  return { enabled, publicKey, secretKey, baseUrl };
}

// ── Langfuse batch ingestion event shapes ──────────────────────────────────

type IngestionEvent = {
  id: string;
  type: "trace-create" | "span-create" | "score-create";
  timestamp: string;
  body: Record<string, unknown>;
};

// ── Trace + span helpers ───────────────────────────────────────────────────

export type TraceHandle = {
  trace_id: string;
  langfuse_enabled: boolean;
  /** Call within try/finally before returning the HTTP response. */
  finish: () => Promise<void>;
  span: (params: SpanParams) => SpanHandle;
  score: (params: ScoreParams) => void;
};

type SpanHandle = {
  end: (output?: Record<string, unknown>) => void;
};

type SpanParams = {
  name: string;
  input?: Record<string, unknown>;
};

type ScoreParams = {
  name: string;
  value: number;
  comment?: string;
};

/**
 * Start a Langfuse trace. Returns a TraceHandle that is safe to use even
 * when Langfuse is disabled (all methods no-op, trace_id still generated).
 */
export function startTrace(params: {
  name: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
}): TraceHandle {
  const trace_id = crypto.randomUUID();
  const { enabled, publicKey, secretKey, baseUrl } = getConfig();
  const langfuse_enabled = enabled;

  const batch: IngestionEvent[] = [];
  const now = new Date().toISOString();

  if (enabled) {
    // Buffer the trace-create event immediately
    const redactedMeta = params.metadata
      ? redactObject(params.metadata)
      : undefined;
    batch.push({
      id: crypto.randomUUID(),
      type: "trace-create",
      timestamp: now,
      body: {
        id: trace_id,
        name: params.name,
        tags: params.tags,
        metadata: redactedMeta,
        timestamp: now,
      },
    });
  }

  return {
    trace_id,
    langfuse_enabled,

    span({ name, input }: SpanParams): SpanHandle {
      const spanId = crypto.randomUUID();
      const startTime = new Date().toISOString();
      const redactedInput = input ? redactObject(input) : undefined;

      return {
        end(output?: Record<string, unknown>) {
          if (!enabled) return;
          const endTime = new Date().toISOString();
          batch.push({
            id: crypto.randomUUID(),
            type: "span-create",
            timestamp: endTime,
            body: {
              id: spanId,
              traceId: trace_id,
              name,
              startTime,
              endTime,
              input: redactedInput,
              output: output ? redactObject(output) : undefined,
            },
          });
        },
      };
    },

    score({ name, value, comment }: ScoreParams) {
      if (!enabled) return;
      batch.push({
        id: crypto.randomUUID(),
        type: "score-create",
        timestamp: new Date().toISOString(),
        body: {
          id: crypto.randomUUID(),
          traceId: trace_id,
          name,
          value,
          comment,
        },
      });
    },

    async finish() {
      if (!enabled || batch.length === 0) return;

      const authHeader =
        "Basic " +
        Buffer.from(`${publicKey}:${secretKey}`).toString("base64");

      try {
        const res = await fetch(`${baseUrl}/api/public/ingestion`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: authHeader,
          },
          body: JSON.stringify({ batch }),
          signal: AbortSignal.timeout(3000),
        });

        if (!res.ok) {
          // Log status and a safe snippet of the response body — never log keys
          const snippet = (await res.text()).slice(0, 300);
          console.error("[langfuse] ingestion HTTP", res.status, snippet);
          return;
        }

        // 207 Multi-Status — check for partial errors
        if (res.status === 207) {
          try {
            const json = await res.json();
            if (Array.isArray(json.errors) && json.errors.length > 0) {
              console.error(
                "[langfuse] ingestion partial errors:",
                JSON.stringify(json.errors).slice(0, 300)
              );
            }
          } catch {
            // Malformed 207 body — ignore
          }
        }
      } catch (err) {
        // Network / timeout / AbortError — log and fail open
        // Never surface to callers, never log key values
        console.error("[langfuse] ingestion failed:", err);
      }
    },
  };
}

// ── Compatibility exports ───────────────────────────────────────────────────
// resetClient() was used by tests to reset the SDK singleton.
// The direct-fetch implementation has no singleton, so this is a no-op.
// Kept so test files that import it still compile.
export function resetClient(): void {}

// getClient() was exported for testing. No longer meaningful without the SDK,
// but kept so test files that import it still compile.
export function getClient(): null {
  return null;
}
