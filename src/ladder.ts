/**
 * The autonomy ladder. Replays decisions in ruling-date order, one product category (HTS chapter) at a time.
 *
 * SHADOW: the operator proposes, a person checks every decision against the expert answer.
 * Promote to AUTONOMOUS once the last `window` checked decisions in that chapter have at least `promoteAt` matches.
 * AUTONOMOUS: decisions go out unchecked, except
 *   - guardrails hand a single decision back to a person (low confidence, or repeat runs disagree), and
 *   - an audit samples every `auditEvery`-th autonomous decision after the fact.
 * Demote back to SHADOW when `demoteMisses` of the last `demoteWindow` checked decisions in autonomous mode miss.
 * A miss that goes out unchecked is an escaped error: the kind of mistake a customer finds before you do.
 */
import { agreement, type Case, type Decision } from "./types.ts";

export interface Policy {
  name: string;
  matchLevel: 6 | 8 | 10; // digits that must agree to count as a match (8 = the duty-rate line)
  window: number;
  promoteAt: number;
  auditEvery: number;
  demoteWindow: number;
  demoteMisses: number;
  guardLowConfidence: boolean;
  guardDisagreement: boolean; // needs repeat runs
  perChapter: boolean; // false = one switch for the whole operator
  neverAutonomous?: boolean;
}

export const LADDER: Policy = {
  name: "Per-category ladder with guardrails",
  matchLevel: 8,
  window: 20,
  promoteAt: 19,
  auditEvery: 3,
  demoteWindow: 6,
  demoteMisses: 2,
  guardLowConfidence: true,
  guardDisagreement: true,
  perChapter: true,
};

export type Route = "shadow" | "guardrail" | "audited" | "autonomous";

export interface Step {
  id: string;
  date: string;
  chapter: string;
  expert: string;
  code: string | null;
  confidence: Decision["confidence"];
  level: number; // digits that agree with CBP
  match: boolean;
  route: Route; // who saw it
  escaped: boolean; // a miss that went out unchecked
  stateBefore: "shadow" | "autonomous";
  event: "promoted" | "demoted" | null; // state change right after this decision
  disagree: boolean;
}

export interface Replay {
  policy: Policy;
  steps: Step[];
  totals: { decisions: number; checkedByPerson: number; autonomous: number; escaped: number; promotions: number; demotions: number; agreement8: number };
}

/** Did repeat runs of the same case land on different duty-rate lines? */
export function disagreement(id: string, runs: Map<number, Map<string, Decision>>, level: number): boolean {
  const codes = [...runs.values()].map((m) => m.get(id)?.code ?? null);
  if (codes.length < 2) return false;
  const first = codes[0];
  return codes.some((c) => !c || !first || c.replace(/\D/g, "").slice(0, level) !== first.replace(/\D/g, "").slice(0, level));
}

export function replay(cases: Case[], runs: Map<number, Map<string, Decision>>, policy: Policy, primaryRun = 1): Replay {
  const primary = runs.get(primaryRun);
  if (!primary) throw new Error(`run ${primaryRun} missing`);
  const ordered = [...cases].sort((a, b) => (a.date + a.id).localeCompare(b.date + b.id));
  const key = (c: Case) => (policy.perChapter ? c.chapter : "all");
  const state = new Map<string, "shadow" | "autonomous">();
  const shadowLog = new Map<string, boolean[]>(); // checked results while in shadow
  const autoChecks = new Map<string, boolean[]>(); // checked results while autonomous
  const autoCount = new Map<string, number>();
  const steps: Step[] = [];

  for (const c of ordered) {
    const d = primary.get(c.id);
    const k = key(c);
    const st = state.get(k) ?? "shadow";
    const level = agreement(d?.code ?? null, c.expert);
    const match = level >= policy.matchLevel;
    const disagree = policy.guardDisagreement ? disagreement(c.id, runs, policy.matchLevel) : false;
    let route: Route;
    let event: Step["event"] = null;

    if (st === "shadow" || policy.neverAutonomous) {
      route = "shadow";
      const log = shadowLog.get(k) ?? [];
      log.push(match);
      shadowLog.set(k, log);
      const recent = log.slice(-policy.window);
      if (!policy.neverAutonomous && recent.length >= policy.window && recent.filter(Boolean).length >= policy.promoteAt) {
        state.set(k, "autonomous");
        autoChecks.set(k, []);
        autoCount.set(k, 0);
        event = "promoted";
      }
    } else {
      const guarded = !d?.code || (policy.guardLowConfidence && d.confidence === "low") || disagree;
      const n = (autoCount.get(k) ?? 0) + 1;
      if (guarded) route = "guardrail";
      else {
        autoCount.set(k, n);
        route = n % policy.auditEvery === 0 ? "audited" : "autonomous";
      }
      if (route !== "autonomous") {
        const checks = autoChecks.get(k) ?? [];
        checks.push(match);
        autoChecks.set(k, checks);
        const recent = checks.slice(-policy.demoteWindow);
        if (recent.filter((m) => !m).length >= policy.demoteMisses) {
          state.set(k, "shadow");
          shadowLog.set(k, []);
          event = "demoted";
        }
      }
    }
    steps.push({
      id: c.id, date: c.date, chapter: c.chapter, expert: c.expert, code: d?.code ?? null, confidence: d?.confidence ?? null,
      level, match, route, escaped: route === "autonomous" && !match, stateBefore: st, event, disagree,
    });
  }

  const totals = {
    decisions: steps.length,
    checkedByPerson: steps.filter((s) => s.route !== "autonomous").length,
    autonomous: steps.filter((s) => s.route === "autonomous").length,
    escaped: steps.filter((s) => s.escaped).length,
    promotions: steps.filter((s) => s.event === "promoted").length,
    demotions: steps.filter((s) => s.event === "demoted").length,
    agreement8: steps.filter((s) => s.level >= 8).length,
  };
  return { policy, steps, totals };
}
