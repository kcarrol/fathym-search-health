# search-health

Is fathym.com healthy for search engines and AI crawlers, and what should we write next? See
[`PROBLEM.md`](PROBLEM.md) for the problem, [`DESIGN.md`](DESIGN.md) for the shape, and
[`FEATURE-LOG.md`](FEATURE-LOG.md) for what of the platform it uses and why.

A fai workbench with three modes. Runs are on demand: nothing here runs on a schedule.

| Mode | Run | For |
| --- | --- | --- |
| MCP | `deno task mcp`, or open Claude Code in this folder (`.mcp.json` registers it) | any AI |
| API | `deno task api` → http://localhost:4968 (`/openapi.json` lists the routes) | scripts |
| Web | `deno task web` → http://localhost:4969 | people |

The ports are the declared ones; locally, fai moves to a free port if one is taken, and says which in the
banner.

## Tools

| MCP name | API route | Does | Cost |
| --- | --- | --- | --- |
| `site-check` | `POST /site/check` | robots.txt, sitemap, every sitemap page, soft-200 probes, internal links | free |
| `keywords-pull` | `POST /keywords/pull` | DataForSEO: what we rank for, suggestions around each seed, volume, SERP with AI Overview. `{"DryRun": true}` shows the estimate only | about $0.42 a run with the default watch list. Takes about 3.5 minutes, so it **starts and answers at once**; `report-current` shows it running, then its result. A second start is refused. `{"Wait": true}` answers when done |
| `searchconsole-pull` | `POST /searchconsole/pull` | Search Console: queries, pages and the two together, this period and the one before; URL Inspection over a rotating sitemap batch; sitemaps. `report-current` derives striking distance, falling, low CTR for the position, cannibalisation, the branded split and indexing history. Starts and answers at once, like `keywords-pull` | free (no price stated by Google) |
| `bing-pull` | `POST /bing/pull` | Bing Webmaster Tools: queries and pages (weekly rows), pages for the top 20 non-brand queries, daily traffic across Bing's verticals including Chat, crawl issues, the watch-list pages' crawl info, sitemaps. `report-current` gives the same reports as Search Console, named Bing, plus crawl history. Bing's AI Performance (Copilot citations) has no API: pass its downloaded CSVs as `AiPerformanceExports` | free |
| `opportunities-scan` | `POST /opportunities/scan` | issues changed since the last scan in dev-space, web-runtime and fathym-research, with the watch-list terms each mentions | free |
| `review-keep` | `POST /review/keep` | keeps a review at its end: the answer, each proposal (kind, what, the figure and range behind it, intent) and follow-ups on earlier proposals (happened / not-yet / cant-tell / dropped; happened and dropped need evidence). Ids are assigned here. Both prompts call it | free |
| `report-current` | `POST /report/current` | the latest answer of each kind, and what changed since the run before; `review.OpenProposals` lists every earlier proposal not yet happened or dropped, which each review starts from | free |
| `report-history` | `POST /report/history` | past runs of one kind | free |
| `report-export` | `POST /report/export` | writes the latest results into dev-space (`research/fathym-marketing/demand/` and `site-health/`, with every review kept on that folder's date in `site-health/<date>/review.md`) for a person to commit | free |

API bodies are the method's fields directly, e.g. `{"DryRun": true}`, not wrapped.

Prompts: `weekly-site-review`, `opportunity-review`. Both start with "last time" (the open proposals from earlier reviews, with evidence) and end by keeping the review. A fix is checked against the live URL before it is proposed. The work itself is done in the repo it belongs to; a commit or PR there that names the proposal's Id (`search-health <Id>`) is what the next review finds as evidence.

## What it reads and where it keeps things

| Env | Default | What |
| --- | --- | --- |
| `SEARCH_HEALTH_DATA` | `~/.search-health` | the fai vault: one snapshot per run, `snapshots/{time}-{kind}.json`, and one per kept review (`…-review.json`) |
| `SEARCH_HEALTH_WATCHLIST` | `./watchlist.json` | seeds, scan terms, pages and pull limits. A person edits it; no tool writes it |
| `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD`, or `DATAFORSEO_ENV_FILE` | `~/.config/dataforseo/env` | DataForSEO credentials. ⚠️ On Windows, Notepad saves `env` as `env.txt`, which isn't read: choose "All files" when saving, or rename it. The error names the `.txt` file when it finds one |
| `GSC_CREDENTIALS` | `~/.config/search-health/gsc.json` | Search Console credential (below) |
| `BING_WEBMASTER_API_KEY`, or `BING_WEBMASTER_ENV_FILE` | `~/.config/search-health/bing.env` (`BING_WEBMASTER_API_KEY=…`) | Bing Webmaster API key (below). Hosted, set the variable |
| `BING_SITE` | `https://fathym.com/` | the site as verified in Bing Webmaster Tools |
| `GSC_PROPERTY` | `sc-domain:fathym.com` | the Search Console property (`https://www.fathym.com/` for a URL-prefix one) |
| `GITHUB_TOKEN` | `gh auth token` at run time | for the opportunities scan; never written anywhere |
| `FATHYM_DEV_SPACE` | `~/fathym-dev-space` | where `report-export` writes |

⛔ No credential is ever committed: `.gitignore` excludes `.env`, and every credential above lives outside
the repo.

While a long pull runs, a marker sits in `<SEARCH_HEALTH_DATA>/running/<kind>.json`; a pull that fails in the
background leaves `running/<kind>.failed.json`, which `report-current` shows.

## Search Console access

Read-only, scope `https://www.googleapis.com/auth/webmasters.readonly`, through Google's API. The credential
file is `GSC_CREDENTIALS` (default `~/.config/search-health/gsc.json`), outside the repo; the workbench reads
either shape below.

**Your own sign-in (OAuth), for anyone with access to the property.** This is the route in use (6.3).

1. In Google Cloud, signed in as the account that can see fathym.com in Search Console, create a project and
   enable the **Google Search Console API**.
2. **Google Auth Platform → Audience** (the OAuth consent screen): choose **Internal** if it is offered (the
   project belongs to a Google Cloud organisation). Otherwise choose **External** and **Publish app** to
   *In production*: in *Testing*, Google expires the refresh token after 7 days. An unverified External app
   shows an "unverified app" screen once; continue past it for your own account.
3. **Clients → Create client → Desktop app.** Download its JSON to `~/.config/search-health/client.json`.
4. Run `deno task gsc-consent ~/.config/search-health/client.json`. A browser opens; sign in and allow read
   access. It saves `~/.config/search-health/gsc.json` (mode 600) and lists the properties your account can
   read, with your permission on each. It never prints a token.
5. If the property it lists is not `sc-domain:fathym.com`, set `GSC_PROPERTY` to the one it lists.
6. Run `searchconsole-pull`.

**A service account, if you are an Owner of the property** (only Owners add users): create a service account
and a JSON key in the same project, save the key as the credential file (`chmod 600`), and add the service
account's email to the property as a **Restricted** user under Settings → Users and permissions.

## Bing Webmaster access

Read-only, through Bing's JSON API (`https://ssl.bing.com/webmaster/api.svc/json/…`) with an API key. One key
belongs to one Bing user and works for every site they have verified.

1. Sign in to Bing Webmaster Tools with the account that has fathym.com, and check the site is listed.
2. **Settings** (top right) → **API Access** → accept the terms → **API Key** → **Generate API Key**.
3. Save it outside the repo, readable by you only:
   `mkdir -p ~/.config/search-health && printf 'BING_WEBMASTER_API_KEY=%s\n' '<the key>' > ~/.config/search-health/bing.env && chmod 600 ~/.config/search-health/bing.env`
   (or set `BING_WEBMASTER_API_KEY`). ⛔ Never paste it into a chat or commit it.
4. If the site in Bing is not `https://fathym.com/`, set `BING_SITE` to the one listed.
5. Run `bing-pull`.

Deleting the key in Bing and generating a new one stops the old one working.

**AI Performance** (citations in Copilot and Bing's AI summaries) has no API, but it downloads. In Bing Webmaster
Tools → AI Performance, download the overview chart, and under **List By** the **Pages** and (when Bing has data)
**Grounding Queries** lists. Then run `bing-pull` with `{"AiPerformanceExports": ["<path>", …]}`; the files are
told apart by their columns.

## Tests

`deno task test`: site checks, DataForSEO parsing against recorded responses (2026-11-20), Search Console
against Google's documented response shapes and its six reports, Bing against its documented JSON shapes and the same reports, long pulls that start and return, the consent helper and the OAuth token
exchange (no network), the opportunities scan, the report and its export, the Web page, and the workbench
through `fai run` over MCP, the API and the Web page.

fai is pinned to 0.0.1009 in `deno.jsonc`, the version that runs it.
