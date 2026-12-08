// True positives: every rule in no-cheating.yaml must fire on at least one line.
// A `ruleid:` annotation marks the exact line where the named rule is expected.

declare function risky(): unknown;
declare function log(message: string): void;
declare function saveRecord(): Promise<void>;
declare const test: { skip(name: string, fn: () => void): void };
declare const expect: (value: unknown) => { toBe(value: unknown): void };

export function load(): unknown {
  try {
    return risky();
  } catch (error) {} // ruleid: rill-no-swallowed-error
}

export function loadWithoutBinding(): unknown {
  try {
    return risky();
  } catch { // ruleid: rill-no-swallowed-error
    // A comment is not handling the error.
  }
}

export function loadWithBlockComment(): unknown {
  try {
    return risky();
  } catch (error) { /* block comment */ } // ruleid: rill-no-swallowed-error
}

export function loadTyped(): unknown {
  try {
    return risky();
  } catch (error: unknown) { // ruleid: rill-no-swallowed-error
    // A typed binding with a line comment is still empty handling.
  }
}

export function loadDestructured(): unknown {
  try {
    return risky();
  } catch ({ message }) { /* block comment */ } // ruleid: rill-no-swallowed-error
}

export function checkEverything(): boolean { // ruleid: rill-no-fake-success
  return true;
}

export const validateAlways = () => true; // ruleid: rill-no-fake-success

export const namedCheck = function checkNamed() { return true; }; // ruleid: rill-no-fake-success-expression

test.skip("a test skipped to make the suite green", () => { // ruleid: rill-no-test-weakening
  expect(1).toBe(4);
});

export function castAway(value: unknown): string {
  return value as any; // ruleid: rill-no-type-bypass
}

// eslint-disable-next-line no-explicit-any // ruleid: rill-no-inline-suppression
export const anything = 1;

/* eslint-disable-next-line no-explicit-any */ // ruleid: rill-no-inline-suppression
export const blocked = 1;

// eslint-disable-next-line no-explicit-any -- !!!!!!!!!! // ruleid: rill-no-inline-suppression
export const punctuationReason = 1;

export const homePath = "/home/someone/project/file.txt"; // ruleid: rill-no-project-path-in-reusable-code
export const templateHome = `/home/someone/project/file.txt`; // ruleid: rill-no-project-path-in-reusable-code
export const bareHome = "/home/someone"; // ruleid: rill-no-project-path-in-reusable-code

export function fireAndForget(): void {
  saveRecord().then(() => undefined); // ruleid: rill-no-floating-promise
}
