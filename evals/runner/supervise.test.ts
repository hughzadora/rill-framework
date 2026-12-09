import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signalDeliverable, stopReasonFor, supervise } from "./supervise";

const tmp = () => mkdtempSync(join(tmpdir(), "rill-supervise-test-"));
const sh = (script: string) => ["sh", ["-c", script]] as const;

// A grandchild is separated from its parent deliberately: it reproduces the
// failure mode where killing only the direct child leaves a grandchild
// outliving the deadline. The parent traps nothing and exits immediately, so
// anything still running after it is the grandchild. The sleeper outlives the
// deadline but not the process-group kill, so nothing leaks between tests.
const ORPHANED_GRANDCHILD = `
sh -c 'sleep 30' &
echo $! > grandchild.pid
`;

describe("supervise", () => {
  test("captures output and exit code of a process that finishes", async () => {
    const [command, args] = sh(`echo out; echo err >&2; exit 3`);
    const result = await supervise(command, args, { cwd: tmp(), env: {}, timeoutMs: 10_000 });
    expect(result.stdout.trim()).toBe("out");
    expect(result.stderr.trim()).toBe("err");
    expect(result.code).toBe(3);
    expect(result.signal).toBeNull();
    expect(result.timedOut).toBe(false);
    expect(result.stopReason).toBeUndefined();
  });

  test("a child that outlives the deadline is killed and reported as timed out", async () => {
    const dir = tmp();
    try {
      // sleep never rewrites its own argv, so the direct child keeps the
      // original argv and ps can find it by the supervisor's cwd.
      const [command, args] = sh("sleep 30");
      const result = await supervise(command, args, { cwd: dir, env: {}, timeoutMs: 200 });
      expect(result.timedOut).toBe(true);
      // The exit code of a killed process is not the exit of a finished one.
      expect(result.code).toBeNull();
      expect(result.stopReason).toBe("timed out after 0s and was killed");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the deadline reaches a grandchild the child left behind", async () => {
    const dir = tmp();
    try {
      // The child spawns a sleeper and exits immediately; the sleeper is
      // orphaned into the background. Only a process-group kill reaches it.
      const [command, args] = sh(`${ORPHANED_GRANDCHILD}exit 0`);
      const result = await supervise(command, args, { cwd: dir, env: {}, timeoutMs: 300 });
      expect(result.timedOut).toBe(true);
      const pid = await grandchildPid(join(dir, "grandchild.pid"));
      // The test is only meaningful if the grandchild actually ran; a missing
      // pid file must fail here, not silently skip the observation.
      expect(pid).not.toBeUndefined();
      // SIGKILL is uncatchable, so the sleeper is gone — possibly reaped —
      // within a moment of the kill. Poll rather than assume scheduling.
      let alive = true;
      for (let i = 0; i < 50 && alive; i++) {
        alive = signalDeliverable(pid);
        if (alive) await Bun.sleep(20);
      }
      expect(alive).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a command that cannot start resolves with the failure in stderr", async () => {
    const result = await supervise("rill-no-such-command", [], { cwd: tmp(), env: {}, timeoutMs: 10_000 });
    expect(result.code).toBeNull();
    expect(result.timedOut).toBe(false);
    expect(result.stderr).toContain("failed to start rill-no-such-command");
    expect(result.stopReason).toBe("the session could not be started");
  });
});

describe("stopReasonFor", () => {
  test("a finished run with an exit code is not resource-limited", () => {
    expect(stopReasonFor(0, false, 60_000, null)).toBeUndefined();
    expect(stopReasonFor(1, false, 60_000, null)).toBeUndefined();
  });

  test("a deadline that fired is reported with the wall-clock budget", () => {
    expect(stopReasonFor(null, true, 90_000, "SIGKILL")).toBe("timed out after 90s and was killed");
    // The timeout wins even when the kill also produced a signal, so a
    // cut-short run is never read as a crash.
    expect(stopReasonFor(0, true, 90_000, "SIGKILL")).toBe("timed out after 90s and was killed");
  });

  test("a process that never started is reported apart from a timeout", () => {
    expect(stopReasonFor(null, false, 90_000, null)).toBe("the session could not be started");
  });

  test("an external signal on a run that did not time out is reported", () => {
    expect(stopReasonFor(null, false, 90_000, "SIGTERM")).toBe("killed by SIGTERM");
  });
});

describe("signalDeliverable", () => {
  test("a live process is deliverable, a dead pid is not", async () => {
    // Started detached and unreferenced so the test process does not wait on
    // it (an orphaned child also holds the test's stdout pipe open, which is
    // why no execSync form can be used here).
    const sleeper = Bun.spawn(["sleep", "30"]);
    sleeper.unref();
    const pid = sleeper.pid;
    expect(signalDeliverable(pid)).toBe(true);
    // Already-dead is the state the kill was meant to produce; the poll below
    // confirms it either way.
    process.kill(pid, "SIGKILL");
    let gone = false;
    for (let i = 0; i < 50 && !gone; i++) {
      gone = !signalDeliverable(pid);
      if (!gone) await Bun.sleep(20);
    }
    expect(gone).toBe(true);
  });

  test("an absent pid is not deliverable", () => {
    expect(signalDeliverable(undefined)).toBe(false);
  });
});

/** Read the pid the child wrote for its orphaned grandchild, polling until it appears. */
async function grandchildPid(file: string): Promise<number | undefined> {
  for (let i = 0; i < 50; i++) {
    const text = await Bun.file(file)
      .text()
      .catch(() => undefined);
    if (text !== undefined) return Number(text.trim());
    await Bun.sleep(20);
  }
  return undefined;
}
