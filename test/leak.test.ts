import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { leakReason } from "../src/leak.ts";
import { SYSTEM, userMessage } from "../src/operator.ts";
import type { Case } from "../src/types.ts";

const cases: Case[] = JSON.parse(readFileSync("data/cases.json", "utf8"));

describe("the operator never sees CBP's answer", () => {
  it("has the replay set", () => {
    expect(cases.length).toBe(300);
  });

  it.each(cases.map((c) => [c.id, c] as const))("%s: input carries no code or classification language", (_id, c) => {
    const msg = userMessage(c);
    expect(leakReason(msg, c.expert)).toBeNull();
    expect(msg).not.toContain(c.expert);
    expect(msg).not.toContain(c.expert.slice(0, 7)); // dddd.dd
    expect(msg).not.toContain(c.ruling);
  });

  it("system prompt names no code", () => {
    expect(SYSTEM).not.toMatch(/\d{4}\.\d{2}/);
  });
});

describe("leak rules catch the obvious cases", () => {
  it("flags a tariff number", () => expect(leakReason("steel bracket, 7326.90.8688", "7326.90.8688")).not.toBeNull());
  it("flags classification words", () => expect(leakReason("classified as a part of a seat", "9401.99.9081")).not.toBeNull());
  it("passes a plain description", () => expect(leakReason("A steel bracket used to mount a shelf.", "7326.90.8688")).toBeNull());
});
