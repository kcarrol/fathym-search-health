/**
 * Bing.Pull: fathym.com as Bing sees it (6.4, `DESIGN.md` "What Bing answers"). The Bing Webmaster JSON API, read
 * only: query and page stats, query+page stats for the top queries (cannibalisation), daily traffic across Bing's
 * verticals, crawl issues, URL info for the watch list's pages, and the sitemaps Bing read. Every figure keeps the
 * method it came from. Bing dates its stats weekly with no stated window, so the ranges are read from the rows.
 */
import { mentions } from "../opportunities/scan.ts";
import { type AiPerformance, readAiExports } from "./ai.ts";

/** Calls one JSON method and returns its `d`. */
export type BingFetch = (method: string, params: Record<string, string>) => Promise<unknown>;

const BASE = "https://ssl.bing.com/webmaster/api.svc/json";

/**
 * The real transport. The key goes in the `apikey` query parameter, as Bing's docs say; ⛔ an error never
 * carries the URL, so the key can't reach a log or an answer.
 */
export function httpBingFetch(apiKey: () => Promise<string>): BingFetch {
  return async (method, params) => {
    const qs = new URLSearchParams({ ...params, apikey: await apiKey() });
    const res = await fetch(`${BASE}/${method}?${qs}`, { signal: AbortSignal.timeout(60_000) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Bing Webmaster ${method} answered ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
    return (body as { d?: unknown }).d;
  };
}

/** `"/Date(1316156400000-0700)/"` to `2011-09-16`: the first number is epoch milliseconds. */
export function bingDay(value: unknown): string | null {
  const m = /\/Date\((-?\d+)([+-]\d{4})?\)\//.exec(String(value ?? ""));
  return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : null;
}

const iso = (value: unknown): string | null => {
  const m = /\/Date\((-?\d+)([+-]\d{4})?\)\//.exec(String(value ?? ""));
  return m ? new Date(Number(m[1])).toISOString() : null;
};

/** One weekly stats row, as Bing returns it for a query, a page, or a page for one query. */
export interface BingStat { Key: string; Date: string; Clicks: number; Impressions: number; AvgClickPosition: number; AvgImpressionPosition: number }

interface RawStat { Query?: string; query?: string; Page?: string; Date?: string; Clicks?: number; Impressions?: number; AvgClickPosition?: number; AvgImpressionPosition?: number }

/** Bing's samples put the page URL in `Query` for page stats; a `Page` field is read first if present. */
function stats(d: unknown): BingStat[] {
  return ((d as RawStat[] | undefined) ?? []).flatMap((r) => {
    const Date = bingDay(r.Date);
    const Key = r.Page ?? r.Query ?? r.query;
    return Date && Key ? [{ Key, Date, Clicks: r.Clicks ?? 0, Impressions: r.Impressions ?? 0, AvgClickPosition: r.AvgClickPosition ?? -1, AvgImpressionPosition: r.AvgImpressionPosition ?? -1 }] : [];
  });
}

/** What one Bing pull reads, for which site. */
export interface BingOptions {
  /** The site as verified in Bing, e.g. `https://fathym.com/`. */
  Site: string;
  /** Watch-list page paths, read with GetUrlInfo. */
  Pages?: string[];
  /** Brand terms: brand queries are left out of the query+page calls, as in cannibalisation. */
  Brand?: string[];
  /** How many top non-brand queries get a query+page call (one call each). */
  QueryPageTop?: number;
  /** Days in "this period"; the previous period is the same length before it. */
  Days?: number;
  /** AI Performance CSVs downloaded from Bing Webmaster Tools (there is no API for them). */
  AiExports?: string[];
}

/** One Bing pull as kept in the vault: Bing's rows with their dates, and the method each came from. */
export interface BingResult {
  Site: string;
  PulledAt: string;
  /** This period and the one before, ending at the newest row date Bing returned. */
  Range: { Start: string; End: string } | null;
  PreviousRange: { Start: string; End: string } | null;
  Queries: BingStat[];
  Pages: BingStat[];
  /** Pages per query, for the top `QueryPageTop` non-brand queries of this period. */
  QueryPages: (BingStat & { Query: string })[];
  QueryPageTop: number;
  Traffic: { Date: string; Clicks: number; Impressions: number }[];
  CrawlIssues: { Url: string; HttpCode: number; Issues: string; InLinks: number }[];
  UrlInfo: { Url: string; HttpStatus?: number; LastCrawled?: string | null; Discovered?: string | null; IsPage?: boolean; Error?: string }[];
  Feeds: { Url: string; Type?: string; Status?: string; LastCrawled?: string | null; UrlCount?: number }[];
  /** AI Performance has no API method (DESIGN.md): read from Bing's CSV exports when given, else null. */
  AiPerformance: AiPerformance | null;
  Sources: Record<string, string>;
}

const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

/** The two periods, ending at the newest row date; null when Bing returned no dated rows. */
export function periods(rows: { Date: string }[], days = 28) {
  const end = rows.reduce((m, r) => (r.Date > m ? r.Date : m), "");
  if (!end) return { Range: null, PreviousRange: null };
  const start = addDays(end, -(days - 1));
  return { Range: { Start: start, End: end }, PreviousRange: { Start: addDays(start, -days), End: addDays(start, -1) } };
}

/**
 * Pulls fathym.com from Bing Webmaster Tools. Five calls run together; then one GetQueryPageStats per top
 * non-brand query, and one GetUrlInfo per watch-list page (a page that fails keeps its error, the pull goes on).
 *
 * @param get - the transport; {@link httpBingFetch} with the key, or a stub in tests
 * @returns the pull, with `Range` and `PreviousRange` read from the newest row date
 * @throws {Error} when one of the five site-wide calls fails (e.g. "answered 400: … InvalidApiKey")
 */
export async function pullBing(get: BingFetch, o: BingOptions): Promise<BingResult> {
  const siteUrl = o.Site;
  const PulledAt = new Date().toISOString();
  const [q, p, t, c, f] = await Promise.all([
    get("GetQueryStats", { siteUrl }),
    get("GetPageStats", { siteUrl }),
    get("GetRankAndTrafficStats", { siteUrl }),
    get("GetCrawlIssues", { siteUrl }),
    get("GetFeeds", { siteUrl }),
  ]);
  const Queries = stats(q);
  const Pages = stats(p);
  const { Range, PreviousRange } = periods([...Queries, ...Pages], o.Days);

  // The top non-brand queries of this period, by impressions, each with its pages (one call per query).
  const top = o.QueryPageTop ?? 20;
  const imp = new Map<string, number>();
  for (const r of Queries) {
    if (!Range || r.Date < Range.Start || /^site:/i.test(r.Key) || mentions(r.Key, o.Brand ?? []).length) continue;
    imp.set(r.Key, (imp.get(r.Key) ?? 0) + r.Impressions);
  }
  const topQueries = [...imp].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k]) => k);
  const QueryPages = (await Promise.all(topQueries.map(async (query) => stats(await get("GetQueryPageStats", { siteUrl, query })).map((r) => ({ ...r, Query: query }))))).flat();

  const origin = new URL(siteUrl).origin;
  const UrlInfo = await Promise.all((o.Pages ?? []).map(async (path) => {
    const url = new URL(path, origin).toString();
    try {
      const d = (await get("GetUrlInfo", { siteUrl, url })) as Record<string, unknown> | undefined;
      // Bing answers HttpStatus 0 for pages it has crawled (seen 2026-12-02): read as not given.
      return { Url: url, HttpStatus: (d?.HttpStatus as number | undefined) || undefined, LastCrawled: iso(d?.LastCrawledDate), Discovered: iso(d?.DiscoveryDate), IsPage: d?.IsPage as boolean | undefined };
    } catch (e) {
      return { Url: url, Error: e instanceof Error ? e.message : String(e) };
    }
  }));

  return {
    Site: siteUrl, PulledAt, Range, PreviousRange, Queries, Pages, QueryPages, QueryPageTop: top,
    Traffic: ((t as { Date?: string; Clicks?: number; Impressions?: number }[] | undefined) ?? []).flatMap((r) => {
      const Date = bingDay(r.Date);
      return Date ? [{ Date, Clicks: r.Clicks ?? 0, Impressions: r.Impressions ?? 0 }] : [];
    }),
    CrawlIssues: ((c as { Url?: string; HttpCode?: number; Issues?: unknown; InLinks?: number }[] | undefined) ?? []).map((r) => ({ Url: r.Url ?? "", HttpCode: r.HttpCode ?? 0, Issues: String(r.Issues ?? ""), InLinks: r.InLinks ?? 0 })),
    UrlInfo,
    Feeds: ((f as Record<string, unknown>[] | undefined) ?? []).map((r) => ({ Url: String(r.Url ?? ""), Type: r.Type as string | undefined, Status: r.Status as string | undefined, LastCrawled: iso(r.LastCrawled), UrlCount: r.UrlCount as number | undefined })),
    AiPerformance: o.AiExports?.length ? await readAiExports(o.AiExports) : null,
    Sources: {
      Queries: "GetQueryStats", Pages: "GetPageStats", QueryPages: `GetQueryPageStats (top ${top} non-brand queries)`,
      Traffic: "GetRankAndTrafficStats (daily, all verticals incl. Chat)", CrawlIssues: "GetCrawlIssues", UrlInfo: "GetUrlInfo", Feeds: "GetFeeds",
      AiPerformance: o.AiExports?.length ? "Bing Webmaster Tools → AI Performance, downloaded CSVs (no API method)" : "none: Bing offers AI Performance on screen and as downloads only (no API method); pass the downloads to bing-pull",
    },
  };
}
