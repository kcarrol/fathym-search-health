# Working in search-health

This folder is the `search-health` workbench (see `README.md`). Its tools load from `.mcp.json`. Answers come
from the tools; never state a figure without the call (or file) and the dates it came from.

## Before proposing a change

Read what exists first, whether in a review or a free question: fetch a page live (status, title, description,
headings) and read the content plan's pillar and seed files (`research/fathym-marketing/pillars/` in dev-space).
Propose only what is missing; for what is there, say "update X from A to B". Count from the actual list. This
workbench proposes; the work is done in its own repo, and that commit names the proposal Id (`DESIGN.md`).

## When you touch dev-space or GitHub

The results usually end up in the fathym-dev-space checkout (`FATHYM_DEV_SPACE`, default `~/fathym-dev-space`)
and in issues there. Other terminals share that checkout.

- **Show the draft before posting.** Never post or edit an issue, PR or comment until the person has seen the
  text and said "post". "Paste" means show it inline; only "post" means a GitHub comment.
- **Stage only your own paths.** `git add <the exact files>`, never a folder or `-A`. Check `git status` first.
- **Commit to `integration`**, and push only when asked. Content (`research/`) and specs (`.fai/.workstreams/`)
  go in separate commits. End messages with `(Refs #N)` for the issue the work belongs to.
- **Don't @mention anyone** unless the person asks; write a handle in backticks otherwise. `mpjbusiness` is Matt
  Jackson (ops); `GuerrillaGorilla` is Matthew Smith (CEO); `mcgear` is Michael.
- The workbench's own issue is dev-space#453; its workstream hub is #143 (content-operations Track 6).

## Credentials

Never read, print or search for credential files (`~/.config/dataforseo/`, `~/.config/search-health/`). A
person sets them up. Nothing secret goes in git, a transcript or an export.

## Paid calls

`keywords-pull` costs money. Run it only when asked, `DryRun` first if the cost isn't known. Don't start a pull
that `report-current` shows running.
