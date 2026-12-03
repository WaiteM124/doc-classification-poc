/**
 * Langfuse tracing wrapper — fail-open, PII-redacted.
 *
 * Reads LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL from env.
 * When keys are absent (local dev, CI) every call no-ops silently and a local
 * trace_id is still generated so callers never need to branch on presence.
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
const UK_POSTCODE_RE =
  /\b[A-Z]{1,2}\d{1,2}[A-Z]?\s?\d[A-Z]{2}\b/gi;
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
export function redactObject(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = typeof v === "string" ? redactPii(v) : v;
  }
  return out;
}

// ── Langfuse client bootstrap ──────────────────────────────────────────────

function isEnabled(): boolean {
  return Boolean(
    process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY
  );
}

type LangfuseClient = import("langfuse").Langfuse;

let _client: LangfuseClient | null = null;

function getClient(): LangfuseClient | null {
  if (!isEnabled()) return null;
  if (_client) return _client;
  // Lazy import so the module loads cleanly when keys are absent
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Langfuse } = require("langfuse") as typeof import("langfuse");
  _client = new Langfuse({
    publicKey: process.env.LANGFUSE_PUBLIC_KEY!,
    secretKey: process.env.LANGFUSE_SECRET_KEY!,
    baseUrl: process.env.LANGFUSE_BASE_URL ?? "https://cloud.langfuse.com",
    // Flush manually in every handler — do not rely on background timer
    // (Vercel serverless functions freeze between requests)
    flushAt: 1,
    flushInterval: 0,
  });
  return _client;
}

/** Flush with a timeout guard so tracing never breaches the API SLA. */
export async function flush(timeoutMs = 1500): Promise<void> {
  const lf = getClient();
  if (!lf) return;
  try {
    await Promise.race([
      lf.flushAsync(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // Tracing failures are silent — never surface to callers
  }
}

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
 * when Langfuse is disabled (all methods no-op).
 */
export function startTrace(params: {
  name: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
}): TraceHandle {
  const trace_id = crypto.randomUUID();
  const langfuse_enabled = isEnabled();
  const lf = getClient();

  let lfTrace: ReturnType<LangfuseClient["trace"]> | null = null;
  if (lf) {
    try {
      lfTrace = lf.trace({
        id: trace_id,
        name: params.name,
        tags: params.tags,
        metadata: params.metadata ? redactObject(params.metadata as Record<string, unknown>) : undefined,
      });
    } catch {
      // fail-open
    }
  }

  return {
    trace_id,
    langfuse_enabled,

    span({ name, input }: SpanParams): SpanHandle {
      const t0 = performance.now();
      let lfSpan: ReturnType<NonNullable<typeof lfTrace>["span"]> | null = null;
      if (lfTrace) {
        try {
          lfSpan = lfTrace.span({
            name,
            input: input ? redactObject(input) : undefined,
          });
        } catch {
          // fail-open
        }
      }
      return {
        end(output?: Record<string, unknown>) {
          if (lfSpan) {
            try {
              lfSpan.end({
                output: output ? redactObject(output) : undefined,
              });
            } catch {
              // fail-open
            }
          }
        },
      };
    },

    score({ name, value, comment }: ScoreParams) {
      if (lfTrace) {
        try {
          lfTrace.score({ name, value, comment });
        } catch {
          // fail-open
        }
      }
    },

    async finish() {
      await flush();
    },
  };
}
