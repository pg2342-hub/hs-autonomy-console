/**
 * The operator's precedent file: earlier CBP rulings on similar products, the way a broker
 * searches past rulings before classifying. Plain BM25 over product name and description.
 * Only rulings dated before the product's own ruling are eligible, and never its own ruling,
 * so nothing from the answer or from the future reaches the operator.
 */
export interface Precedent {
  ruling: string;
  date: string;
  product: string;
  description: string;
  code: string;
}

const STOP = new Set("a an and are as at be by for from in into is it its of on or that the this to with which made used designed".split(" "));
export function tokens(s: string): string[] {
  return s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
}

export class Bm25 {
  private docs: { p: Precedent; tf: Map<string, number>; len: number }[] = [];
  private df = new Map<string, number>();
  private avg = 0;
  constructor(corpus: Precedent[], private k1 = 1.2, private b = 0.75) {
    for (const p of corpus) {
      const ts = tokens(`${p.product} ${p.description}`);
      const tf = new Map<string, number>();
      for (const t of ts) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.docs.push({ p, tf, len: ts.length });
    }
    this.avg = this.docs.reduce((s, d) => s + d.len, 0) / Math.max(1, this.docs.length);
  }
  search(query: string, k: number, eligible: (p: Precedent) => boolean): Precedent[] {
    const q = [...new Set(tokens(query))];
    const N = this.docs.length;
    const scored: { p: Precedent; s: number }[] = [];
    for (const d of this.docs) {
      if (!eligible(d.p)) continue;
      let s = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        const df = this.df.get(t)!;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += idf * ((f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * d.len) / this.avg)));
      }
      if (s > 0) scored.push({ p: d.p, s });
    }
    scored.sort((a, b) => b.s - a.s);
    const out: Precedent[] = [];
    const seen = new Set<string>();
    for (const { p } of scored) {
      const key = `${p.code}|${p.description.slice(0, 80)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(p);
      if (out.length === k) break;
    }
    return out;
  }
}
