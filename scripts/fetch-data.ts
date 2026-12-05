/**
 * Pulls the public CBP rulings dataset (Hugging Face fklc/cbp-rulings-past-2012, MIT, built from
 * rulings.cbp.gov) and writes the replay set: New York rulings since 2025-01-01 in six chapters
 * that industrial importers deal with, spread evenly over time, one product per ruling.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { asyncBufferFromUrl, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { leakReason } from "../src/leak.ts";
import { Bm25, type Precedent } from "../src/precedents.ts";
import { CODE_RE, type Case } from "../src/types.ts";

export const CHAPTERS: Record<string, string> = {
  "39": "Plastics and articles thereof",
  "73": "Articles of iron or steel",
  "84": "Machinery and mechanical appliances",
  "85": "Electrical machinery and equipment",
  "87": "Vehicles and parts",
  "94": "Furniture, lighting and prefabricated buildings",
};
const PER_CHAPTER = 50;
const SINCE = "2025-01-01";

const meta = await (await fetch("https://datasets-server.huggingface.co/parquet?dataset=fklc/cbp-rulings-past-2012")).json();
const urls: string[] = meta.parquet_files.filter((f: any) => f.split === "train").map((f: any) => f.url);
console.log(`parquet files: ${urls.length}`);

const rows: any[] = [];
for (const url of urls) {
  const file = await asyncBufferFromUrl({ url });
  rows.push(...(await parquetReadObjects({ file, compressors })));
}
console.log(`rows: ${rows.length}`);

const dropped: Record<string, number> = {};
const drop = (why: string) => (dropped[why] = (dropped[why] ?? 0) + 1);
const byChapter: Record<string, Case[]> = {};
const seenRuling = new Set<string>();
const itemCount: Record<string, number> = {};
const sorted = rows
  .filter((r) => String(r.collection).toLowerCase() === "ny")
  .map((r) => ({ ...r, date: String(r.ruling_date).slice(0, 10) }))
  .filter((r) => r.date >= SINCE)
  .sort((a, b) => (a.date + a.ruling_number).localeCompare(b.date + b.ruling_number));

for (const r of sorted) {
  const ruling = String(r.ruling_number);
  itemCount[ruling] = (itemCount[ruling] ?? 0) + 1;
  const code = String(r.hs_code ?? "");
  if (!CODE_RE.test(code)) { drop("not a 10-digit code"); continue; }
  const chapter = code.slice(0, 2);
  if (!CHAPTERS[chapter]) { drop("other chapter"); continue; }
  if (seenRuling.has(ruling)) { drop("second product of a ruling already used"); continue; }
  const description = String(r.product_description ?? "").trim();
  const product = String(r.product_name ?? "").trim();
  if (description.length < 60) { drop("description under 60 characters"); continue; }
  const leak = leakReason(`${product} ${description}`, code);
  if (leak) { drop(`leak: ${leak}`); continue; }
  seenRuling.add(ruling);
  (byChapter[chapter] ??= []).push({
    id: `${ruling}-${itemCount[ruling]}`, ruling, date: r.date, chapter, product, description,
    origin: r.country_of_origin ? String(r.country_of_origin) : null, expert: code,
    url: String(r.source_url ?? `https://rulings.cbp.gov/ruling/${ruling}`),
  });
}

mkdirSync("data", { recursive: true });
const cases: Case[] = [];
const pool: Record<string, number> = {};
for (const [ch, list] of Object.entries(byChapter)) {
  pool[ch] = list.length;
  const step = list.length / Math.min(PER_CHAPTER, list.length);
  for (let i = 0; i < Math.min(PER_CHAPTER, list.length); i++) cases.push(list[Math.floor(i * step)]);
}
cases.sort((a, b) => (a.date + a.id).localeCompare(b.date + b.id));
writeFileSync("data/cases.json", JSON.stringify(cases, null, 1) + "\n");

// Precedent file: 8 earlier rulings per product (any collection, any chapter, dated before the product's ruling)
const corpus: Precedent[] = rows
  .filter((r) => CODE_RE.test(String(r.hs_code ?? "")) && String(r.product_description ?? "").length >= 30)
  .map((r) => ({ ruling: String(r.ruling_number), date: String(r.ruling_date).slice(0, 10), product: String(r.product_name ?? ""), description: String(r.product_description ?? ""), code: String(r.hs_code) }));
const index = new Bm25(corpus);
const precedents: Record<string, Precedent[]> = {};
for (const c of cases) {
  precedents[c.id] = index.search(`${c.product} ${c.description}`, 8, (p) => p.date < c.date && p.ruling !== c.ruling);
}
writeFileSync("data/precedents.json", JSON.stringify(precedents) + "\n");
console.log(`precedents: ${Object.keys(precedents).length} products, corpus ${corpus.length}`);
const summary = {
  source: "https://huggingface.co/datasets/fklc/cbp-rulings-past-2012",
  fetched: new Date().toISOString().slice(0, 10),
  since: SINCE, perChapter: PER_CHAPTER, chapters: CHAPTERS,
  datasetRows: rows.length, nyRowsSince: sorted.length,
  latestRulingInDataset: sorted.at(-1)?.date ?? null,
  eligiblePerChapter: pool, selected: cases.length,
  firstDate: cases[0]?.date, lastDate: cases.at(-1)?.date, dropped,
};
writeFileSync("data/selection.json", JSON.stringify(summary, null, 1) + "\n");
console.log(JSON.stringify(summary, null, 1));
