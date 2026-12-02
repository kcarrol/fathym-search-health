/**
 * Long pulls start and return (6.4.2, `DESIGN.md` "Long pulls"). A full keyword pull takes about 3.5 minutes,
 * longer than an MCP client waits for a tool call; Claude Code reported it failed while the server saved and was
 * charged for it (dev-space#143 comment 7322531617). So a pull is started, the call answers at once, and a marker
 * in the data folder says it is running until it ends. A second start while one runs is refused, never charged.
 */
import { join } from "@std/path";
import type { Kind } from "./vault/SnapshotVault.ts";

/** A marker older than this is a pull that died with its process; it no longer blocks a start. */
export const STALE_MS = 15 * 60_000;

/** What a started pull answers with. */
export interface Started {
  Status: "started";
  Kind: Kind;
  StartedAt: string;
  ResultWillLandAt: string;
  CheckWith: "report-current";
  Note: string;
}

const dirOf = (dataDir: string) => join(dataDir, "running");
const markerOf = (dataDir: string, kind: Kind) => join(dirOf(dataDir), `${kind}.json`);
const failedOf = (dataDir: string, kind: Kind) => join(dirOf(dataDir), `${kind}.failed.json`);

const readJson = async <T>(path: string): Promise<T | null> => {
  try {
    return JSON.parse(await Deno.readTextFile(path)) as T;
  } catch {
    return null;
  }
};
const remove = (path: string) => Deno.remove(path).catch(() => {});

/** Pulls started by this process, so two calls arriving together can't both pass the marker check. */
const inFlight = new Set<string>();

/**
 * Whether a kind is running now (a fresh marker) and how its last pull failed, if it did.
 *
 * @returns `Running` is null when no fresh marker exists; `LastFailure` is null when the last pull didn't fail
 */
export async function runState(dataDir: string, kind: Kind): Promise<{ Running: { StartedAt: string } | null; LastFailure: { FailedAt: string; Error: string } | null }> {
  const m = await readJson<{ StartedAt: string }>(markerOf(dataDir, kind));
  const fresh = m && Date.now() - Date.parse(m.StartedAt) < STALE_MS ? { StartedAt: m.StartedAt } : null;
  return { Running: fresh, LastFailure: await readJson(failedOf(dataDir, kind)) };
}

/**
 * Runs `run` as the one pull of `kind`. Without `Wait`, answers at once with {@link Started} and lets the pull
 * finish inside the running server; with `Wait`, answers with its result, as before.
 *
 * @throws {Error} when a pull of this kind is already running (nothing is run or charged)
 * @example
 * ```ts
 * const r = await background(dataDir(), "keywords", () => pullAndKeep());
 * // { Status: "started", CheckWith: "report-current", ... }
 * ```
 */
export async function background<T>(dataDir: string, kind: Kind, run: () => Promise<T>, opts: { Wait?: boolean } = {}): Promise<T | Started> {
  const key = `${dataDir}\0${kind}`;
  const refuse = (since: string) =>
    new Error(`A ${kind} pull has been running since ${since}; it was not started again and nothing was charged. Its result will appear in report-current when it lands.`);
  // Checked and claimed before any await, so two calls arriving together can't both pass.
  if (inFlight.has(key)) throw refuse((await runState(dataDir, kind)).Running?.StartedAt ?? "a moment ago");
  inFlight.add(key);
  const { Running } = await runState(dataDir, kind);
  if (Running) {
    inFlight.delete(key);
    throw refuse(Running.StartedAt);
  }
  await Deno.mkdir(dirOf(dataDir), { recursive: true });
  const StartedAt = new Date().toISOString();
  await Deno.writeTextFile(markerOf(dataDir, kind), JSON.stringify({ StartedAt, Pid: Deno.pid }));
  await remove(failedOf(dataDir, kind));

  const done = (async () => {
    try {
      return await run();
    } catch (e) {
      await Deno.writeTextFile(failedOf(dataDir, kind), JSON.stringify({ FailedAt: new Date().toISOString(), Error: e instanceof Error ? e.message : String(e) }));
      throw e;
    } finally {
      await remove(markerOf(dataDir, kind));
      inFlight.delete(key);
    }
  })();

  if (opts.Wait) return await done;
  done.catch(() => {}); // recorded in the failed marker; report-current shows it
  return {
    Status: "started", Kind: kind, StartedAt,
    ResultWillLandAt: join(dataDir, "snapshots", `<time>-${kind}.json`),
    CheckWith: "report-current",
    Note: `Started; it carries on in the workbench. Don't start it again: call report-current to see it running, then its result (or why it failed).`,
  };
}
