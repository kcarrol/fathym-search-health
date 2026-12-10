/** The workbench's MCP prompts: how any AI reads its answers the same way. */
import type { WorkbenchPrompt } from "@fathym/fai/workbenches";

/** `weekly-site-review` (last time, health, write next, Search Console, Bing and its AI citations) and `opportunity-review`; both keep the review. */
export const prompts: Record<string, WorkbenchPrompt> = {
  "weekly-site-review": {
    Title: "Weekly site review",
    Description: "Is fathym.com healthy, and what should we write next?",
    Get: () =>
      [
        "Answer: is fathym.com healthy for search engines and AI crawlers, and what should we write next?",
        "1. Call report-current. If the site check is older than the last site batch, or missing, call site-check first.",
        "1a. Last time: if report-current's review.OpenProposals has items, start with them. For each, say happened, not yet, or can't tell, with the evidence: a URL now in the sitemap, an issue gone from the site check, a watch-list change, an issue, comment, commit or PR (one that names the proposal's Id, e.g. 'search-health 20261210T120317134-1', is exact evidence), or the person's word. Never 'happened' without evidence; 'dropped' only when the person says so.",
        "2. Health: list new issues first, then fixed ones, then what is unchanged. Quote each URL and the HTTP status and time it was fetched. Never estimate a figure. Show positions to one decimal and CTRs as percentages to one decimal; counts as given.",
        "2a. Before proposing a fix, fetch the URL now: Search Console and Bing are dated crawl records, not the live site. Put its status, any redirect target and the time you fetched it in the proposal's Source. If it is already fixed, say so and do not propose it.",
        "2b. Before proposing a change to an existing page, fetch it now and read its title, description and headings; before proposing a change to the content plan, read the pillar README and seed files under research/fathym-marketing/pillars/ in the dev-space checkout (FATHYM_DEV_SPACE). Propose only what is missing: for what is already there, say update X from A to B, never new. Count from the actual list.",
        "3. Write next: start from Search Console if it has run (report-current searchconsole.Reports): striking-distance queries first, then falling pages and queries, quoting each figure with its date range. Then add from the keyword pull, name the candidates we do not rank for, with their volume and its source. For each, say its search intent (the pull's Intent field) and whether the people searching it are the ones we want; say plainly when intent is unknown. Do not add volumes of overlapping keywords together. Say when the pull ran, its limits (Settings) and what it cost: 'not ranked' means not among the RankedLimit keywords pulled, not 'no ranking'. Only call keywords-pull (paid) if asked.",
        "4. If Search Console has run, say what changed in clicks and impressions, with the date ranges; pages with low CTR for their position (against the site's own median, not an industry figure); queries where two of our pages compete; the branded split (sums of top rows only); and which inspected URLs Google did not index or whose verdict changed. An empty report means nothing qualified: say so, do not fill it in.",
        "5. If Bing has run (report-current bing.Reports), give Bing's striking distance, falling pages, low CTR and branded split beside Google's, each labelled with its engine and range; never add Bing and Google figures together. Give its new and cleared crawl issues. For AI citations (Copilot and Bing's AI summaries), report what bing.Reports.AiCitations holds; if it says Bing offers them on screen only, say so and do not guess at them. If bing-pull has not run, say so; it is free to call.",
        "6. If report-current shows a pull Running, say it is still running and when it started; do not start it again. If it shows LastFailure, quote the error.",
        "7. End with what you could not answer from the workbench, so a person can finish it.",
        "8. Keep the review: call review-keep with Prompt weekly-site-review, the answer as written, each proposal you made (Kind write, fix, watchlist or content-queue; what; the figure with its call and date range as Source; its intent) and a follow-up for each open proposal you covered in step 1a.",
      ].join("\n"),
  },
  "opportunity-review": {
    Title: "Opportunity review",
    Description: "What in our own recent work should change what we watch?",
    Get: () =>
      [
        "Call report-current. Last time: if report-current's review.OpenProposals has items, start with them. For each, say happened, not yet, or can't tell, with the evidence: a URL now in the sitemap, an issue gone from the site check, a watch-list change, an issue, comment, commit or PR (one that names the proposal's Id, e.g. 'search-health 20261210T120317134-1', is exact evidence), or the person's word. Never 'happened' without evidence; 'dropped' only when the person says so.",
        "Call opportunities-scan, then read the issues it returns against the watch list beside them.",
        "Propose changes to watchlist.json for a person to make: a term or seed to add, one to drop, or a page that now targets a different search.",
        "For each proposal give the issue it came from (repo#number and its URL) and one line of why. Quote the issue; do not infer what it does not say.",
        "For a term you propose to add, judge its search intent: what someone typing it into Google wants, and whether that is us. A generic word that is also our product name (e.g. 'Workshops') usually has the wrong intent; prefer the branded form ('Fathym Workshops'). Say when you could not check intent with data.",
        "Do not edit watchlist.json. Say plainly when nothing in the scan should change the watch list.",
        "Keep the review: call review-keep with Prompt opportunity-review, the answer as written, each proposal as Kind watchlist (the issue it came from as Source, and its intent), and a follow-up for each open proposal you covered.",
      ].join("\n"),
  },
};
