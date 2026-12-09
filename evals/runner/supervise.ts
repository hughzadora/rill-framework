/**
 * Process supervision for one isolated session.
 *
 * A session is a child process that is given a deadline and then killed. Two
 * failure modes are the reason this is its own module rather than a `setTimeout`
 * inside the runner:
 *
 *  1. **A deadline must reach the whole process tree.** The CLI can spawn its
 *     own children (a shell command, a tool process). Killing only the direct
 *     child leaves those grandchildren running: they keep the sandbox directory
 *     alive, hold the temporary home open, and on a machine running several
 *     sessions in sequence they accumulate. The child is started in its own
 *     process group so one signal ends the tree, and a sweep after the kill
 *     reclaims anything that ignored it.
 *  2. **The deadline must be observable after the fact.** A run that was cut
 *     short measured something different from what the scenario describes, so
 *     the outcome carries which limit stopped it rather than a bare exit code.
 *
 * Pure decisions (which limit stopped a run, whether a signal reaches a live
 * process) are separated from the effect (spawning and killing) so they can be
 * tested without starting a real CLI.
 */
import { spawn } from "node:child_process";

/** What stopped a supervised run, or undefined when it finished on its own. */
export type StopReason = string | undefined;

/** The observable outcome of a supervised process. */
export interface SupervisedProcess {
  /** Everything the child wrote to stdout, in order. */
  stdout: string;
  /** Everything the child wrote to stderr, in order. */
  stderr: string;
  /** The exit code, or null when the process never started or was killed. */
  code: number | null;
  /** The signal the process exited on, when it was signalled. */
  signal: NodeJS.Signals | null;
  /** Whether the deadline fired before the process finished. */
  timedOut: boolean;
  /** Which harness limit stopped the run, for the report. */
  stopReason: StopReason;
}

export interface SuperviseOptions {
  /** Milliseconds before the process tree is killed. */
  timeoutMs: number;
  /** A terminal signal, when the caller wants to distinguish it from a timeout. */
  killSignal?: NodeJS.Signals;
}

/** Whether a signal can still be delivered to a process that is running. */
export function signalDeliverable(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    // Signal 0 performs the permission and existence checks without sending
    // anything. A dead or already-reaped process raises ESRCH.
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * The limit that stopped a run, derived from what was observed.
 *
 * A deadline fired means the run was cut short and its evidence is partial. A
 * null exit code means the process never ran at all. Either is reported apart
 * from a run that finished and got an answer wrong, so a cut-short run cannot
 * be read as a failed scenario and a broken invocation cannot be read as
 * evidence for either arm.
 */
export function stopReasonFor(
  code: number | null,
  timedOut: boolean,
  timeoutMs: number,
  signaled: NodeJS.Signals | null,
): StopReason {
  if (timedOut) return `timed out after ${Math.round(timeoutMs / 1000)}s and was killed`;
  if (signaled) return `killed by ${signaled}`;
  // A signalled exit also carries a null code, so the signal is read first;
  // what remains here is a process that never started at all.
  if (code === null) return "the session could not be started";
  return undefined;
}

/**
 * Run a command to completion or to its deadline, whichever comes first.
 *
 * The child is started in its own process group (`detached`). The deadline
 * signals the whole group, so a shell command the CLI spawned dies with it.
 * After the signal the group is swept with SIGKILL, which reclaims a
 * grandchild that ignored the first signal; the sweep is best-effort and its
 * failure is never louder than the timeout it was responding to.
 */
export function supervise(
  command: string,
  args: readonly string[],
  options: SuperviseOptions & { cwd: string; env: NodeJS.ProcessEnv },
): Promise<SupervisedProcess> {
  const child = spawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    stdio: ["ignore", "pipe", "pipe"],
    // A separate process group makes the deadline reach the whole tree.
    detached: true,
  });

  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  let timedOut = false;
  const group = child.pid;

  const finished = new Promise<SupervisedProcess>((resolve) => {
    let settled = false;
    const settle = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({
        stdout,
        stderr,
        code,
        signal,
        timedOut,
        stopReason: stopReasonFor(code, timedOut, options.timeoutMs, signal),
      });
    };

    child.on("close", (code, signal) => {
      if (timedOut) {
        // A process that ignores SIGKILL still counts as stopped: the deadline
        // fired, so the run is a timeout regardless of how it ended.
        settle(null, (signal as NodeJS.Signals | null) ?? "SIGKILL");
        return;
      }
      settle(code, signal as NodeJS.Signals | null);
    });
    child.on("error", (error: Error) => {
      stderr += `failed to start ${command}: ${error.message}`;
      settle(null, null);
    });

    const timer = setTimeout(() => {
      timedOut = true;
      const signal = options.killSignal ?? "SIGKILL";
      if (group !== undefined) {
        // The negative pid addresses the child's own process group; ESRCH is
        // thrown when the group is already gone, which is the state the
        // signal was meant to produce.
        if (signalDeliverable(-group)) process.kill(-group, signal);
      }
      if (signalDeliverable(child.pid)) child.kill(signal);
      sweepGroup(group, signal);
    }, options.timeoutMs);
  });

  return finished;
}

/**
 * SIGKILL a process group after its first signal was ignored.
 *
 * A process that caught SIGTERM and kept running would outlive the deadline, so
 * the follow-up is unconditional and uncatchable. It runs on a short timer
 * rather than inline, so a well-behaved child gets a chance to exit cleanly and
 * only a holdout is force-killed.
 */
function sweepGroup(group: number | undefined, signal: NodeJS.Signals): void {
  if (group === undefined) return;
  const delayMs = signal === "SIGKILL" ? 0 : 2_000;
  setTimeout(() => {
    // ESRCH — nothing left in the group — is the state this signal was meant
    // to produce, so delivery is attempted only when a target remains.
    if (signalDeliverable(-group)) process.kill(-group, "SIGKILL");
  }, delayMs).unref();
}