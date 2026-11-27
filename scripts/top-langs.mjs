#!/usr/bin/env node
// Renders profile/top-langs.svg from repositories the user contributed to.
// github-readme-stats' top-langs card only counts repos the user owns
// (`ownerAffiliations: OWNER`), so contribution-heavy accounts see an
// unrepresentative mix. This aggregates language bytes across commits and
// pull requests instead.
// ponytail: byte-weighted, 5 pages max; switch to commit weighting if
// byte size misrepresents actual work.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

const API = "https://api.github.com/graphql";
const MAX_PAGES = 5;
const CARD_WIDTH = 470;
const PAD = 25;
const BAR_WIDTH = CARD_WIDTH - PAD * 2;
const ROW_HEIGHT = 26;
const HEADER_HEIGHT = 66;
const FALLBACK_COLOR = "#8b949e";

const QUERY = `
  query ($login: String!, $after: String) {
    user(login: $login) {
      repositoriesContributedTo(
        first: 100
        after: $after
        includeUserRepositories: true
        contributionTypes: [COMMIT, PULL_REQUEST]
      ) {
        pageInfo { hasNextPage endCursor }
        nodes {
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges { size node { name color } }
          }
        }
      }
    }
  }
`;

/** Sums language bytes across repo nodes, largest first. */
export function aggregate(repoNodes) {
  const sizes = new Map();
  for (const repo of repoNodes) {
    for (const edge of repo?.languages?.edges ?? []) {
      const name = edge?.node?.name;
      if (!name || typeof edge.size !== "number") continue;
      const current = sizes.get(name) ?? { size: 0, color: edge.node.color };
      current.size += edge.size;
      if (!current.color && edge.node.color) current.color = edge.node.color;
      sizes.set(name, current);
    }
  }
  return [...sizes.entries()]
    .map(([name, { size, color }]) => ({ name, size, color }))
    .sort((a, b) => b.size - a.size);
}

const escapeXml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[char],
  );

/** Renders a bargraph card; percentages are relative to the languages shown. */
export function renderSvg(languages, maxLanguages = 8) {
  const shown = languages.slice(0, maxLanguages);
  const total = shown.reduce((sum, language) => sum + language.size, 0);
  const rows = shown.length || 1;
  const height = HEADER_HEIGHT + rows * ROW_HEIGHT + 12;

  const body = shown.length
    ? shown
        .map((language, index) => {
          const y = HEADER_HEIGHT + index * ROW_HEIGHT;
          const share = total > 0 ? language.size / total : 0;
          const width = Math.max(2, BAR_WIDTH * share).toFixed(1);
          return [
            `<text x="${PAD}" y="${y + 9}" class="lang">${escapeXml(language.name)}</text>`,
            `<text x="${CARD_WIDTH - PAD}" y="${y + 9}" class="pct" text-anchor="end">${(share * 100).toFixed(2)}%</text>`,
            `<rect x="${PAD}" y="${y + 13}" width="${BAR_WIDTH}" height="6" rx="3" fill="#e8e8e8"/>`,
            `<rect x="${PAD}" y="${y + 13}" width="${width}" height="6" rx="3" fill="${escapeXml(language.color ?? FALLBACK_COLOR)}"/>`,
          ].join("\n      ");
        })
        .join("\n      ")
    : `<text x="${PAD}" y="${HEADER_HEIGHT + 9}" class="lang">No language data</text>`;

  const summary = shown
    .map((language) => {
      const share = total > 0 ? (language.size / total) * 100 : 0;
      return `${language.name} ${share.toFixed(2)}%`;
    })
    .join(", ");

  return `<svg width="${CARD_WIDTH}" height="${height}" viewBox="0 0 ${CARD_WIDTH} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="tl-title">
  <title id="tl-title">Top languages across contributed repositories</title>
  <desc>${escapeXml(summary || "No language data")}</desc>
  <style>
    .header { font: 600 18px 'Segoe UI', Ubuntu, sans-serif; fill: #2f80ed; }
    .sub { font: normal 12px 'Segoe UI', Ubuntu, sans-serif; fill: #8b949e; }
    .lang { font: 600 12px 'Segoe UI', Ubuntu, sans-serif; fill: #333333; }
    .pct { font: 400 12px ui-monospace, SFMono-Regular, Menlo, monospace; fill: #666666; }
  </style>
  <rect x="0.5" y="0.5" width="${CARD_WIDTH - 1}" height="${height - 1}" rx="4.5" fill="#ffffff" stroke="#e4e4e4"/>
  <text x="${PAD}" y="30" class="header">Most Used Languages</text>
  <text x="${PAD}" y="48" class="sub">across repositories you contributed to</text>
      ${body}
</svg>
`;
}

async function fetchContributedRepos(token, login) {
  const nodes = [];
  let after = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await fetch(API, {
      method: "POST",
      headers: {
        Authorization: `bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "top-langs-card",
      },
      body: JSON.stringify({ query: QUERY, variables: { login, after } }),
    });

    if (!response.ok) {
      throw new Error(`GitHub API ${response.status}: ${await response.text()}`);
    }

    const payload = await response.json();
    if (payload.errors?.length) {
      throw new Error(`GitHub API: ${JSON.stringify(payload.errors)}`);
    }

    const connection = payload.data?.user?.repositoriesContributedTo;
    if (!connection) {
      throw new Error(`No contributed repositories returned for "${login}"`);
    }

    nodes.push(...connection.nodes.filter(Boolean));
    if (!connection.pageInfo.hasNextPage) break;
    after = connection.pageInfo.endCursor;
  }

  return nodes;
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const login = process.env.GITHUB_LOGIN;
  if (!token) throw new Error("GITHUB_TOKEN is required");
  if (!login) throw new Error("GITHUB_LOGIN is required");

  const output = process.env.OUT || "profile/top-langs.svg";
  const maxLanguages = Number(process.env.MAX_LANGS || 8);

  const repos = await fetchContributedRepos(token, login);
  const languages = aggregate(repos);
  const svg = renderSvg(languages, maxLanguages);

  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, svg);
  console.log(
    `wrote ${output}: ${Math.min(languages.length, maxLanguages)} languages from ${repos.length} contributed repos`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
