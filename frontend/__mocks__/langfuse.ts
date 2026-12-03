/**
 * Jest stub for the `langfuse` package.
 *
 * Replaces the real SDK so tests run without network calls or the
 * dynamic-import that crashes Jest's CJS runner.
 *
 * The stub surfaces:
 * - `Langfuse` class whose constructor can be made to throw by setting
 *   `__mockLangfuseThrow = true` on the module export (for failure tests).
 * - Minimal `trace()` / `span()` / `score()` / `on()` / `flushAsync()` stubs.
 */

export const mockControl = { shouldThrow: false };

type EventHandler = (err: unknown) => void;

class MockSpan {
  end(_body?: unknown) {
    return this;
  }
}

class MockTrace {
  span(_params?: unknown): MockSpan {
    return new MockSpan();
  }
  score(_params?: unknown): void {}
}

export class Langfuse {
  private _handlers: Map<string, EventHandler[]> = new Map();

  constructor(_params?: unknown) {
    if (mockControl.shouldThrow) {
      throw new Error("Mock Langfuse init failure");
    }
  }

  trace(_params?: unknown): MockTrace {
    return new MockTrace();
  }

  on(event: string, handler: EventHandler): void {
    const handlers = this._handlers.get(event) ?? [];
    handlers.push(handler);
    this._handlers.set(event, handlers);
  }

  async flushAsync(): Promise<void> {}
}
