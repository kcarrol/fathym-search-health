/**
 * The Bing reports (6.4.5, `DESIGN.md` "What Bing answers"). Bing's weekly rows are summed over this period and
 * the previous one and reshaped into the rows Search Console's reports read, so the same functions answer
 * (striking distance, falling, low CTR, cannibalisation, branded split). Bing has no URL Inspection, so its
 * indexing history is crawl history. Every report names its engine; ⛔ Bing and Google are never summed.
 */
import type { GscResult } from "../gsc/pull.ts";
import { brandSplit, cannibalisation, falling, lowCtr, strikingDistance } from "../gsc/reports.ts";
import type { Watchlist } from "../watchlist.ts";
import type { BingResult, BingStat } from "./pull.ts";

type Settings = Pick<Watchlist, "Brand" | "StrikingDistance" | "LowCtrRatio">;
type Range = { Start: string; End: string };
type Agg = { Clicks: number; Impressions: number; Ctr: number; Position: number };

const inRange = (r: { Date: string }, range: Range) => r.Date >= range.Start && r.Date <= range.End;

/** Sums rows per key in a range; position is Bing's average impression position, weighted by impressions. */
export function aggregate(rows: BingStat[], range: Range | null): (Agg & { Key: string })[] {
  if (!range) return [];
  const by = new Map<string, { Clicks: number; Impressions: number; PosWeight: number }>();
  for (const r of rows) {
    if (!inRange(r, range)) continue;
    const a = by.get(r.Key) ?? { Clicks: 0, Impressions: 0, PosWeight: 0 };
    a.Clicks += r.Clicks;
    a.Impressions += r.Impressions;
    a.PosWeight += (r.AvgImpressionPosition > 0 ? r.AvgImpressionPosition : 0) * r.Impressions;
    by.set(r.Key, a);
  }
  return [...by].map(([Key, a]) => ({
    Key, Clicks: a.Clicks, Impressions: a.Impressions,
    Ctr: a.Impressions ? a.Clicks / a.Impressions : 0,
    Position: a.Impressions ? a.PosWeight / a.Impressions : 0,
  })).sort((x, y) => y.Clicks - x.Clicks || y.Impressions - x.Impressions);
}

/** A Bing pull in the shape Search Console's reports read. */
export function toReportShape(b: BingResult): GscResult {
  const range = b.Range ?? { Start: "", End: "" };
  const queries = (rows: BingStat[], r: Range | null) => aggregate(rows, r).map(({ Key, ...a }) => ({ Query: Key, ...a }));
  const pages = (rows: BingStat[], r: Range | null) => aggregate(rows, r).map(({ Key, ...a }) => ({ Page: Key, ...a }));
  const total = (rows: { Clicks: number; Impressions: number }[]) => rows.reduce((t, r) => ({ Clicks: t.Clicks + r.Clicks, Impressions: t.Impressions + r.Impressions }), { Clicks: 0, Impressions: 0 });
  const curPages = pages(b.Pages, b.Range);
  const prevPages = pages(b.Pages, b.PreviousRange);
  const qp = [...new Set(b.QueryPages.map((r) => r.Query))].flatMap((Query) =>
    aggregate(b.QueryPages.filter((r) => r.Query === Query), b.Range).map(({ Key, ...a }) => ({ Query, Page: Key, ...a }))
  );
  return {
    Property: b.Site, PulledAt: b.PulledAt, Range: range, Totals: total(curPages),
    Queries: queries(b.Queries, b.Range), Pages: curPages, QueryPages: qp,
    Previous: b.PreviousRange ? { Range: b.PreviousRange, Totals: total(prevPages), Queries: queries(b.Queries, b.PreviousRange), Pages: prevPages } : undefined,
    Sitemaps: [], Inspected: [], NextInspectFrom: 0,
    Sources: { Queries: `Bing ${b.Sources.Queries}`, Pages: `Bing ${b.Sources.Pages}`, QueryPages: `Bing ${b.Sources.QueryPages}`, Previous: `Bing ${b.Sources.Queries} and ${b.Sources.Pages}, the previous ${daysOf(range)} days` },
  };
}

const daysOf = (r: Range) => (r.Start ? Math.round((Date.parse(r.End) - Date.parse(r.Start)) / 86_400_000) + 1 : 0);

/** Crawl issues that appeared or cleared between the two newest kept pulls: Bing's stand-in for indexing history. */
export function crawlHistory(pulls: BingResult[]) {
  const [cur, last] = pulls;
  const key = (i: BingResult["CrawlIssues"][number]) => `${i.Url} ${i.Issues}`;
  const before = new Set((last?.CrawlIssues ?? []).map(key));
  const now = new Set(cur.CrawlIssues.map(key));
  return {
    Source: `Bing ${cur.Sources.CrawlIssues}, across kept pulls`,
    PullsRead: Math.min(pulls.length, 2),
    Current: cur.CrawlIssues,
    New: last ? cur.CrawlIssues.filter((i) => !before.has(key(i))) : [],
    Cleared: last ? last.CrawlIssues.filter((i) => !now.has(key(i))) : [],
    UrlInfo: cur.UrlInfo,
  };
}

const norm = (u: string) => u.replace("://www.", "://").replace(/\/$/, "");

/**
 * Citations of our pages in Copilot and Bing's AI summaries, from Bing's AI Performance downloads: the daily
 * trend, the cited pages (each marked if it is outside the sitemap: an old URL still being cited), grounding
 * queries when Bing has them, and the pages that get search impressions in either engine but are never cited.
 * Citations are not clicks or traffic, and Bing calls the data "a sample of overall activity".
 */
export function aiCitations(b: BingResult, sitemap?: Set<string>, ranking: { Page: string; Impressions: number; Engine: string }[] = []) {
  const ai = b.AiPerformance;
  if (!ai) {
    return { Available: false as const, Source: b.Sources.AiPerformance, Note: "No AI Performance downloads were read. Bing has no API for them: download them in Bing Webmaster Tools → AI Performance (the overview chart, and List By → Pages / Grounding Queries) and pass the files to bing-pull." };
  }
  const listed = sitemap ? new Set([...sitemap].map(norm)) : undefined;
  const cited = new Set((ai.Pages ?? []).map((p) => norm(p.Page)));
  const daily = ai.Daily ?? [];
  const sum = (rows: typeof daily) => rows.reduce((n, r) => n + r.Citations, 0);
  const notCited = new Map<string, { Page: string; Impressions: number; Engine: string }>();
  for (const r of ranking) if (!cited.has(norm(r.Page)) && (!listed || listed.has(norm(r.Page)))) {
    const k = norm(r.Page);
    if (!notCited.has(k) || notCited.get(k)!.Impressions < r.Impressions) notCited.set(k, r);
  }
  return {
    Available: true as const,
    Source: b.Sources.AiPerformance,
    Files: ai.Files,
    Daily: daily.length
      ? { Range: { Start: daily[0].Date, End: daily[daily.length - 1].Date }, Total: sum(daily), Last7: sum(daily.slice(-7)), Previous7: sum(daily.slice(-14, -7)), DaysWithCitations: daily.filter((d) => d.Citations > 0).length, Days: daily.length }
      : null,
    Pages: ai.Pages ? ai.Pages.map((p) => ({ ...p, InSitemap: listed ? listed.has(norm(p.Page)) : null })) : null,
    Queries: ai.Queries,
    RankingNotCited: [...notCited.values()].sort((x, y) => y.Impressions - x.Impressions).slice(0, 15),
    Note: "Citations, not clicks or traffic; Bing: \"a sample of overall activity\". The pages download states no date range. The daily and pages totals come from separate downloads and need not match.",
  };
}

/**
 * All the Bing reports, for `report-current`. `pulls` is newest first. `sitemapUrls` is the latest site check's
 * sitemap; Bing may report pages on the bare host where the sitemap lists www, so both forms count as listed.
 * `gscPages` (the latest Search Console pages) feed AI citations' pages that rank but are never cited.
 */
export function bingReports(pulls: BingResult[], s: Settings, sitemapUrls?: string[], gscPages?: { Page: string; Impressions: number }[]) {
  const [cur, last] = pulls;
  const shape = toReportShape(cur);
  const sitemap = sitemapUrls ? new Set(sitemapUrls.flatMap((u) => [u, u.replace("://www.", "://")])) : undefined;
  const cannib = cannibalisation(shape, s, sitemap);
  return {
    Engine: "Bing" as const,
    Range: cur.Range, PreviousRange: cur.PreviousRange,
    StrikingDistance: strikingDistance(shape, s),
    Falling: falling(shape, last ? toReportShape(last) : undefined, sitemap),
    LowCtr: lowCtr(shape, s),
    Cannibalisation: { ...cannib, Note: `${cannib.Note} Bing: read for the top ${cur.QueryPageTop} non-brand queries only (one call each).` },
    BrandSplit: brandSplit(shape, s),
    CrawlHistory: crawlHistory(pulls),
    AiCitations: aiCitations(cur, sitemap, [
      ...shape.Pages.map((p) => ({ Page: p.Page, Impressions: p.Impressions, Engine: "Bing" })),
      ...(gscPages ?? []).map((p) => ({ Page: p.Page, Impressions: p.Impressions, Engine: "Google" })),
    ]),
  };
}
