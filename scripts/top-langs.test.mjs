import assert from "node:assert/strict";
import { aggregate, renderSvg } from "./top-langs.mjs";

const edge = (name, size, color = "#000000") => ({ size, node: { name, color } });

const repos = [
  { languages: { edges: [edge("Go", 900), edge("JavaScript", 100)] } },
  { languages: { edges: [edge("Go", 1000)] } },
  { languages: { edges: [] } },
  { languages: null },
];

const languages = aggregate(repos);
assert.deepEqual(
  languages.map((language) => language.name),
  ["Go", "JavaScript"],
);
assert.equal(languages[0].size, 1900);

const svg = renderSvg(languages, 8);
assert.match(svg, />Go</);
assert.match(svg, />95\.00%</);
assert.match(svg, /<\/svg>/);

assert.match(renderSvg([], 8), /No language data/);

console.log("top-langs ok");
