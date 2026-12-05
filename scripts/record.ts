/**
 * Records live operator runs through the Message Batches API (half price; nobody waits on a replay).
 * Usage: tsx scripts/record.ts --mode precedents|cold --runs 1,2,3 [--limit N] [--tag pilot] [--batch <id>]
 * --batch collects the results of a batch that already ran (no new requests, no new spend).
 * Writes runs/<mode>-<n>.json (or runs/<tag>/...) and appends to runs/spend.json.
 */
import Anthropic from "@anthropic-ai/sdk";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { MODEL, parseDecision, requestParams, type Mode } from "../src/operator.ts";
import type { Precedent } from "../src/precedents.ts";
import type { Case, Decision } from "../src/types.ts";

const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const mode = (arg("--mode") ?? "precedents") as Mode;
const tag = arg("--tag");
const dir = tag ? `runs/${tag}` : "runs";
const precedents: Record<string, Precedent[]> = mode === "precedents" ? JSON.parse(readFileSync("data/precedents.json", "utf8")) : {};
const runs = (arg("--runs") ?? "1").split(",").map(Number);
const limit = arg("--limit") ? Number(arg("--limit")) : Infinity;
const cases: Case[] = JSON.parse(readFileSync("data/cases.json", "utf8"));
const pick = Number.isFinite(limit)
  ? cases.filter((_, i) => i % Math.ceil(cases.length / limit) === 0).slice(0, limit)
  : cases;

// Batch prices for this model: half of $4 / $20 per million tokens.
const PRICE = { input: 2 / 1e6, output: 10 / 1e6, cacheRead: 0.1 / 1e6 };

const client = new Anthropic();
const requests = runs.flatMap((run) => pick.map((c) => ({ custom_id: `r${run}__${c.id}`, params: requestParams(c, precedents[c.id]) })));
const existing = arg("--batch");
const batch = existing ? await client.messages.batches.retrieve(existing) : await client.messages.batches.create({ requests });
console.log(`${existing ? "collecting" : "created"} batch ${batch.id}: ${requests.length} requests (${pick.length} cases x runs ${runs.join(",")})`);

let b = batch;
while (b.processing_status !== "ended") {
  await new Promise((r) => setTimeout(r, 30_000));
  b = await client.messages.batches.retrieve(batch.id);
  console.log(`${new Date().toISOString()} ${b.processing_status} processing=${b.request_counts.processing} ok=${b.request_counts.succeeded}`);
}

const out: Record<number, Decision[]> = Object.fromEntries(runs.map((r) => [r, []]));
for await (const res of await client.messages.batches.results(batch.id)) {
  const [r, id] = res.custom_id.slice(1).split("__");
  const run = Number(r);
  if (res.result.type === "succeeded") out[run].push(parseDecision(id, run, res.result.message, "ok"));
  else out[run].push(parseDecision(id, run, null, "errored"));
}

mkdirSync(dir, { recursive: true });
const tokens = { input: 0, output: 0, cacheRead: 0 };
for (const run of runs) {
  const list = out[run].sort((a, b) => a.id.localeCompare(b.id));
  for (const d of list) {
    tokens.input += d.inputTokens;
    tokens.output += d.outputTokens;
    tokens.cacheRead += d.cacheReadTokens;
  }
  const file = { model: MODEL, mode, batch: batch.id, recorded: new Date().toISOString(), cases: list.length, decisions: list };
  writeFileSync(`${dir}/${mode}-${run}.json`, JSON.stringify(file, null, 1) + "\n");
  console.log(`run ${run}: ${list.length} decisions, ${list.filter((d) => d.status !== "ok").length} not usable`);
}
const cost = tokens.input * PRICE.input + tokens.output * PRICE.output + tokens.cacheRead * PRICE.cacheRead;
const spendFile = "runs/spend.json";
const spend = existsSync(spendFile) ? JSON.parse(readFileSync(spendFile, "utf8")) : { entries: [] };
if (!spend.entries.some((e: { batch: string }) => e.batch === batch.id)) spend.entries.push({ batch: batch.id, mode, tag: tag ?? null, date: new Date().toISOString().slice(0, 10), runs, cases: pick.length, requests: requests.length, tokens, usd: Math.round(cost * 100) / 100 });
spend.totalUsd = Math.round(spend.entries.reduce((s: number, e: { usd: number }) => s + e.usd, 0) * 100) / 100;
writeFileSync(spendFile, JSON.stringify(spend, null, 1) + "\n");
console.log(`tokens ${JSON.stringify(tokens)} cost $${cost.toFixed(2)}`);
