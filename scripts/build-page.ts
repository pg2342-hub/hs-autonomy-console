/**
 * Builds docs/index.html: bundles web/app.tsx, inlines docs/data.json and adds the shared
 * pranavgudise.dev chrome (same output as build-standards/templates/demo_chrome.py).
 * --check fails if the committed page differs from a fresh build.
 */
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";

const REPO = "tariff-autonomy-console";
const SITE = "https://pranavgudise.dev/";
const MARK =
  '<svg class="demo-mark" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.25"/>' +
  '<g class="n"><path class="f" d="M15.5 8.5 L 13.4 13.4 L 8.5 15.5 L 10.6 10.6 Z"/></g>' +
  '<circle class="p" cx="12" cy="12" r=".7"/></svg>';

function chrome(page: string): string {
  const head =
    '<!-- demo-chrome --><meta name="theme-color" content="#ffffff">' +
    `<link rel="icon" href="${SITE}favicon.svg" type="image/svg+xml">` +
    '<link rel="stylesheet" href="https://pranavgudise.dev/kit/demo.css"><!-- /demo-chrome -->\n';
  const top =
    `<!-- demo-chrome --><header class="demo-top"><a class="demo-brand" href="${SITE}">${MARK}` +
    `<span>Pranav Gudise</span></a><a class="pill" href="https://github.com/pg2342-hub/${REPO}">` +
    "Code on GitHub</a></header><!-- /demo-chrome -->\n";
  const foot =
    `<!-- demo-chrome --><footer class="demo-foot"><span>A working build by ` +
    `<a href="${SITE}">Pranav Gudise</a>. Synthetic or public data only.</span>` +
    `<a href="https://github.com/pg2342-hub/${REPO}">github.com/pg2342-hub/${REPO}</a></footer>` +
    "<!-- /demo-chrome -->\n";
  return page
    .replace(/(<head[^>]*>)/i, (m) => m + "\n" + head)
    .replace(/(<body[^>]*>)/i, (m) => m + "\n" + top)
    .replace(/(<\/body>)/i, (m) => foot + m);
}

const out = await build({ entryPoints: ["web/app.tsx"], bundle: true, minify: true, write: false, format: "iife", target: "es2020", define: { "process.env.NODE_ENV": '"production"' }, legalComments: "none" });
const bundle = out.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const dataText = readFileSync("docs/data.json", "utf8").trim().replace(/</g, "\\u003c");
const data = JSON.parse(readFileSync("docs/data.json", "utf8"));
const main = data.comparison[data.comparison.length - 1];
const desc = `A customs classification operator replayed on ${main.decisions} real CBP rulings: per-category autonomy left ${main.checkedByPerson} decisions for a person and ${main.escaped} unchecked misses.`;
const page = chrome(
  readFileSync("docs/template.html", "utf8")
    .replace("__DESCRIPTION__", desc)
    .replace("__DATA__", () => dataText)
    .replace("__BUNDLE__", () => bundle),
);
if (process.argv.includes("--check")) {
  const cur = readFileSync("docs/index.html", "utf8");
  if (cur !== page) {
    console.error("docs/index.html is stale: run npm run build-page");
    process.exit(1);
  }
  console.log("docs/index.html is current");
} else {
  writeFileSync("docs/index.html", page);
  writeFileSync("docs/.nojekyll", "");
  console.log(`docs/index.html ${Math.round(page.length / 1024)} KB`);
}
