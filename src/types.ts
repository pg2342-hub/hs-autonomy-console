/** One product from one CBP New York ruling: what the importer described, and the code CBP decided. */
export interface Case {
  id: string; // ruling number plus item index, e.g. N355895-1
  ruling: string; // CBP ruling number
  date: string; // ruling date, YYYY-MM-DD
  chapter: string; // two-digit HTS chapter of CBP's code: the operator's decision type
  product: string; // product name as stated in the ruling
  description: string; // physical description as stated in the ruling
  origin: string | null; // country of origin, when the ruling states it
  expert: string; // CBP's 10-digit HTSUS code, dddd.dd.dddd
  url: string; // the ruling on rulings.cbp.gov
}

/** What the operator answered for one case on one run. */
export interface Decision {
  id: string;
  run: number;
  code: string | null; // dddd.dd.dddd, or null if the answer was unusable
  confidence: "high" | "medium" | "low" | null;
  reason: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  status: "ok" | "unparsable" | "errored" | "refused";
}

export type Level = 4 | 6 | 8 | 10;

/** How many leading digits of two HTS codes agree: 0, 4, 6, 8 or 10. */
export function agreement(a: string | null, b: string): 0 | Level {
  if (!a) return 0;
  const x = a.replace(/\D/g, "");
  const y = b.replace(/\D/g, "");
  if (x.length !== 10 || y.length !== 10) return 0;
  for (const n of [10, 8, 6, 4] as const) if (x.slice(0, n) === y.slice(0, n)) return n;
  return 0;
}

export const CODE_RE = /^\d{4}\.\d{2}\.\d{4}$/;
