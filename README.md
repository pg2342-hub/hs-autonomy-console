# Tariff classification autonomy console

Demo page: https://pranavgudise.dev/tariff-autonomy-console/

A customs classification operator runs in shadow on 300 real CBP rulings, and the console decides, product category by product category, when it has earned the right to classify without a person checking. A category goes autonomous only after it keeps landing on the same 8-digit duty line as CBP. Once it is out on its own, guardrails send doubtful decisions back to a person and audits hand the category back when it starts missing. On this public data no category clears the shipped bar, so those brakes only show up under the looser comparison rules on the demo page.

## What it found

The operator (claude-opus-5-5, three runs per product, with a precedent file of earlier rulings) matched CBP's duty line on 208 of 300 products. That is not good enough for a whole category to run on its own, and the console holds every category in shadow under the shipped rule (19 of the last 20 checked decisions must match).

Looser rules show why the bar matters. On the same 300 decisions:

| Rule | Went out without a person | Unchecked wrong duty lines |
|---|---|---|
| Check every decision | 0 | 0 |
| One switch for everything, 11 of last 12 | 66 | 20 |
| Per category, 11 of last 12 | 23 | 12 |
| Per category, 11 of 12, guardrails | 17 | 7 |
| **Per category, 19 of 20, guardrails (shipped)** | **0** | **0** |

The operator's own signals sort its work well. Products it called high confidence, and that landed on the same line in all three runs, matched CBP 70 of 79 times (89%). Products where the runs disagreed matched 15 of 45 times. At 89% that slice is still below the 19-of-20 bar, so it is the one to test first on a real team's data.

The precedent file helps. Sending eight earlier CBP rulings on similar products with each request lifted duty line matches from 169 of 300 (one run without them) to 204 to 208 (three runs with them). Many of those precedents are near-identical earlier rulings for the same importer, which is what a team's own history looks like.

## Data

- Cases: CBP New York classification rulings from the public [fklc/cbp-rulings-past-2012](https://huggingface.co/datasets/fklc/cbp-rulings-past-2012) dataset (MIT), built from rulings.cbp.gov. 50 rulings per chapter for chapters 39, 73, 84, 85, 87 and 94, dated Jan 2, 2025 to Jul 16, 2026, spread across the period, one product per ruling.
- The operator sees only the product name, description and origin. CBP's code is the answer key. A test checks every case for leaked codes or classification wording.
- Precedents: BM25 text search over the full dataset, 8 per product, always dated before the product's own ruling and never the ruling itself. A test checks this on every case.
- Nothing is synthetic. Rulings dated before the model's training cutoff may have been seen in training.

## How it works

- `scripts/fetch-data.ts` pulls the dataset and builds the replay set and precedent file.
- `scripts/record.ts` sends each product to the operator through the Message Batches API with structured output and saves every decision to `runs/`.
- `src/ladder.ts` replays the recorded decisions in date order under a policy: shadow until the bar is met, then autonomous with a low-confidence guardrail, a runs-disagree guardrail, an audit of every third decision, and demotion after 2 misses in the last 6 checks.
- `scripts/report.ts` runs every policy over the same decisions and writes `docs/data.json`, including a monthly note for the ops lead written by code.
- `scripts/build-page.ts` bundles the React page in `web/` into `docs/index.html`.

The disagreement guardrail needs three runs per decision, which triples model cost per decision; a production version would only run the extra two when the first run is not high confidence. Live runs happen in GitHub Actions (`live.yml`) with the API key as a repository secret. Total model spend for every recorded run was $11.16.

## Run it yourself

Node 22. The replay and the page use the recorded runs and need no API key.

```
npm ci
npm test
npm run report
npm run build-page
```
