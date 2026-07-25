#!/usr/bin/env node
// Copies docs/*.md (canonical source) into src/content/docs/, adding
// Starlight frontmatter and rewriting same-directory .md links to slugs.
// Also generates API reference pages from doc comments for the rules,
// session, dsl, and scenario packages via tools/gendoc. Run via `npm run sync`
// or automatically before dev/build.

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

const execFileAsync = promisify(execFile);

const siteRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repoRoot = path.dirname(siteRoot);
const sourceDir = path.join(repoRoot, "docs");
const targetDir = path.join(siteRoot, "src", "content", "docs");
const gendocDir = path.join(siteRoot, "tools", "gendoc");

// Astro's markdown pipeline doesn't rewrite the `base` prefix into
// cross-page links that include a #fragment (verified: a plain
// "/tutorial/" link gets the base prefix, but "/tutorial/#anchor" does
// not), so pages generated here bake the configured base path into every
// internal link themselves instead of relying on Astro to do it.
const { base } = await import(path.join(siteRoot, "site-config.mjs"));
const basePath = base.replace(/\/$/, "");

// slug, source filename, sidebar order, description.
const pages = [
  {
    slug: "index",
    source: "README.md",
    order: 0,
    title: "Gess documentation",
    description:
      "A Go rules engine with a Rete-based runtime and .gess compiler.",
  },
  {
    slug: "tutorial",
    source: "TUTORIAL.md",
    order: 1,
    title: "Gess tutorial",
    description:
      "Write templates, facts, rules, and queries in .gess, compile with gessc, and run the generated ruleset.",
  },
  {
    slug: "concepts",
    source: "concepts.md",
    order: 2,
    title: "Core concepts",
    description:
      "Templates, facts, rules, activations, the agenda, sessions, rulesets, and queries.",
  },
  {
    slug: "gess-language",
    source: "gess-language.md",
    order: 3,
    title: "The .gess language reference",
    description:
      "Modules, globals, functions, templates, facts, rules, queries, actions, expressions, limits, and errors.",
  },
  {
    slug: "go-api",
    source: "go-api.md",
    order: 4,
    title: "Go API guide",
    description:
      "Building templates, rules, queries, actions, pure functions, and portable scenario, report, and value JSON with the rules, session, dsl, and scenario packages.",
  },
  {
    slug: "session-lifecycle",
    source: "session-lifecycle.md",
    order: 5,
    title: "Session lifecycle",
    description:
      "Mutations, runs, queries, inspection, durable state, forks, events, focus, and ruleset replacement.",
  },
  {
    slug: "executable-semantics",
    source: "executable-semantics.md",
    order: 6,
    title: "Executable semantics",
    description:
      "Evaluation, condition, ordering, lifecycle, and differential verification semantics.",
  },
  {
    slug: "cli",
    source: "cli.md",
    order: 7,
    title: "Command-line tools",
    description: "The Gess REPL, compiler, formatter, and MCP server.",
  },
  {
    slug: "advanced",
    source: "advanced.md",
    order: 8,
    title: "Advanced behavior",
    description:
      "The Rete runtime, predicate placement, aggregates, higher-order conditions, logical support, explanations, backward chaining, and focus.",
  },
  {
    slug: "examples",
    source: "examples.md",
    order: 9,
    title: "Examples map",
    description: "What each example demonstrates and where to start.",
  },
  {
    slug: "diagnostics-json",
    source: "diagnostics-json.md",
    order: 10,
    title: "Runtime diagnostics JSON",
    description:
      "Versioned graph, memory, agenda, terminal, aggregate, query, truth-maintenance, and backchain reports.",
  },
  {
    slug: "explain-json",
    source: "explain-json.md",
    order: 11,
    title: "Explain JSON",
    description:
      "The versioned, one-way JSON contract for derivations, why-not reports, and counterfactual runs.",
  },
  {
    slug: "value-json",
    source: "value-json.md",
    order: 12,
    title: "Value JSON",
    description:
      "The lossless, deterministic typed-value contract shared by scenarios, reports, Workbench, and MCP.",
  },
  {
    slug: "scenario-report-json",
    source: "scenario-report-json.md",
    order: 13,
    title: "Scenario and report JSON",
    description:
      "Strict, versioned, byte-deterministic artifacts for portable scenario inputs and run reports.",
  },
  {
    slug: "contributing",
    source: "contributing.md",
    order: 14,
    title: "Developer guide",
    description:
      "Repository layout, engine architecture, tests, benchmarks, and the documentation workflow.",
  },
  {
    slug: "tutorial-workshop",
    source: "README.md",
    sourceDir: path.join("..", "tutorial"),
    editSourcePath: "tutorial/README.md",
    order: 19,
    title: "Interactive tutorial workshop",
    description:
      "Run the local browser or terminal workshop for the vulnerability response scenario.",
  },
];

// API reference pages, generated by tools/gendoc from Go doc comments
// rather than copied from a docs/ source file.
const apiPackages = [
  {
    slug: "reference/rules",
    pkgDir: "rules",
    importPath: "github.com/cpcf/gess/rules",
    order: 15,
    title: "rules package reference",
    description: "Generated API reference for github.com/cpcf/gess/rules.",
  },
  {
    slug: "reference/session",
    pkgDir: "session",
    importPath: "github.com/cpcf/gess/session",
    order: 16,
    title: "session package reference",
    description: "Generated API reference for github.com/cpcf/gess/session.",
  },
  {
    slug: "reference/dsl",
    pkgDir: "dsl",
    importPath: "github.com/cpcf/gess/dsl",
    order: 17,
    title: "dsl package reference",
    description: "Generated API reference for github.com/cpcf/gess/dsl.",
  },
  {
    slug: "reference/scenario",
    pkgDir: "scenario",
    importPath: "github.com/cpcf/gess/scenario",
    order: 18,
    title: "scenario package reference",
    description: "Generated API reference for github.com/cpcf/gess/scenario.",
  },
];

// Keyed by "<repo-relative-dir>/<filename>", since more than one source
// directory can contain a file with the same name (docs/README.md and
// tutorial/README.md both exist).
const repoDirFor = (page) =>
  page.sourceDir ? path.basename(page.sourceDir) : "docs";
const slugBySource = new Map(
  pages.map((page) => [`${repoDirFor(page)}/${page.source}`, page.slug]),
);

function stripLeadingH1(body) {
  return body.replace(/^#\s+.*\r?\n+/, "");
}

// Rewrites same-repo relative .md links (e.g. "concepts.md",
// "../docs/concepts.md", "../tutorial/README.md") to the site slug for
// that source file, disambiguating by directory since filenames like
// README.md are not unique across docs/ and tutorial/.
function rewriteRelativeLinks(body, ownDir) {
  return body.replace(
    /\]\((\.\.?\/)*((?:docs|tutorial)\/)?([A-Za-z0-9_.-]+)\.md(#[^)]*)?\)/g,
    (match, _dots, dirPrefix, name, anchor = "") => {
      const dir = dirPrefix ? dirPrefix.replace(/\/$/, "") : ownDir;
      const slug = slugBySource.get(`${dir}/${name}.md`);
      if (!slug) return match;
      return `](${basePath}/${slug}/${anchor})`;
    },
  );
}

function escapeYaml(value) {
  return value.replace(/"/g, '\\"');
}

async function syncPage(page) {
  const pageSourceDir = page.sourceDir
    ? path.join(sourceDir, page.sourceDir)
    : sourceDir;
  const sourcePath = path.join(pageSourceDir, page.source);
  const editSourcePath = page.editSourcePath ?? `docs/${page.source}`;
  const raw = await readFile(sourcePath, "utf8");
  const body = rewriteRelativeLinks(stripLeadingH1(raw), repoDirFor(page)).trimEnd();

  const frontmatter = [
    "---",
    `title: "${escapeYaml(page.title)}"`,
    `description: "${escapeYaml(page.description)}"`,
    `editUrl: "https://github.com/cpcf/gess/edit/main/${editSourcePath}"`,
    "sidebar:",
    `  order: ${page.order}`,
    "---",
    "",
    "<!-- Generated by docs-site/scripts/sync-docs.mjs from " +
      editSourcePath +
      ". Edit the source file, not this one. -->",
    "",
  ].join("\n");

  const target = path.join(targetDir, `${page.slug}.md`);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${frontmatter}${body}\n`, "utf8");
}

async function generateApiReference(pkg) {
  const target = path.join(targetDir, `${pkg.slug}.md`);
  await mkdir(path.dirname(target), { recursive: true });

  await execFileAsync(
    "go",
    [
      "run",
      ".",
      "-pkg",
      path.join(repoRoot, pkg.pkgDir),
      "-import",
      pkg.importPath,
      "-title",
      pkg.title,
      "-description",
      pkg.description,
      "-order",
      String(pkg.order),
      "-out",
      target,
    ],
    { cwd: gendocDir, maxBuffer: 1024 * 1024 * 16 },
  );
}

async function main() {
  await rm(targetDir, { recursive: true, force: true });
  await mkdir(targetDir, { recursive: true });
  await Promise.all(pages.map(syncPage));
  await Promise.all(apiPackages.map(generateApiReference));
  console.log(
    `Synced ${pages.length} pages and ${apiPackages.length} API reference pages into ${path.relative(repoRoot, targetDir)}/`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
