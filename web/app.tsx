import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

type Route = "shadow" | "guardrail" | "audited" | "autonomous";
interface LaneStep { id: string; date: string; route: Route; match: boolean; level: number; event: "promoted" | "demoted" | null; escaped: boolean }
interface Lane { chapter: string; name: string; steps: LaneStep[]; finalState: string; lastWindow: number; bestWindow: number; firstPromoted: string | null; demotions: string[]; agreement8: number; checked: number; escaped: number; n: number }
interface Policy { name: string; decisions: number; checkedByPerson: number; autonomous: number; escaped: number; promotions: number; demotions: number; checkedPct: number; lanes: Lane[] }
interface Detail extends LaneStep { chapter: string; expert: string; code: string | null; confidence: string | null; product: string; description: string; origin: string | null; ruling: string; url: string; reason: string; disagree: boolean; runs: { run: number; code: string | null; confidence: string | null }[] }
interface Data {
  model: string; effort: string; runs: number[];
  selection: { firstDate: string; lastDate: string; selected: number; eligiblePerChapter: Record<string, number>; latestRulingInDataset: string };
  spend: { totalUsd: number } | null;
  policy: { window: number; promoteAt: number; auditEvery: number; demoteWindow: number; demoteMisses: number };
  agreementByRun: { run: number; rows: { chapter: string; name: string; n: number; at4: number; at6: number; at8: number; at10: number }[]; all: { n: number; at4: number; at6: number; at8: number; at10: number } }[];
  consistency: { cases: number; sameLine8: number } | null;
  slices: { name: string; n: number; match8: number; pct: number }[];
  loose: { window: number; promoteAt: number };
  baseline: { agreement: { all: { n: number; at4: number; at6: number; at8: number; at10: number } } } | null;
  comparison: Policy[];
  series: { month: string; decisions: number; autonomous: number; audited: number; guardrail: number; shadow: number; escaped: number }[];
  briefing: { title: string; lines: string[] };
  detail: Detail[];
}

const data: Data = JSON.parse(document.getElementById("data")!.textContent!);
const SHORT: Record<string, string> = { "39": "Plastics", "73": "Iron and steel articles", "84": "Machinery", "85": "Electrical equipment", "87": "Vehicle parts", "94": "Furniture and lighting" };
const ROUTE_LABEL: Record<Route, string> = { shadow: "Checked in shadow", guardrail: "Handed to a person by a guardrail", audited: "Autonomous, audited after", autonomous: "Autonomous, unchecked" };

const t0 = Date.parse(data.selection.firstDate.slice(0, 7) + "-01");
const t1 = Date.parse(data.selection.lastDate.slice(0, 7) + "-01") + 31 * 864e5;
const fmtMonth = (m: string) => new Date(m + "-15").toLocaleString("en-US", { month: "short", year: "2-digit" });
const fmtDate = (d: string) => new Date(d + "T12:00:00").toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" });

function Summary({ p }: { p: Policy }) {
  return (
    <div className="sbar">
      <div><b>{p.checkedByPerson}</b><span>of {p.decisions} checked by a person ({p.checkedPct}%)</span></div>
      <div><b>{p.autonomous}</b><span>went out on their own</span></div>
      <div className={p.escaped ? "hot" : ""}><b>{p.escaped}</b><span>unchecked misses</span></div>
      <div><b>{p.demotions}</b><span>categories handed back</span></div>
    </div>
  );
}

function Lanes({ lanes, sel, onSel }: { lanes: Lane[]; sel: string; onSel: (c: string) => void }) {
  const W = 760, L = 150, R = 12, H = 34, top = 26;
  const x = (d: string) => L + ((Date.parse(d) - t0) / (t1 - t0)) * (W - L - R);
  const months = data.series.map((s) => s.month).filter((_, i) => i % 3 === 0);
  return (
    <svg viewBox={`0 0 ${W} ${top + lanes.length * H + 8}`} className="lanes" role="img" aria-label="Every decision by category over time, coloured by who checked it">
      {months.map((m) => (
        <g key={m}>
          <line x1={x(m + "-01")} x2={x(m + "-01")} y1={top - 6} y2={top + lanes.length * H} className="grid" />
          <text x={x(m + "-01") + 3} y={14} className="ax">{fmtMonth(m)}</text>
        </g>
      ))}
      {lanes.map((l, i) => {
        const y = top + i * H;
        return (
          <g key={l.chapter} className={"lane" + (sel === l.chapter ? " on" : "")} onClick={() => onSel(l.chapter)} style={{ cursor: "pointer" }}>
            <rect x={0} y={y} width={W} height={H} className="hit" />
            <text x={0} y={y + 21} className="lname">{l.chapter} {SHORT[l.chapter]}</text>
            {l.steps.map((s, j) => {
              const cx = x(s.date);
              if (s.route === "autonomous") return <rect key={j} x={cx - 2} y={y + 9} width={4} height={16} rx={1} className={s.escaped ? "t esc" : "t auto"} />;
              if (s.route === "audited") return <rect key={j} x={cx - 2} y={y + 9} width={4} height={16} rx={1} className={s.match ? "t aud" : "t audmiss"} />;
              return <rect key={j} x={cx - 2} y={y + 12} width={4} height={10} rx={1} className={s.match ? "t chk" : "t chkmiss"} />;
            })}
            {l.steps.filter((s) => s.event).map((s, j) => (
              <path key={"e" + j} d={s.event === "promoted" ? `M${x(s.date)},${y + 5} l4,-5 l4,5 z` : `M${x(s.date)},${y + 29} l4,5 l4,-5 z`} transform="translate(-4,0)" className={s.event === "promoted" ? "up" : "down"} />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function App() {
  const [pi, setPi] = useState(data.comparison.length - 2);
  const shippedIdx = data.comparison.length - 1;
  const [sel, setSel] = useState("94");
  const [filter, setFilterRaw] = useState<"all" | "miss" | "escaped" | "guard">("all");
  const [shown, setShown] = useState(25);
  const setFilter = (f: "all" | "miss" | "escaped" | "guard") => { setFilterRaw(f); setShown(25); };
  const p = data.comparison[pi];
  const lane = p.lanes.find((l) => l.chapter === sel)!;
  const main = data.comparison[data.comparison.length - 1];
  const a1 = data.agreementByRun[0];
  const detail = useMemo(() => {
    const byId = new Map(p.lanes.flatMap((l) => l.steps.map((st) => [st.id, st] as const)));
    return data.detail.map((x) => { const st = byId.get(x.id); return st ? { ...x, route: st.route, escaped: st.escaped } : x; });
  }, [pi]);
  const rows = useMemo(() => {
    let d = detail;
    if (filter === "miss") d = d.filter((x) => !x.match);
    if (filter === "escaped") d = d.filter((x) => x.escaped);
    if (filter === "guard") d = d.filter((x) => x.route === "guardrail");
    return d;
  }, [filter, detail]);
  const counts = { all: detail.length, miss: detail.filter((x) => !x.match).length, escaped: detail.filter((x) => x.escaped).length, guard: detail.filter((x) => x.route === "guardrail").length };

  return (
    <>
      <div className="head">
        <h1>Tariff classification autonomy console</h1>
        <p className="lead">A customs classification operator runs in shadow on {data.selection.selected} real CBP rulings, product category by product category. A category goes autonomous only after it keeps landing on the same duty line as CBP, and audits hand it back when it starts missing. On this public data no category clears the shipped bar, and the looser bars show what that bar prevents.</p>
      </div>

      <section className="verdict" aria-labelledby="v-h">
        <div className="vhead"><h2 id="v-h">Same {main.decisions} decisions, {data.comparison.length} ways to run them</h2><p>Match: <b>same 8-digit duty line as CBP</b></p></div>
        <div className="pad">
          <div className="seg" role="radiogroup" aria-label="How the operator is run">
            {data.comparison.map((c, i) => (
              <button key={c.name} type="button" role="radio" aria-checked={i === pi} onClick={() => setPi(i)}>{c.name}</button>
            ))}
          </div>
          <p className="pnote">{pi === shippedIdx
            ? `The shipped bar. No category reached ${data.policy.promoteAt} of ${data.policy.window} in any window (best was ${Math.max(...p.lanes.map((l) => l.bestWindow))}), so every decision stays with a person until the operator improves.`
            : pi === 0 ? "No autonomy at all: the baseline a customer starts from." : `A looser bar, shown for comparison. The shipped console uses ${data.policy.promoteAt} of the last ${data.policy.window}.`}</p>
          <Summary p={p} />
          <div className="board">
            {p.lanes.map((l) => (
              <button key={l.chapter} type="button" className={"tile" + (sel === l.chapter ? " sel" : "")} onClick={() => setSel(l.chapter)} aria-pressed={sel === l.chapter}>
                <span className="tn">Chapter {l.chapter}</span>
                <b>{SHORT[l.chapter]}</b>
                <span className={"badge " + (l.finalState === "autonomous" ? "go" : "shadow")}>{l.finalState === "autonomous" ? "AUTONOMOUS" : "SHADOW"}</span>
                <span className="tm">{l.checked} of {l.n} checked, {l.escaped} unchecked {l.escaped === 1 ? "miss" : "misses"}</span>
                {pi === shippedIdx && <span className="tm">Best {data.policy.window} in a row: {l.bestWindow} matched, bar is {data.policy.promoteAt}</span>}
              </button>
            ))}
          </div>
          <div className="tdetail">
            <p><b>{lane.name}.</b> Matched CBP's duty line on {lane.agreement8} of {lane.n}. {lane.firstPromoted ? `First went autonomous ${fmtDate(lane.firstPromoted)}.` : "Never went autonomous."} {lane.demotions.length ? `Handed back ${lane.demotions.length === 1 ? "once" : lane.demotions.length + " times"} (${lane.demotions.map(fmtDate).join(", ")}).` : ""}</p>
            <div className="strip50" role="group" aria-label={`${lane.name}: every decision in order`}>
              {lane.steps.map((s) => (
                <span key={s.id} title={`${s.id} ${s.date}: ${ROUTE_LABEL[s.route]}, ${s.match ? "match" : "miss"}`} className={"c " + s.route + (s.match ? "" : " miss") + (s.escaped ? " esc" : "")} />
              ))}
            </div>
          </div>
        </div>
        <div className="legend">
          <span><i className="c shadow" />Checked, match</span>
          <span><i className="c shadow miss" />Checked, miss</span>
          <span><i className="c autonomous" />Out on its own, match</span>
          <span><i className="c autonomous esc" />Out on its own, miss</span>
          <span>Audited and guardrail decisions count as checked.</span>
        </div>
      </section>

      <div className="layout">
        <div className="content">
          <h2 id="lanes">Every decision over time</h2>
          <p className="ch">Showing: {p.name}</p>
          <p className="point">Each tick is one product, placed on its ruling date. Short ticks were checked by a person; tall ticks went out without one. Triangles mark a category going autonomous (up) or being handed back (down). Select a lane to open it above.</p>
          <div className="lanewrap"><Lanes lanes={p.lanes} sel={sel} onSel={setSel} /></div>
          <div className="legend inline">
            <span><i className="lg chk" />Checked, match</span><span><i className="lg chkmiss" />Checked, miss</span><span><i className="lg auto" />Unchecked, match</span><span><i className="lg esc" />Unchecked, miss</span><span><i className="lg aud" />Audited</span>
          </div>

          <h2 id="briefing">Monthly note to the ops lead</h2>
          <div className="brief">
            <h3>{data.briefing.title}</h3>
            {data.briefing.lines.map((l, i) => <p key={i}>{l}</p>)}
            <p className="fine">Written from the replay numbers by code, no model call.</p>
          </div>

          <h2 id="rule">The rule</h2>
          <div className="rule">
            <div>
              <h3>Shadow</h3>
              <p>Every decision is checked by a person before entry.</p>
              <ul>
                <li>Goes autonomous when {data.policy.promoteAt} of the last {data.policy.window} checked decisions match CBP's duty line.</li>
                <li>Each category earns it separately.</li>
              </ul>
            </div>
            <div>
              <h3>Autonomous</h3>
              <p>Decisions go out unchecked, with three brakes.</p>
              <ul>
                <li>Low confidence goes to a person.</li>
                {data.runs.length > 1 && <li>Repeat runs that land on different lines go to a person.</li>}
                <li>Every {ordinal(data.policy.auditEvery)} decision is audited; {data.policy.demoteMisses} misses in the last {data.policy.demoteWindow} checks hand the category back.</li>
              </ul>
            </div>
          </div>

          <h2 id="agreement">How often it lands on CBP's line</h2>
          <div className="scroll">
            <table className="t">
              <thead><tr><th>Chapter</th><th className="r">Heading (4)</th><th className="r">Subheading (6)</th><th className="r">Duty line (8)</th><th className="r">Full code (10)</th></tr></thead>
              <tbody>
                {a1.rows.map((r) => (
                  <tr key={r.chapter}><td>{r.chapter} {SHORT[r.chapter]}</td><td className="r n">{r.at4}/{r.n}</td><td className="r n">{r.at6}/{r.n}</td><td className="r n">{r.at8}/{r.n}</td><td className="r n">{r.at10}/{r.n}</td></tr>
                ))}
                <tr className="tot"><td>All</td><td className="r n">{a1.all.at4}/{a1.all.n}</td><td className="r n">{a1.all.at6}/{a1.all.n}</td><td className="r n">{a1.all.at8}/{a1.all.n}</td><td className="r n">{a1.all.at10}/{a1.all.n}</td></tr>
              </tbody>
            </table>
          </div>
          {data.consistency && <p className="note">Across {data.runs.length} runs of the same {data.consistency.cases} products, the operator landed on the same duty line every time for {data.consistency.sameLine8}. The rest are the ones the disagreement guardrail sends to a person.</p>}

          <h2 id="slices">Where the misses are</h2>
          <p className="point">The operator's own signals sort its work. Products it called high confidence, and that landed on the same line in all {data.runs.length} runs, match CBP far more often than the rest. At 89% that slice is still below the shipped bar, so it is the one to test first on a team's own data, and the rest is where a person's time pays off.</p>
          <div className="scroll">
            <table className="t">
              <thead><tr><th>Slice</th><th className="r">Products</th><th className="r">Duty line matches</th><th className="r">Rate</th></tr></thead>
              <tbody>
                {data.slices.map((s) => (
                  <tr key={s.name}><td>{s.name}</td><td className="r n">{s.n}</td><td className="r n">{s.match8}</td><td className="r n">{s.pct}%</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          {data.baseline && (
            <>
              <h2 id="precedents">What the precedent file adds</h2>
              <p className="point">Each product is sent with eight earlier CBP rulings on similar products, found by text search and dated before its own ruling, the way a broker checks past rulings first. The same products run once without them.</p>
              <div className="scroll">
                <table className="t">
                  <thead><tr><th>Same {a1.all.n} products</th><th className="r">Heading (4)</th><th className="r">Duty line (8)</th><th className="r">Full code (10)</th></tr></thead>
                  <tbody>
                    <tr><td>Without precedents</td><td className="r n">{data.baseline.agreement.all.at4}</td><td className="r n">{data.baseline.agreement.all.at8}</td><td className="r n">{data.baseline.agreement.all.at10}</td></tr>
                    <tr><td>With precedents (run 1)</td><td className="r n">{a1.all.at4}</td><td className="r n">{a1.all.at8}</td><td className="r n">{a1.all.at10}</td></tr>
                  </tbody>
                </table>
              </div>
            </>
          )}

          <h2 id="decisions">Every decision</h2>
          <p className="ch">Routes under: {p.name}</p>
          <div className="seg" role="radiogroup" aria-label="Filter decisions">
            {([["all", "All"], ["miss", "Misses"], ["escaped", "Unchecked misses"], ["guard", "Guardrail"]] as const).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={filter === k} onClick={() => setFilter(k)}>{label}&nbsp; <span>{counts[k]}</span></button>
            ))}
          </div>
          <div className="scroll">
            <table className="t" id="cases">
              <thead><tr><th>Ruling</th><th>Product</th><th>CBP</th><th>Operator</th><th>Route</th></tr></thead>
              <tbody>
                {rows.slice(0, shown).map((d) => (
                  <tr key={d.id}>
                    <td className="n nw"><a href={d.url}>{d.ruling}</a><div className="ch">{d.date}</div></td>
                    <td className="tx">{d.product}<details><summary>Description</summary><p>{d.description}{d.origin ? ` Origin: ${d.origin}.` : ""}</p><p className="ch">Operator: {d.reason}</p></details></td>
                    <td className="n">{d.expert}</td>
                    <td className="n">{d.code ?? "none"}<div className="ch">{d.level ? `${d.level} digits agree` : "heading differs"}{d.confidence ? `, ${d.confidence}` : ""}</div></td>
                    <td><span className={"v " + (d.match ? "ok" : "bad")}>{d.match ? "Match" : "Miss"}</span><div className="ch">{ROUTE_LABEL[d.route as Route]}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > shown && (
            <button type="button" className="pill more" onClick={() => setShown(shown + 50)}>Show {Math.min(50, rows.length - shown)} more of {rows.length - shown}</button>
          )}
        </div>

        <aside className="side" aria-label="About this build">
          <nav aria-label="On this page">
            <a href="#lanes">Every decision over time</a><a href="#briefing">Monthly note</a><a href="#rule">The rule</a><a href="#agreement">Agreement by chapter</a><a href="#slices">Where the misses are</a>{data.baseline && <a href="#precedents">Precedent file</a>}<a href="#decisions">Every decision</a>
          </nav>
          <div>
            <h3>Data</h3>
            <p>{data.selection.selected} products from real CBP New York classification rulings dated {fmtDate(data.selection.firstDate)} to {fmtDate(data.selection.lastDate)}, 50 per chapter, from the public fklc/cbp-rulings-past-2012 dataset built from rulings.cbp.gov. The operator sees only the product name, description and origin; CBP's code is the answer key. Nothing is synthetic. Rulings before the model's training cutoff may have been seen in training.</p>
          </div>
          <div>
            <h3>Model and cost</h3>
            <p>{data.model}, effort {data.effort}, {data.runs.length} runs per product through the Message Batches API{data.spend ? `, $${data.spend.totalUsd.toFixed(2)} in total` : ""}.</p>
          </div>
          <div>
            <h3>Run it yourself</h3>
            <p>Node 22. The replay and page need no API key.</p>
            <pre>npm ci{"\n"}npm test{"\n"}npm run report{"\n"}npm run build-page</pre>
          </div>
          <div><a className="pill" href="https://github.com/pg2342-hub/tariff-autonomy-console">Code on GitHub</a></div>
        </aside>
      </div>
    </>
  );
}

function ordinal(n: number) {
  return n === 2 ? "second" : n === 3 ? "third" : n === 4 ? "fourth" : `${n}th`;
}

createRoot(document.getElementById("app")!).render(<App />);
