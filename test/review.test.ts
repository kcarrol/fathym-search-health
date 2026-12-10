import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { type KeptReview, openProposals, ReviewInput, reviewMarkdown, withIds } from "../src/review.ts";
import { prompts } from "../src/prompts.ts";

const p = (Proposal: string) => ({ Kind: "write" as const, Proposal, Source: "searchconsole, 2026-11-08..2026-12-05: 340 impressions at 9.2" });

function kept(at: number, input: Parameters<typeof ReviewInput.parse>[0]): KeptReview {
  return withIds(ReviewInput.parse(input), at);
}

Deno.test("review: ids are assigned by the tool, from the review's time", () => {
  const r = kept(Date.UTC(2026, 11, 9, 10), { Prompt: "weekly-site-review", Answer: "a", Proposals: [p("x"), p("y")] });
  assertEquals(r.Proposals.map((x) => x.Id), ["20261209T100000000-1", "20261209T100000000-2"]);
});

Deno.test("review: happened or dropped without evidence is refused; not-yet needs none", () => {
  assertThrows(() => ReviewInput.parse({ Prompt: "other", Answer: "a", FollowUps: [{ Of: "x-1", State: "happened" }] }));
  assertThrows(() => ReviewInput.parse({ Prompt: "other", Answer: "a", FollowUps: [{ Of: "x-1", State: "dropped", Evidence: " " }] }));
  ReviewInput.parse({ Prompt: "other", Answer: "a", FollowUps: [{ Of: "x-1", State: "not-yet" }] });
});

Deno.test("openProposals: a not-yet proposal carries forward, a happened one closes, the latest follow-up wins", () => {
  const a = kept(1_000, { Prompt: "weekly-site-review", Answer: "a", Proposals: [p("write about mcp servers"), p("fix the docs links")] });
  const [first, second] = a.Proposals.map((x) => x.Id);
  const b = kept(2_000, {
    Prompt: "weekly-site-review", Answer: "b", Proposals: [p("new one")],
    FollowUps: [{ Of: first, State: "not-yet" }, { Of: second, State: "happened", Evidence: "site check 2026-12-16: no broken links" }],
  });
  const c = kept(3_000, { Prompt: "weekly-site-review", Answer: "c", FollowUps: [{ Of: first, State: "cant-tell" }] });

  const open = openProposals([c, b, a]); // newest first, as readHistory gives them
  assertEquals(open.map((o) => o.Proposal), ["write about mcp servers", "new one"]);
  assertEquals(open[0].LastState, { State: "cant-tell", At: new Date(3_000).toISOString() });
  assertEquals(open[1].LastState, null);
  assert(!open.some((o) => o.Id === second));
});

Deno.test("reviewMarkdown: the answer, then the proposals and follow-ups as tables", () => {
  const r = kept(Date.UTC(2026, 11, 9), { Prompt: "weekly-site-review", Answer: "## Health\nAll clean.", Proposals: [{ ...p("write about x"), Intent: "informational" }], FollowUps: [{ Of: "y-1", State: "happened", Evidence: "commit abc" }] });
  const md = reviewMarkdown(r);
  assertStringIncludes(md, "All clean.");
  assertStringIncludes(md, "| 20261209T000000000-1 | write | write about x |");
  assertStringIncludes(md, "| y-1 | happened | commit abc |");
});

// The prompts' Get returns their text; the typed signature is the platform's wider one.
const promptText = (name: string) => (prompts[name].Get as unknown as () => string)();

Deno.test("prompts: a fix is checked live before it is proposed, and a proposal's Id is exact evidence (6.5.6)", () => {
  for (const name of ["weekly-site-review", "opportunity-review"]) {
    const text = promptText(name);
    assertStringIncludes(text, "names the proposal's Id", name);
  }
  const weekly = promptText("weekly-site-review");
  assertStringIncludes(weekly, "Before proposing a fix, fetch the URL now");
});

Deno.test("prompts: what exists is read before a change to it is proposed (6.5.6)", () => {
  const weekly = promptText("weekly-site-review");
  assertStringIncludes(weekly, "Before proposing a change to an existing page, fetch it now");
  assertStringIncludes(weekly, "pillar README and seed files");
  assertStringIncludes(weekly, "update X from A to B");
});
