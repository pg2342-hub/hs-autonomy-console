/** The classification operator: one Claude call per product, structured output, nothing in the prompt but the product. */
import type Anthropic from "@anthropic-ai/sdk";
import type { Precedent } from "./precedents.ts";
import { CODE_RE, type Case, type Decision } from "./types.ts";

export const MODEL = "claude-opus-5-5";
export const EFFORT = "medium" as const;

export const SYSTEM = `You are the customs classification operator for a US importer of industrial goods.
For each product you receive, assign the 10-digit Harmonized Tariff Schedule of the United States (HTSUS) statistical reporting number that US Customs and Border Protection would assign at entry.

Work the way an experienced licensed customs broker does:
- Apply the General Rules of Interpretation in order. Start from the heading text and the section and chapter notes, then the subheadings.
- Classify on what the description says the article is, what it is made of, and what it is used for. Do not assume facts the description does not give.
- For parts and accessories, check the section and chapter notes on parts before choosing a parts provision.
- Give the full ten digits in the form dddd.dd.dddd.

Confidence:
- high: the description settles every digit.
- medium: the heading is clear but a later split depends on a fact you had to infer.
- low: two or more headings are plausible on these facts.

Keep the reason to one or two sentences naming the deciding fact.`;

export const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    code: { type: "string", description: "HTSUS number, dddd.dd.dddd" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    reason: { type: "string" },
  },
  required: ["code", "confidence", "reason"],
  additionalProperties: false,
};

export type Mode = "cold" | "precedents";

export function userMessage(c: Case, precedents?: Precedent[]): string {
  const lines: string[] = [];
  if (precedents?.length) {
    lines.push("Earlier CBP rulings on similar products, from your team's precedent file. Use one only where its deciding facts match; the product below may differ on exactly the fact that decides the code.");
    precedents.forEach((p, i) => lines.push(`${i + 1}. ${p.ruling} (${p.date}) ${p.product}: ${p.description} -> ${p.code}`));
    lines.push("");
  }
  lines.push(`Product: ${c.product}`, `Description: ${c.description}`);
  if (c.origin) lines.push(`Country of origin: ${c.origin}`);
  return lines.join("\n");
}

export function requestParams(c: Case, precedents?: Precedent[]): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: MODEL,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: EFFORT, format: { type: "json_schema", schema: OUTPUT_SCHEMA } },
    messages: [{ role: "user", content: userMessage(c, precedents) }],
  };
}

export function parseDecision(id: string, run: number, msg: Anthropic.Message | null, status: Decision["status"]): Decision {
  const usage = msg?.usage;
  const base = {
    id,
    run,
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
  };
  if (!msg || status !== "ok") return { ...base, code: null, confidence: null, reason: "", status };
  if (msg.stop_reason === "refusal") return { ...base, code: null, confidence: null, reason: "", status: "refused" };
  const text = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  try {
    const j = JSON.parse(text);
    const code = String(j.code ?? "").trim();
    const conf = ["high", "medium", "low"].includes(j.confidence) ? j.confidence : null;
    const ok = CODE_RE.test(code);
    return { ...base, code: ok ? code : null, confidence: conf, reason: String(j.reason ?? ""), status: ok ? "ok" : "unparsable" };
  } catch {
    return { ...base, code: null, confidence: null, reason: text.slice(0, 200), status: "unparsable" };
  }
}
