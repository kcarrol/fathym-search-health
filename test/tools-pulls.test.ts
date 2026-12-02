/**
 * The pull tools end to end in-process (6.4 finalize): `keywords-pull` and `bing-pull` through the workbench, a
 * started pull shown as Running in report-current, a refused second start, and a background failure shown as
 * LastFailure. Recorded responses only; nothing paid is called.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { initWorkbenchTelemetry, Workbench, WorkbenchRunner } from "@fathym/fai/workbenches";
import { tools } from "../src/tools.ts";
import { DataForSeo } from "../src/keywords/dataforseo.ts";
import { WatchlistSchema } from "../src/watchlist.ts";
import type { BingFetch } from "../src/bing/pull.ts";
import { current } from "../src/report/report.ts";

initWorkbenchTelemetry();

const dfs = (name: string) => JSON.parse(Deno.readTextFileSync(new URL(`./fixtures/dataforseo/${name}`, import.meta.url)));
const bingFile = (name: string) => JSON.parse(Deno.readTextFileSync(new URL(`./fixtures/bing/${name}.json`, import.meta.url))).d;
const W = WatchlistSchema.parse({ Seeds: ["context engineering"], RankedLimit: 10, IdeasPerSeed: 50, AdsVolume: false, SerpTop: 1, Pages: ["/fai"] });

/** A DataForSEO stub whose first call waits for `release`, so a pull can be caught while it runs. */
function slowDataForSeo(fail = false) {
  let release!: () => void;
  const gate = new Promise<void>((r) => release = r);
  const api = new DataForSeo(async (endpoint) => {
    await gate;
    if (fail) throw new Error("DataForSEO said 40200 Payment Required");
    if (endpoint.includes("user_data")) return dfs("user-data.json");
    if (endpoint.includes("ranked_keywords")) return dfs("ranked-keywords.json");
    if (endpoint.includes("keyword_suggestions")) return dfs("keyword-suggestions.json");
    if (endpoint.includes("serp")) return dfs("serp.json");
    throw new Error(`unexpected ${endpoint}`);
  });
  return { api, release };
}

const settle = async (data: string, kind: "keywords" | "bing") => {
  for (let i = 0; i < 200; i++) {
    const r = await current(data, W) as Record<string, { LastRun: string | null; Running?: unknown; LastFailure?: unknown }>;
    if (!r[kind].Running) return r[kind];
    await new Promise((res) => setTimeout(res, 10));
  }
  throw new Error("pull never settled");
};

Deno.test({ name: "tools: keywords-pull starts and returns, shows Running, refuses a second start, then lands", sanitizeResources: false, sanitizeOps: false }, async () => {
  const data = await Deno.makeTempDir({ prefix: "search-health-tools-" });
  const { api, release } = slowDataForSeo();
  const bench = await WorkbenchRunner(Workbench("t", "t").Tools(tools({ DataDir: () => data, DataForSeo: api, Watchlist: () => Promise.resolve(W) }))).Open();
  try {
    const started = await bench.Tools.Keywords.Pull({}) as { Status: string };
    assertEquals(started.Status, "started");
    assert(((await current(data, W)) as { keywords: { Running?: { StartedAt: string } } }).keywords.Running?.StartedAt);
    await assertRejects(() => bench.Tools.Keywords.Pull({}) as Promise<unknown>, Error, "not started again");
    const dry = await bench.Tools.Keywords.Pull({ DryRun: true }) as { EstimatedCost: number };
    assert(dry.EstimatedCost > 0);
    release();
    const landed = await settle(data, "keywords");
    assert(landed.LastRun);
    assertEquals(landed.LastFailure, undefined);
  } finally {
    await bench.Close?.();
  }
});

Deno.test({ name: "tools: a keyword pull that fails in the background shows LastFailure in report-current", sanitizeResources: false, sanitizeOps: false }, async () => {
  const data = await Deno.makeTempDir({ prefix: "search-health-tools-" });
  const { api, release } = slowDataForSeo(true);
  const bench = await WorkbenchRunner(Workbench("t", "t").Tools(tools({ DataDir: () => data, DataForSeo: api, Watchlist: () => Promise.resolve(W) }))).Open();
  try {
    await bench.Tools.Keywords.Pull({});
    release();
    const r = await settle(data, "keywords") as { LastRun: null; LastFailure?: { Error: string } };
    assertEquals(r.LastRun, null);
    assert(r.LastFailure?.Error.includes("Payment Required"));
  } finally {
    await bench.Close?.();
  }
});

Deno.test({ name: "tools: keywords-pull with Wait answers with the result", sanitizeResources: false, sanitizeOps: false }, async () => {
  const data = await Deno.makeTempDir({ prefix: "search-health-tools-" });
  const { api, release } = slowDataForSeo();
  release();
  const bench = await WorkbenchRunner(Workbench("t", "t").Tools(tools({ DataDir: () => data, DataForSeo: api, Watchlist: () => Promise.resolve(W) }))).Open();
  try {
    const r = await bench.Tools.Keywords.Pull({ Wait: true }) as { LastRun: string; WriteNext: unknown[]; BalanceNote: string };
    assert(r.LastRun);
    assert(r.BalanceNote.includes("not now"));
  } finally {
    await bench.Close?.();
  }
});

Deno.test({ name: "tools: bing-pull keeps a snapshot and answers with the Bing reports", sanitizeResources: false, sanitizeOps: false }, async () => {
  const data = await Deno.makeTempDir({ prefix: "search-health-tools-" });
  const FILES: Record<string, string> = { GetQueryStats: "query-stats", GetPageStats: "page-stats", GetQueryPageStats: "query-page-stats", GetRankAndTrafficStats: "rank-and-traffic", GetCrawlIssues: "crawl-issues", GetUrlInfo: "url-info", GetFeeds: "feeds" };
  const bing: BingFetch = (method) => Promise.resolve(bingFile(FILES[method]));
  const bench = await WorkbenchRunner(Workbench("t", "t").Tools(tools({ DataDir: () => data, Bing: bing, Watchlist: () => Promise.resolve(W) }))).Open();
  try {
    const r = await bench.Tools.Bing.Pull({}) as { LastRun: string; Reports: { Engine: string; AiCitations: { Available: boolean } } };
    assert(r.LastRun);
    assertEquals(r.Reports.Engine, "Bing");
    assertEquals(r.Reports.AiCitations.Available, false);
    const hist = await bench.Tools.Report.History({ Kind: "bing" }) as unknown[];
    assertEquals(hist.length, 1);
  } finally {
    await bench.Close?.();
  }
});
