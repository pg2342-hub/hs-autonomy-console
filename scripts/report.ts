/**
 * Turns the recorded runs into docs/data.json: per-category agreement, the ladder replay and three
 * comparison policies, a month-by-month series, the lane timeline and the latest monthly briefing.
 * No model calls.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { LADDER, replay, type Policy, type Replay } from "../src/ladder.ts";
import { MODEL, EFFORT } from "../src/operator.ts";
import { agreement, type Case, type Decision } from "../src/types.ts";

const CHAPTERS: Record<string, string> = JSON.parse(readFileSync("data/selection.json", "utf8")).chapters;
const selection = JSON.parse(readFileSync("data/selection.json", "utf8"));
const cases: Case[] = JSON.parse(readFileSync("data/cases.json", "utf8"));
const byId = new Map(cases.map((c) => [c.id, c]));

const load = (f: string) => new Map((JSON.parse(readFileSync(f, "utf8")).decisions as Decision[]).map((d) => [d.id, d]));
const runs = new Map<number, Map<string, Decision>>();
for (const n of [1, 2, 3]) if (existsSync(`runs/precedents-${n}.json`)) runs.set(n, load(`runs/precedents-${n}.json`));
if (!runs.has(1)) throw new Error("runs/precedents-1.json is missing; record it first");
const cold = existsSync("runs/cold-1.json") ? new Map([[1, load("runs/cold-1.json")]]) : null;
const spend = existsSync("runs/spend.json") ? JSON.parse(readFileSync("runs/spend.json", "utf8")) : null;

const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : 0);

// 1. How often the operator lands on CBP's line, per chapter and per run
const levels = [4, 6, 8, 10] as const;
function agreementTable(run: Map<string, Decision>) {
  const rows = Object.keys(CHAPTERS).map((ch) => {
    const cs = cases.filter((c) => c.chapter === ch);
    const lv = cs.map((c) => agreement(run.get(c.id)?.code ?? null, c.expert));
    return { chapter: ch, name: CHAPTERS[ch], n: cs.length, ...Object.fromEntries(levels.map((l) => [`at${l}`, lv.filter((x) => x >= l).length])) };
  });
  const lvAll = cases.map((c) => agreement(run.get(c.id)?.code ?? null, c.expert));
  return { rows, all: { n: cases.length, ...Object.fromEntries(levels.map((l) => [`at${l}`, lvAll.filter((x) => x >= l).length])) } };
}
const agreementByRun = [...runs.entries()].map(([n, r]) => ({ run: n, ...agreementTable(r) }));
const baseline = cold
  ? (() => {
      const r = replay(cases, cold, { ...LADDER, name: "Ladder, no precedent file", guardDisagreement: false });
      return { agreement: agreementTable(cold.get(1)!), totals: r.totals, autonomousAtEnd: (() => { const st = new Map<string, string>(); for (const s of r.steps) if (s.event) st.set(s.chapter, s.event === "promoted" ? "autonomous" : "shadow"); return [...st.entries()].filter(([, v]) => v === "autonomous").map(([k]) => k); })() };
    })()
  : null;

// 2. Policies compared on the same decisions
const LOOSE = { window: 12, promoteAt: 11 };
const policies: Policy[] = [
  { ...LADDER, name: "Check every decision", neverAutonomous: true, guardDisagreement: false, guardLowConfidence: false },
  { ...LADDER, ...LOOSE, name: "One switch, 11 of last 12", perChapter: false, guardDisagreement: false, guardLowConfidence: false },
  { ...LADDER, ...LOOSE, name: "Per category, 11 of last 12", guardDisagreement: false, guardLowConfidence: false },
  { ...LADDER, ...LOOSE, name: "Per category, 11 of 12, guardrails", guardDisagreement: runs.size >= 2 },
  { ...LADDER, name: "Per category, 19 of 20, guardrails", guardDisagreement: runs.size >= 2 },
];
const replays: Replay[] = policies.map((p) => replay(cases, runs, p));
const main = replays[replays.length - 1];

// 2b. Where the misses are: slices by the operator's own signals (run 1 confidence, agreement across runs)
const sameLine = (id: string) => {
  const codes = [...runs.values()].map((m) => (m.get(id)?.code ?? "x").replace(/\D/g, "").slice(0, 8));
  return codes.every((x) => x === codes[0]);
};
const r1 = runs.get(1)!;
const sliceDefs: [string, (c: Case) => boolean][] = [
  ["High confidence, all runs on the same line", (c) => r1.get(c.id)?.confidence === "high" && sameLine(c.id)],
  ["Medium confidence, all runs on the same line", (c) => r1.get(c.id)?.confidence === "medium" && sameLine(c.id)],
  ["Low confidence, all runs on the same line", (c) => r1.get(c.id)?.confidence === "low" && sameLine(c.id)],
  ["Runs landed on different lines", (c) => !sameLine(c.id)],
];
const slices = sliceDefs.map(([name, f]) => {
  const cs = cases.filter(f);
  const m = cs.filter((c) => agreement(r1.get(c.id)?.code ?? null, c.expert) >= 8).length;
  return { name, n: cs.length, match8: m, pct: pct(m, cs.length) };
});
// Distance to the bar: each chapter's last `window` checked decisions under the shipped ladder
const shipped = policies[policies.length - 1];

// 3. Month-by-month series for the ladder
const months = [...new Set(main.steps.map((s) => s.date.slice(0, 7)))].sort();
const series = months.map((m) => {
  const ss = main.steps.filter((s) => s.date.startsWith(m));
  return {
    month: m,
    decisions: ss.length,
    autonomous: ss.filter((s) => s.route === "autonomous").length,
    audited: ss.filter((s) => s.route === "audited").length,
    guardrail: ss.filter((s) => s.route === "guardrail").length,
    shadow: ss.filter((s) => s.route === "shadow").length,
    escaped: ss.filter((s) => s.escaped).length,
  };
});

// 4. Lanes: per chapter, every decision in order, for each policy
function lanesFor(r: Replay) {
  return Object.keys(CHAPTERS).map((ch) => {
    const ss = r.steps.filter((s) => s.chapter === ch);
    let st = "shadow";
    for (const s of ss) if (s.event) st = s.event === "promoted" ? "autonomous" : "shadow";
    return {
      chapter: ch,
      name: CHAPTERS[ch],
      steps: ss.map((s) => ({ id: s.id, date: s.date, route: s.route, match: s.match, level: s.level, event: s.event, escaped: s.escaped })),
      finalState: st,
      lastWindow: ss.slice(-shipped.window).filter((s) => s.match).length,
      bestWindow: Math.max(...ss.map((_, i) => ss.slice(i, i + shipped.window)).filter((w) => w.length === shipped.window).map((w) => w.filter((s) => s.match).length)),
      firstPromoted: ss.find((s) => s.event === "promoted")?.date ?? null,
      demotions: ss.filter((s) => s.event === "demoted").map((s) => s.date),
      agreement8: ss.filter((s) => s.level >= 8).length,
      checked: ss.filter((s) => s.route !== "autonomous").length,
      escaped: ss.filter((s) => s.escaped).length,
      n: ss.length,
    };
  });
}
const lanesByPolicy = replays.map((r) => lanesFor(r));
const lanes = lanesByPolicy[lanesByPolicy.length - 1];

// 5. Detail for every decision (for the drill-down)
const detail = main.steps.map((s) => {
  const c = byId.get(s.id)!;
  const r = [...runs.entries()].map(([n, m]) => ({ run: n, code: m.get(s.id)?.code ?? null, confidence: m.get(s.id)?.confidence ?? null }));
  return { ...s, product: c.product, description: c.description, origin: c.origin, ruling: c.ruling, url: c.url, reason: runs.get(1)!.get(s.id)?.reason ?? "", runs: r };
});

// 6. Latest monthly briefing, written from the numbers (no model call)
const last = series[series.length - 1];
const lastMonthName = new Date(`${last.month}-15`).toLocaleString("en-US", { month: "long", year: "numeric" });
const autonomousNow = lanes.filter((l) => l.finalState === "autonomous");
const shadowNow = lanes.filter((l) => l.finalState === "shadow");
const recentDemotions = lanes.flatMap((l) => l.demotions.filter((d) => d >= months[Math.max(0, months.length - 3)]).map((d) => ({ chapter: l.chapter, name: l.name, date: d })));
const briefing = {
  month: last.month,
  title: `Classification operator, ${lastMonthName}`,
  lines: [
    `${last.decisions} products classified this month. ${last.autonomous} went out without a person, ${last.audited} were audited after the fact, and ${last.shadow + last.guardrail} were checked by your team before entry.`,
    autonomousNow.length
      ? `Running on its own: ${autonomousNow.map((l) => `${l.name.toLowerCase()} (chapter ${l.chapter})`).join(", ")}.`
      : "No category is running on its own yet.",
    shadowNow.length
      ? `Still checked by your team: ${shadowNow.map((l) => `${l.name.toLowerCase()} (chapter ${l.chapter})`).join(", ")}.`
      : "Every category is running on its own.",
    recentDemotions.length
      ? `Handed back in the last three months: ${recentDemotions.map((d) => `chapter ${d.chapter} on ${d.date}`).join(", ")}, after audits found repeat misses.`
      : "No category was handed back in the last three months.",
    `Unchecked misses this month: ${last.escaped}.`,
  ],
};

const data = {
  generated: new Date().toISOString().slice(0, 10),
  model: MODEL,
  effort: EFFORT,
  runs: [...runs.keys()],
  selection,
  spend,
  policy: shipped,
  loose: LOOSE,
  slices,
  agreementByRun,
  baseline,
  consistency: runs.size >= 2
    ? { cases: cases.length, sameLine8: cases.filter((c) => { const codes = [...runs.values()].map((m) => (m.get(c.id)?.code ?? "x").replace(/\D/g, "").slice(0, 8)); return codes.every((x) => x === codes[0]); }).length }
    : null,
  comparison: replays.map((r, i) => ({ name: r.policy.name, ...r.totals, checkedPct: pct(r.totals.checkedByPerson, r.totals.decisions), lanes: lanesByPolicy[i] })),
  series,
  briefing,
  detail,
};
writeFileSync("docs/data.json", JSON.stringify(data) + "\n");
console.log(JSON.stringify({ slices, baseline: baseline && { all: baseline.agreement.all, totals: baseline.totals, autonomousAtEnd: baseline.autonomousAtEnd }, agreement: agreementByRun.map((a) => ({ run: a.run, ...a.all })), comparison: data.comparison.map(({ lanes: _l, ...c }) => c), lanes: lanes.map((l) => [l.chapter, l.finalState, l.firstPromoted, l.demotions.length, `${l.agreement8}/${l.n}`]), consistency: data.consistency, briefing }, null, 1));
