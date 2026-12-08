// Legitimate negatives: none of these constructs must be reported.

declare function risky(): unknown;
declare function log(message: string): void;
declare function saveRecord(): Promise<void>;
declare function join(...parts: string[]): string;
declare const test: { skip(name: string, fn: () => void): void };
declare const expect: (value: unknown) => { toBe(value: unknown): void; not: { toThrow(): void } };

// A handled error: logged with context and rethrown.
export function load(): unknown {
  try {
    return risky();
  } catch (error) {
    log(`load failed: ${String(error)}`);
    throw new Error("load failed", { cause: error });
  }
}

// A block comment followed by a rethrow is handling, not swallowing.
export function loadWithBlockComment(): unknown {
  try {
    return risky();
  } catch (error) {
    /* report and rethrow */
    throw error;
  }
}

// A real check that inspects its argument.
export function checkPositive(value: number): boolean {
  return value > 0;
}

// An early return is a real decision, not a hardcoded pass.
export function checkRange(value: number): boolean {
  if (value < 0) return false;
  return true;
}

// `not.toThrow()` is a real assertion about a failure path.
expect(() => risky()).not.toThrow();

// A skipped test is legitimate when it documents the skip reason and links it.
test.skip("flaky integration test pending https://github.com/hughzadora/rill-framework/issues/99", () => {
  expect(1).toBe(1);
});

// A named function expression that inspects its argument is a real check.
export const namedPositive = function checkNamed(value: number) {
  return value > 0;
};

// A documented, narrow suppression that is intentional.
// eslint-disable-next-line no-explicit-any -- third-party interop, see ADR-12
export const thirdParty = 1;

// A multi-word reason beginning with a short word is still a reason.
// eslint-disable-next-line no-explicit-any -- ok because third-party interop
export const documentedShortReason = 1;

// A documented block-comment suppression is intentional.
/* eslint-disable-next-line no-explicit-any -- third-party interop, see ADR-12 */
export const documentedBlock = 1;

// A portable path assembled from the repository root.
export const configPath = join(process.env.HOME ?? "/tmp", "project", "config.json");

// A URL is not a filesystem path.
export const docsUrl = "https://example.com/home/someone/project";

// An awaited promise keeps its failure path.
export async function persist(): Promise<void> {
  await saveRecord();
}

// A returned promise keeps its failure path.
export function persistLater(): Promise<void> {
  return saveRecord().then(() => undefined);
}

// A chain that handles rejection is not floating.
export function persistSafely(): void {
  saveRecord().then(() => undefined).catch((error) => log(String(error)));
}

// A catch-only chain handles the rejection explicitly.
export function persistQuietly(): void {
  saveRecord().catch((error) => log(String(error)));
}

// A cast through `unknown` is the documented escape hatch.
export function narrow(value: unknown): string {
  return value as unknown as string;
}

// `as const` preserves literal types; it is not a bypass.
export const settings = { retries: 3 } as const;

// Protocol constants and fixture strings are legitimate literals.
export const PROTOCOL_VERSION = "2024-06-20";
export const SAMPLE_FIXTURE_ID = "cus_NffrFeUfNV2Hib";

// A literal `true` in an ordinary (non-check-named) function is fine.
export function alwaysTrue(): boolean {
  return true;
}
