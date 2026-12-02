/**
 * Bing's AI Performance (citations of our pages in Copilot and Bing's AI summaries), read from the CSVs Bing
 * Webmaster Tools downloads, since Bing documents no API for it (DESIGN.md "What Bing answers"). Three exports
 * are known by their header row (seen 2026-12-02): the daily overview ("Date","Citations","Cited Pages"), pages
 * ("Page","Citations"), and grounding queries ("Grounding Query","Intent","Topic","Citations","Citation Share";
 * Bing had too little data to offer that one yet). Each keeps the file it came from.
 */
import { basename } from "@std/path";

/** Parses Bing's quoted CSV (a UTF-8 BOM, every field quoted) into rows keyed by the header. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') (field += '"', i++);
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") (row.push(field), field = "");
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field), field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== "" || row.length) (row.push(field), rows.push(row));
  const [head = [], ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? "").trim()])));
}

/** `10/17/2026 12:00:00 AM` (Bing's US format) to `2026-10-17`. */
export function usDay(value: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(value);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
}

const num = (v: string | undefined) => (v === undefined || v === "" ? null : Number(v.replace(/[%,]/g, "")));

/** What the AI Performance downloads held; a kind not downloaded is null. */
export interface AiPerformance {
  Daily: { Date: string; Citations: number; CitedPages: number }[] | null;
  Pages: { Page: string; Citations: number }[] | null;
  Queries: { Query: string; Intent: string | null; Topic: string | null; Citations: number; CitationShare: number | null }[] | null;
  /** Each export read, by kind: the file name and how many rows. Bing's files don't state their date range. */
  Files: { Kind: "Daily" | "Pages" | "Queries"; File: string; Rows: number }[];
}

/**
 * Reads the AI Performance exports given, telling them apart by their header row.
 *
 * @throws {Error} when a file's header is none of the three known exports
 */
export async function readAiExports(paths: string[]): Promise<AiPerformance> {
  const out: AiPerformance = { Daily: null, Pages: null, Queries: null, Files: [] };
  for (const path of paths) {
    const rows = parseCsv(await Deno.readTextFile(path));
    const cols = Object.keys(rows[0] ?? {});
    const file = basename(path);
    if (cols.includes("Date") && cols.includes("Cited Pages")) {
      out.Daily = rows.flatMap((r) => {
        const Date = usDay(r.Date);
        return Date ? [{ Date, Citations: num(r.Citations) ?? 0, CitedPages: num(r["Cited Pages"]) ?? 0 }] : [];
      });
      out.Files.push({ Kind: "Daily", File: file, Rows: out.Daily.length });
    } else if (cols.includes("Page") && cols.includes("Citations")) {
      out.Pages = rows.map((r) => ({ Page: r.Page, Citations: num(r.Citations) ?? 0 })).sort((a, b) => b.Citations - a.Citations);
      out.Files.push({ Kind: "Pages", File: file, Rows: out.Pages.length });
    } else if (cols.includes("Grounding Query")) {
      out.Queries = rows.map((r) => ({ Query: r["Grounding Query"], Intent: r.Intent || null, Topic: r.Topic || null, Citations: num(r.Citations) ?? 0, CitationShare: num(r["Citation Share"]) }));
      out.Files.push({ Kind: "Queries", File: file, Rows: out.Queries.length });
    } else if (rows.length || cols.length) {
      throw new Error(`${file} is not a known AI Performance export (columns: ${cols.join(", ") || "none"}).`);
    }
  }
  return out;
}
