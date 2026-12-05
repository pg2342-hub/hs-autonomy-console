import { describe, expect, it } from "vitest";
import { LADDER, replay, type Policy } from "../src/ladder.ts";
import type { Case, Decision } from "../src/types.ts";

const mk = (n: number, chapter = "84"): Case[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `N${100000 + i}-1`, ruling: `N${100000 + i}`, date: `2025-01-${String((i % 28) + 1).padStart(2, "0")}`,
    chapter, product: "p", description: "d", origin: null, expert: `${chapter}01.10.0000`, url: "",
  })).map((c, i) => ({ ...c, date: `2025-${String(Math.floor(i / 28) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}` }));

const runsFrom = (cases: Case[], code: (c: Case, i: number) => string, confidence: Decision["confidence"] = "high") => {
  const m = new Map<string, Decision>();
  cases.forEach((c, i) => m.set(c.id, { id: c.id, run: 1, code: code(c, i), confidence, reason: "", inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, status: "ok" }));
  return new Map([[1, m]]);
};
const noGuard: Policy = { ...LADDER, window: 12, promoteAt: 11, guardDisagreement: false };

describe("autonomy ladder", () => {
  it("ships with a 19-of-20 bar", () => {
    expect([LADDER.window, LADDER.promoteAt]).toEqual([20, 19]);
    const cases = mk(25);
    const r = replay(cases, runsFrom(cases, (c, i) => (i === 5 ? "9999.99.9999" : c.expert)), { ...LADDER, guardDisagreement: false });
    expect(r.steps.findIndex((s) => s.event === "promoted")).toBe(19);
  });

  it("stays in shadow until the window fills, then promotes", () => {
    const cases = mk(20);
    const r = replay(cases, runsFrom(cases, (c) => c.expert), noGuard);
    expect(r.steps[10].event).toBeNull();
    expect(r.steps[11].event).toBe("promoted");
    expect(r.steps.slice(0, 12).every((s) => s.route === "shadow")).toBe(true);
    expect(r.steps[12].stateBefore).toBe("autonomous");
    expect(r.totals.escaped).toBe(0);
  });

  it("counts an 8-digit match with a different statistical suffix as a match", () => {
    const cases = mk(1);
    const r = replay(cases, runsFrom(cases, (c) => c.expert.slice(0, 10) + "99"), noGuard);
    expect(r.steps[0].level).toBe(8);
    expect(r.steps[0].match).toBe(true);
  });

  it("does not promote with two misses in the window", () => {
    const cases = mk(12);
    const r = replay(cases, runsFrom(cases, (c, i) => (i === 3 || i === 7 ? "9999.99.9999" : c.expert)), noGuard);
    expect(r.totals.promotions).toBe(0);
  });

  it("demotes after two audited misses and counts unaudited misses as escaped", () => {
    const cases = mk(40);
    // perfect for 12, then every autonomous decision wrong
    const r = replay(cases, runsFrom(cases, (c, i) => (i < 12 ? c.expert : "9999.99.9999")), noGuard);
    expect(r.totals.promotions).toBe(1);
    expect(r.totals.demotions).toBe(1);
    const demotedAt = r.steps.findIndex((s) => s.event === "demoted");
    // audits fall on autonomous decisions 3 and 6, so the second audited miss is decision 12+6
    expect(demotedAt).toBe(17);
    expect(r.totals.escaped).toBe(4);
  });

  it("sends low-confidence decisions to a person even when autonomous", () => {
    const cases = mk(14);
    const runs = runsFrom(cases, (c) => c.expert);
    runs.get(1)!.get(cases[13].id)!.confidence = "low";
    const r = replay(cases, runs, noGuard);
    expect(r.steps[13].route).toBe("guardrail");
  });

  it("never-autonomous policy checks everything", () => {
    const cases = mk(30);
    const r = replay(cases, runsFrom(cases, (c) => c.expert), { ...noGuard, neverAutonomous: true });
    expect(r.totals.checkedByPerson).toBe(30);
    expect(r.totals.autonomous).toBe(0);
  });

  it("keeps chapters independent", () => {
    const a = mk(12, "84");
    const b = mk(12, "39").map((c) => ({ ...c, id: c.id.replace("N", "M") }));
    const all = [...a, ...b];
    const r = replay(all, runsFrom(all, (c) => (c.chapter === "39" ? "9999.99.9999" : c.expert)), noGuard);
    expect(r.steps.filter((s) => s.event === "promoted").map((s) => s.chapter)).toEqual(["84"]);
  });
});
