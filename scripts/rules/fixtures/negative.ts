// Legitimate negatives: none of these constructs must be reported.

declare function risky(): unknown;
declare function log(message: string): void;
declare function saveRecord(): Promise<void>;
declare function join(...parts: string[]): string;
declare const test: { skip(name: string, fn: () => void): void };
declare const expect: (value: unknown) => { toBe(value: unknown): void };

// A handled error: logged with context and rethrown.
export function load(): unknown {
  try {
    return risky();
  } catch (error) {
    log(`load failed: ${String(error)}`);
    throw new Error("load failed", { cause: error });
  }
}

// A real check that inspects its argument.
export function checkPositive(value: number): boolean {
  return value > 0;
}

// A skipped test is legitimate when it documents the skip reason and links it.
test.skip("flaky integration test pending https://github.com/hughzadora/rill-framework/issues/99", () => {
  expect(1).toBe(1);
});

// A documented, narrow suppression that is intentional.
// eslint-disable-next-line no-explicit-any -- third-party interop, see ADR-12
export const thirdParty = 1;

// A portable path assembled from the repository root.
export const configPath = join(process.env.HOME ?? "/tmp", "project", "config.json");

// An awaited promise keeps its failure path.
export async function persist(): Promise<void> {
  await saveRecord();
}

// Protocol constants and fixture strings are legitimate literals.
export const PROTOCOL_VERSION = "2024-06-20";
export const SAMPLE_FIXTURE_ID = "cus_NffrFeUfNV2Hib";

// A literal `true` in an ordinary (non-generated, non-check-named) function is fine.
export function alwaysTrue(): boolean {
  return true;
}
