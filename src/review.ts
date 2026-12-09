/**
 * Kept reviews (6.5, `DESIGN.md` "Kept reviews"). A review's answer, what it proposed and how earlier
 * proposals turned out, kept in the vault so the next review can start from "last time". Pure functions; the
 * tool in `tools.ts` keeps them.
 */
import { z } from "zod";
import { stamp } from "./vault/SnapshotVault.ts";

const needsEvidence = (f: { State: string; Evidence?: string }) =>
  !["happened", "dropped"].includes(f.State) || Boolean(f.Evidence?.trim());

export const ProposalInput = z.object({
  Kind: z.enum(["write", "fix", "watchlist", "content-queue"]).describe("write: a page or post to write or update; fix: something on the site; watchlist: a change to watchlist.json for a person to make; content-queue: a change to the content plan (#432)."),
  Proposal: z.string().min(1).describe("What is proposed, in one line."),
  Source: z.string().min(1).describe("The figure it rests on, with the call and date range it came from, e.g. 'searchconsole 2026-11-08..2026-12-05: 340 impressions at position 9.2'."),
  Intent: z.string().optional().describe("The search intent behind it, or 'unknown'."),
});

export const FollowUp = z.object({
  Of: z.string().describe("The Id of an open proposal from report-current's review.OpenProposals."),
  State: z.enum(["happened", "not-yet", "cant-tell", "dropped"]).describe("dropped is the person's call, never the AI's."),
  Evidence: z.string().optional().describe("What shows it: a URL now in the sitemap, an issue gone from the site check, an issue, comment or commit, or the person's word. Required for happened and dropped."),
}).refine(needsEvidence, { message: "happened and dropped need Evidence; with nothing to show, use cant-tell." });

export const ReviewInput = z.object({
  Prompt: z.enum(["weekly-site-review", "opportunity-review", "other"]),
  Answer: z.string().min(1).describe("The review as written to the person, markdown."),
  Proposals: z.array(ProposalInput).default([]),
  FollowUps: z.array(FollowUp).default([]),
});
export type ReviewInput = z.infer<typeof ReviewInput>;

/** A review as kept: its proposals carry the Ids the tool gave them. */
export type KeptReview = Omit<ReviewInput, "Proposals"> & { At: string; Proposals: (z.infer<typeof ProposalInput> & { Id: string })[] };

/** Gives each proposal an Id from the review's time (`20261209T100000000-1`), so follow-ups can point at it. */
export function withIds(r: ReviewInput, at: number): KeptReview {
  return { ...r, At: new Date(at).toISOString(), Proposals: r.Proposals.map((p, i) => ({ ...p, Id: `${stamp(at)}-${i + 1}` })) };
}

/** A proposal not yet marked happened or dropped, with the review it came from and its latest follow-up. */
export type OpenProposal = KeptReview["Proposals"][number] & { From: string; LastState: { State: string; Evidence?: string; At: string } | null };

/**
 * Proposals still open across kept reviews: each proposal's latest follow-up wins, and happened or dropped
 * close it.
 *
 * @param reviews - kept reviews, newest first (as `readHistory` returns them)
 * @returns open proposals, oldest first
 */
export function openProposals(reviews: KeptReview[]): OpenProposal[] {
  const all = new Map<string, OpenProposal>();
  for (const r of [...reviews].reverse()) {
    for (const p of r.Proposals) all.set(p.Id, { ...p, From: r.At, LastState: null });
    for (const f of r.FollowUps) {
      const o = all.get(f.Of);
      if (o) o.LastState = { State: f.State, ...(f.Evidence ? { Evidence: f.Evidence } : {}), At: r.At };
    }
  }
  return [...all.values()].filter((o) => !["happened", "dropped"].includes(o.LastState?.State ?? ""));
}

const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");

/** The export page for one review: the answer, then its proposals and follow-ups as tables. */
export function reviewMarkdown(r: KeptReview): string {
  let md = `# Search health: review\n\n${r.Prompt}, kept ${r.At}. Raw in \`raw/review.json\`.\n\n${r.Answer.trim()}\n\n`;
  md += `## Proposals\n\n`;
  md += r.Proposals.length
    ? `| Id | Kind | Proposal | Source | Intent |\n| --- | --- | --- | --- | --- |\n` + r.Proposals.map((p) => `| ${cell(p.Id)} | ${cell(p.Kind)} | ${cell(p.Proposal)} | ${cell(p.Source)} | ${cell(p.Intent ?? "")} |`).join("\n") + "\n\n"
    : "None.\n\n";
  md += `## Last time\n\n`;
  md += r.FollowUps.length
    ? `| Proposal | State | Evidence |\n| --- | --- | --- |\n` + r.FollowUps.map((f) => `| ${cell(f.Of)} | ${cell(f.State)} | ${cell(f.Evidence ?? "")} |`).join("\n") + "\n"
    : "No earlier proposals were followed up.\n";
  return md;
}
