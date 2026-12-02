/**
 * Long pulls start and return (6.4.2, QA row 36): a full keyword pull outlasted Claude Code's 60 s tool timeout
 * and was charged while reported failed. A started pull answers at once, a second start is refused, and the
 * marker never outlives the pull.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { background, runState } from "../src/jobs.ts";

const tmp = () => Deno.makeTempDir({ prefix: "search-health-jobs-" });
const exists = (p: string) => Deno.stat(p).then(() => true, () => false);

Deno.test("jobs: a started pull answers at once, and the result lands later", async () => {
  const dir = await tmp();
  let finish!: (v: string) => void;
  const work = new Promise<string>((r) => finish = r);
  const started = await background(dir, "keywords", () => work) as { Status: string; CheckWith: string; ResultWillLandAt: string };
  assertEquals(started.Status, "started");
  assertEquals(started.CheckWith, "report-current");
  assert(started.ResultWillLandAt.includes("snapshots"));
  assert((await runState(dir, "keywords")).Running);
  finish("done");
  await work;
  await new Promise((r) => setTimeout(r, 20));
  assertEquals((await runState(dir, "keywords")).Running, null);
});

Deno.test("jobs: a second start while one runs is refused, and nothing is run twice", async () => {
  const dir = await tmp();
  let runs = 0;
  let finish!: () => void;
  const work = () => (runs++, new Promise<void>((r) => finish = r));
  await background(dir, "keywords", work);
  await assertRejects(() => background(dir, "keywords", work), Error, "not started again");
  assertEquals(runs, 1);
  finish();
});

Deno.test("jobs: a marker older than the stale limit does not block a new start", async () => {
  const dir = await tmp();
  await Deno.mkdir(join(dir, "running"), { recursive: true });
  await Deno.writeTextFile(join(dir, "running", "keywords.json"), JSON.stringify({ StartedAt: new Date(Date.now() - 16 * 60_000).toISOString() }));
  const r = await background(dir, "keywords", () => Promise.resolve(1), { Wait: true });
  assertEquals(r, 1);
});

Deno.test("jobs: a failed pull clears its marker and is reported, then cleared by the next start", async () => {
  const dir = await tmp();
  await assertRejects(() => background(dir, "searchconsole", () => Promise.reject(new Error("Google said no")), { Wait: true }), Error, "Google said no");
  assert(!(await exists(join(dir, "running", "searchconsole.json"))));
  const state = await runState(dir, "searchconsole");
  assertEquals(state.Running, null);
  assert(state.LastFailure?.Error.includes("Google said no"));
  await background(dir, "searchconsole", () => Promise.resolve(1), { Wait: true });
  assertEquals((await runState(dir, "searchconsole")).LastFailure, null);
});

Deno.test("jobs: a background failure does not throw into the caller", async () => {
  const dir = await tmp();
  const started = await background(dir, "keywords", () => Promise.reject(new Error("boom"))) as { Status: string };
  assertEquals(started.Status, "started");
  await new Promise((r) => setTimeout(r, 20));
  assert((await runState(dir, "keywords")).LastFailure?.Error.includes("boom"));
});

Deno.test("jobs: Wait answers with the result, as before", async () => {
  const dir = await tmp();
  assertEquals(await background(dir, "keywords", () => Promise.resolve({ Rows: 3 }), { Wait: true }), { Rows: 3 });
});

Deno.test("jobs: two starts arriving together run once", async () => {
  const dir = await tmp();
  let runs = 0;
  let finish!: () => void;
  const work = () => (runs++, new Promise<void>((r) => finish = r));
  const results = await Promise.allSettled([background(dir, "keywords", work), background(dir, "keywords", work)]);
  assertEquals(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assertEquals(runs, 1);
  finish();
});
