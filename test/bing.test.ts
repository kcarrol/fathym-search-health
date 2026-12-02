/**
 * Bing (6.4): the pull against the JSON shapes in Bing's docs (learn.microsoft.com `IWebmasterApi` samples,
 * trimmed), the key read from the environment first, and the reports reshaped onto Search Console's.
 */
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { bingDay, type BingFetch, type BingResult, httpBingFetch, periods, pullBing } from "../src/bing/pull.ts";
import { aggregate, bingReports, crawlHistory } from "../src/bing/reports.ts";
import { bingApiKey } from "../src/config.ts";
import { WatchlistSchema } from "../src/watchlist.ts";

const fixture = (name: string) => JSON.parse(Deno.readTextFileSync(new URL(`./fixtures/bing/${name}.json`, import.meta.url))).d;
const FILES: Record<string, string> = {
  GetQueryStats: "query-stats", GetPageStats: "page-stats", GetQueryPageStats: "query-page-stats", GetRankAndTrafficStats: "rank-and-traffic",
  GetCrawlIssues: "crawl-issues", GetUrlInfo: "url-info", GetFeeds: "feeds",
};
function recorded() {
  const calls: { method: string; params: Record<string, string> }[] = [];
  const get: BingFetch = (method, params) => {
    calls.push({ method, params });
    return Promise.resolve(fixture(FILES[method]));
  };
  return { get, calls };
}
const W = WatchlistSchema.parse({ Pages: ["/fai"], Brand: ["fathym"], StrikingDistance: { MinPosition: 4, MaxPosition: 20, MinImpressions: 20 } });

Deno.test("bing: /Date(ms±tz)/ is read as epoch milliseconds", () => {
  assertEquals(bingDay("/Date(1316156400000-0700)/"), "2011-09-16");
  assertEquals(bingDay("not a date"), null);
});

Deno.test("bing: the two periods end at the newest row date", () => {
  assertEquals(periods([{ Date: "2026-01-25" }, { Date: "2025-12-21" }]), { Range: { Start: "2025-12-29", End: "2026-01-25" }, PreviousRange: { Start: "2025-12-01", End: "2025-12-28" } });
  assertEquals(periods([]), { Range: null, PreviousRange: null });
});

Deno.test("bing: the pull reads every method, skips brand and site: queries for query+page, and names its sources", async () => {
  const { get, calls } = recorded();
  const r = await pullBing(get, { Site: "https://fathym.com/", Pages: W.Pages, Brand: W.Brand, QueryPageTop: 20 });
  const qp = calls.filter((c) => c.method === "GetQueryPageStats").map((c) => c.params.query);
  assertEquals(qp.sort(), ["context engineering", "what is an mcp server"]);
  assertEquals(r.Range, { Start: "2025-12-29", End: "2026-01-25" });
  assertEquals(r.UrlInfo[0].Url, "https://fathym.com/fai");
  assertEquals(r.UrlInfo[0].HttpStatus, 200);
  assertEquals(r.CrawlIssues[0].Issues, "Code4xx");
  assertEquals(r.Feeds[0].UrlCount, 120);
  assertEquals(r.AiPerformance, null);
  assert(r.Sources.Queries && r.Sources.QueryPages && r.Sources.AiPerformance.includes("no API"));
  assert(calls.every((c) => c.params.siteUrl === "https://fathym.com/"));
});

Deno.test("bing: rows are summed per key in a range, position weighted by impressions", () => {
  const rows = [
    { Key: "a", Date: "2026-01-25", Clicks: 1, Impressions: 60, AvgClickPosition: 8, AvgImpressionPosition: 8 },
    { Key: "a", Date: "2026-01-18", Clicks: 1, Impressions: 40, AvgClickPosition: 9, AvgImpressionPosition: 9 },
    { Key: "a", Date: "2025-12-01", Clicks: 9, Impressions: 900, AvgClickPosition: 1, AvgImpressionPosition: 1 },
  ];
  const [a] = aggregate(rows, { Start: "2025-12-29", End: "2026-01-25" });
  assertEquals(a.Impressions, 100);
  assertEquals(a.Position, 8.4);
  assertEquals(aggregate(rows, null), []);
});

Deno.test("bing: the reports answer from a pull, named Bing, with brand and site: queries out of cannibalisation", async () => {
  const { get } = recorded();
  const r = await pullBing(get, { Site: "https://fathym.com/", Pages: W.Pages, Brand: W.Brand });
  const R = bingReports([r], W, ["https://www.fathym.com/blog/context-engineering", "https://www.fathym.com/fai", "https://www.fathym.com/openx", "https://www.fathym.com/workbenches", "https://www.fathym.com/"]);
  assertEquals(R.Engine, "Bing");
  assertEquals(R.StrikingDistance.Queries.map((q) => q.Query), ["context engineering", "what is an mcp server"]);
  assertStringIncludes(R.StrikingDistance.Source, "Bing");
  // context-engineering page: 100 impressions previous period, 60 now: it fell, and it is in the sitemap (bare host = www).
  assertEquals(R.Falling.VsPreviousPeriod?.Pages.map((p) => p.Page), ["https://fathym.com/blog/context-engineering"]);
  assertEquals(R.Cannibalisation.Queries.map((q) => q.Query), ["context engineering", "what is an mcp server"]);
  assertStringIncludes(R.Cannibalisation.Note, "top 20");
  assertEquals(R.BrandSplit.Branded.Clicks, 10);
  assertEquals((R.AiCitations as { Available: boolean }).Available, false);
});

Deno.test("bing: crawl history lists issues new and cleared since the last kept pull", () => {
  const base = { Sources: { CrawlIssues: "GetCrawlIssues" }, UrlInfo: [] } as unknown as BingResult;
  const last = { ...base, CrawlIssues: [{ Url: "https://fathym.com/a", HttpCode: 404, Issues: "Code4xx", InLinks: 1 }] };
  const cur = { ...base, CrawlIssues: [{ Url: "https://fathym.com/b", HttpCode: 500, Issues: "Code5xx", InLinks: 1 }] };
  const h = crawlHistory([cur, last]);
  assertEquals(h.New.map((i) => i.Url), ["https://fathym.com/b"]);
  assertEquals(h.Cleared.map((i) => i.Url), ["https://fathym.com/a"]);
  assertEquals(crawlHistory([cur]).New, []);
});

Deno.test("bing: an error names the method and status, never the key", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve(Response.json({ ErrorCode: 3, Message: "ERROR!!! InvalidApiKey" }, { status: 400 }));
  try {
    const err = await assertRejects(() => httpBingFetch(() => Promise.resolve("SECRET-KEY"))("GetQueryStats", { siteUrl: "https://fathym.com/" }), Error, "GetQueryStats answered 400");
    assert(!String(err).includes("SECRET-KEY"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("bing key: the environment first, then the file, else an error naming the README", async () => {
  const dir = await Deno.makeTempDir({ prefix: "search-health-bing-" });
  const saved = ["BING_WEBMASTER_API_KEY", "BING_WEBMASTER_ENV_FILE"].map((k) => [k, Deno.env.get(k)] as const);
  try {
    Deno.env.set("BING_WEBMASTER_ENV_FILE", `${dir}/bing.env`);
    Deno.env.delete("BING_WEBMASTER_API_KEY");
    await assertRejects(() => bingApiKey(), Error, "Bing Webmaster access");
    await Deno.writeTextFile(`${dir}/bing.env`, "BING_WEBMASTER_API_KEY=from-file\n");
    assertEquals(await bingApiKey(), "from-file");
    Deno.env.set("BING_WEBMASTER_API_KEY", "from-env");
    assertEquals(await bingApiKey(), "from-env");
  } finally {
    for (const [k, v] of saved) v === undefined ? Deno.env.delete(k) : Deno.env.set(k, v);
  }
});

Deno.test("bing: a kept pull reaches report-current, the export and the Web page", async () => {
  const { current, exportToDevSpace } = await import("../src/report/report.ts");
  const { handler } = await import("../src/web.ts");
  const data = await Deno.makeTempDir({ prefix: "search-health-bing-report-" });
  const dev = await Deno.makeTempDir({ prefix: "search-health-bing-dev-" });
  const { get } = recorded();
  const r = await pullBing(get, { Site: "https://fathym.com/", Pages: W.Pages, Brand: W.Brand });
  await Deno.mkdir(`${data}/snapshots`, { recursive: true });
  await Deno.writeTextFile(`${data}/snapshots/20261202T120000000-bing.json`, JSON.stringify({ Timestamp: Date.parse("2026-12-02T12:00:00Z"), Kind: "bing", Results: r }));
  const cur = await current(data, W) as { bing: { Reports: { Engine: string }; Rows: { Queries: number } } };
  assertEquals(cur.bing.Reports.Engine, "Bing");
  assertEquals(cur.bing.Rows.Queries, 6);
  const out = await exportToDevSpace(data, dev);
  assert(out.Written.some((w) => w.endsWith("raw/bing.json")));
  const md = await Deno.readTextFile(`${dev}/research/fathym-marketing/site-health/2026-12-02/README.md`);
  assertStringIncludes(md, "## Bing");
  assertStringIncludes(md, "AI Performance");
  const saved = Deno.env.get("SEARCH_HEALTH_DATA");
  Deno.env.set("SEARCH_HEALTH_DATA", data);
  try {
    const html = await (await handler(new Request("http://x/"))).text();
    assertStringIncludes(html, "<h2>Bing");
    assertStringIncludes(html, "Crawl history");
  } finally {
    saved === undefined ? Deno.env.delete("SEARCH_HEALTH_DATA") : Deno.env.set("SEARCH_HEALTH_DATA", saved);
  }
});

const csv = (name: string) => new URL(`./fixtures/bing/${name}`, import.meta.url).pathname;

Deno.test("bing ai: Bing's quoted CSV with a BOM, and its US dates", async () => {
  const { parseCsv, usDay } = await import("../src/bing/ai.ts");
  assertEquals(parseCsv('﻿"Page","Citations"\r\n"https://x.test/a, b","4"\r\n'), [{ Page: "https://x.test/a, b", Citations: "4" }]);
  assertEquals(usDay("10/7/2026 12:00:00 AM"), "2026-10-07");
});

Deno.test("bing ai: the three downloads are told apart by header; an unknown one is refused", async () => {
  const { readAiExports } = await import("../src/bing/ai.ts");
  const ai = await readAiExports([csv("ai-overview.csv"), csv("ai-pages.csv"), csv("ai-queries.csv")]);
  assertEquals(ai.Daily?.map((d) => d.Citations), [8, 0, 45]);
  assertEquals(ai.Daily?.[2].Date, "2026-11-28");
  assertEquals(ai.Pages?.[0], { Page: "https://www.fathym.com/blog/context-engineering", Citations: 40 });
  assertEquals(ai.Queries?.[0].CitationShare, 12.5);
  assertEquals(ai.Files.map((f) => f.Kind), ["Daily", "Pages", "Queries"]);
  await assertRejects(() => readAiExports([csv("not-ai.csv")]), Error, "not a known AI Performance export");
});

Deno.test("bing ai: citations report the trend, mark old URLs, and list pages that rank but are never cited", async () => {
  const { get } = recorded();
  const r = await pullBing(get, { Site: "https://fathym.com/", Pages: W.Pages, Brand: W.Brand, AiExports: [csv("ai-overview.csv"), csv("ai-pages.csv")] });
  assertStringIncludes(r.Sources.AiPerformance, "downloaded CSVs");
  const R = bingReports([r], W, ["https://www.fathym.com/blog/context-engineering", "https://www.fathym.com/fai", "https://www.fathym.com/openx"], [{ Page: "https://www.fathym.com/openx", Impressions: 500 }]);
  const ai = R.AiCitations;
  assert(ai.Available);
  assertEquals(ai.Daily, { Range: { Start: "2026-11-26", End: "2026-11-28" }, Total: 53, Last7: 53, Previous7: 0, DaysWithCitations: 2, Days: 3 });
  assertEquals(ai.Pages?.map((p) => p.InSitemap), [true, false]);
  assertEquals(ai.Queries, null);
  assertEquals(ai.RankingNotCited.map((p) => `${p.Engine} ${p.Page}`), ["Google https://www.fathym.com/openx", "Bing https://fathym.com/fai"]);
});

Deno.test("bing: a pull with no rows has no range, and its reports say nothing qualified rather than throwing", async () => {
  const empty: BingFetch = (method) => Promise.resolve(method === "GetUrlInfo" ? undefined : []);
  const r = await pullBing(empty, { Site: "https://fathym.com/", Pages: ["/fai"], Brand: ["fathym"] });
  assertEquals([r.Range, r.PreviousRange], [null, null]);
  assertEquals(r.QueryPages, []);
  const R = bingReports([r], W);
  assertEquals(R.StrikingDistance.Queries, []);
  assertEquals(R.Falling.VsPreviousPeriod, null);
  assertEquals(R.BrandSplit.Branded.Queries, 0);
});

Deno.test("bing: GetUrlInfo failing for one page is kept as that page's error, not a failed pull", async () => {
  const { get } = recorded();
  const flaky: BingFetch = (method, params) => method === "GetUrlInfo" ? Promise.reject(new Error("Bing Webmaster GetUrlInfo answered 500: {}")) : get(method, params);
  const r = await pullBing(flaky, { Site: "https://fathym.com/", Pages: ["/fai"] });
  assertStringIncludes(r.UrlInfo[0].Error ?? "", "500");
});

Deno.test("bing ai: only a pages download gives citations by page and no daily trend", async () => {
  const { get } = recorded();
  const r = await pullBing(get, { Site: "https://fathym.com/", AiExports: [csv("ai-pages.csv")] });
  const ai = bingReports([r], W).AiCitations;
  assert(ai.Available);
  assertEquals(ai.Daily, null);
  assertEquals(ai.Pages?.length, 2);
  assertEquals(ai.Pages?.[0].InSitemap, null); // no site check kept: listed status unknown, not false
});
