#!/usr/bin/env node
// Zero-dependency documentation consistency check (Node >= 24, see .nvmrc).
// Across README.md, DATA.md, AGENTS.md and docs/*.md it verifies:
//   1. Relative links (inline/reference/HTML) resolve; #anchors match
//      GitHub heading slugs. External/localhost/absolute URLs are ignored,
//      and code fences/inline code are not parsed for links.
//   2. Backticked repo paths exist — only spans starting src/ tests/
//      scripts/ docs/ public/ .github/ or exactly AGENTS.md/README.md/
//      DATA.md/package.json, so prose/commands/API names never false-
//      positive. Globs, <name>, i_j.bin-style placeholders and generated
//      dirs (dist, node_modules) are allowlisted.
//   3. Every src/**/*.ts is named in docs/architecture.md and in the
//      "## Repo map" section of AGENTS.md specifically (a mention
//      elsewhere in AGENTS.md does not count), and architecture.md
//      names no stale modules.
//   4. npm scripts named in code spans/fences exist in package.json
//      (built-ins like ci/install/exec pass).
// Exits 1 with `file:line: message` diagnostics on any failure.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const counts = { links: 0, paths: 0, scripts: 0 };
const seenErrors = new Set();
const fail = (file, line, msg) => {
  const diag = `${file}:${line}: ${msg}`;
  if (!seenErrors.has(diag)) { seenErrors.add(diag); errors.push(diag); }
};
const toPosix = (p) => p.split(path.sep).join('/');
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const docFiles = [];
for (const name of ['README.md', 'DATA.md', 'AGENTS.md']) {
  if (existsSync(path.join(root, name))) docFiles.push(name);
  else fail(name, 1, 'required document is missing');
}
const docsDir = path.join(root, 'docs');
if (existsSync(docsDir) && statSync(docsDir).isDirectory()) {
  for (const name of readdirSync(docsDir).sort()) {
    if (name.endsWith('.md')) docFiles.push(`docs/${name}`);
  }
}
if (!docFiles.includes('docs/architecture.md')) {
  fail('docs/architecture.md', 1, 'required document is missing (module coverage cannot be checked)');
}

let npmScripts = {};
try {
  npmScripts = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts ?? {};
} catch (e) {
  fail('package.json', 1, `cannot parse package.json: ${e.message}`);
}

function slugify(text) {
  return text
    .replace(/<[^>]+>/g, '') // inline HTML
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links/images keep their text
    .replace(/[`*~]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-');
}

const anchorCache = new Map();
function anchorsOf(absFile) {
  if (anchorCache.has(absFile)) return anchorCache.get(absFile);
  const anchors = new Set();
  const seen = new Map();
  const add = (heading) => {
    const base = slugify(heading);
    if (!base) return;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    anchors.add(n === 0 ? base : `${base}-${n}`);
  };
  let fence = null;
  let prev = '';
  const lines = readFileSync(absFile, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1];
      else if (fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
      prev = '';
      return;
    }
    if (fence) return;
    const atx = line.match(/^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
    if (atx) add(atx[1]);
    else if (/^ {0,3}(=+|-+)\s*$/.test(line) && prev.trim() && i > 0) add(prev); // setext
    prev = line;
  });
  anchorCache.set(absFile, anchors);
  return anchors;
}

function checkTarget(file, lineNo, raw) {
  const target = raw.trim().replace(/^<|>$/g, '');
  if (!target) return;
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(target)) return; // http(s)://, //host
  if (/^(?:mailto|tel|ftp|data|javascript):/i.test(target)) return;
  if (/^(?:localhost|127\.0\.0\.1)(?::\d+)?(?:[/?#]|$)/i.test(target)) return;
  if (target.startsWith('/')) return; // site-absolute (incl. /tmp examples)
  counts.links++;

  const hash = target.indexOf('#');
  let pathPart = hash === -1 ? target : target.slice(0, hash);
  let fragment = hash === -1 ? '' : target.slice(hash + 1);
  pathPart = pathPart.split('?')[0];
  try {
    pathPart = decodeURIComponent(pathPart);
    fragment = decodeURIComponent(fragment);
  } catch { /* keep raw; existence check below will report it */ }

  const abs = pathPart
    ? path.resolve(root, path.dirname(file), pathPart)
    : path.join(root, file);
  if (path.relative(root, abs).startsWith('..')) return; // outside repo, e.g. ../scratch
  if (!existsSync(abs)) {
    fail(file, lineNo, `broken link: ${target} (no such file)`);
    return;
  }
  if (fragment && !/^L\d+$/.test(fragment) && abs.endsWith('.md') && statSync(abs).isFile()) {
    const wanted = fragment.replace(/^user-content-/, '');
    if (!anchorsOf(abs).has(wanted)) {
      fail(file, lineNo, `broken anchor: ${target} (no heading slug #${wanted} in ${toPosix(path.relative(root, abs))})`);
    }
  }
}

const PATH_PREFIXES = ['src/', 'tests/', 'scripts/', 'docs/', 'public/', '.github/'];
const PATH_EXACT = new Set(['AGENTS.md', 'README.md', 'DATA.md', 'package.json']);

function checkBacktickedPath(file, lineNo, span) {
  let t = span.trim();
  if (!t || /\s/.test(t) || t.includes('\\')) return; // commands / prose, not a path
  if (/^(?:\.\.\/scratch|\/tmp|dist|node_modules)(?:\/|$)/.test(t)) return; // allowlisted
  if (/(?:^|\/)(?:dist|node_modules)\//.test(t)) return; // generated output
  if (/[<>{}*?$]/.test(t) || t.includes('...')) return; // placeholder / glob
  const base = t.split('/').pop() ?? '';
  if (/(?:^|[_-])[a-z]_[a-z](?:[._-]|$)/.test(base)) return; // i_j.bin-style tile placeholder
  const fragment = t.includes('#') ? t.split('#')[1] : '';
  t = t.replace(/^\.\//, '').split('#')[0].split('?')[0];
  t = t.replace(/:\d+(?::\d+)?$/, '').replace(/[,;:]+$/, ''); // src/ui.ts:110, trailing punct
  if (!PATH_PREFIXES.some((p) => t.startsWith(p)) && !PATH_EXACT.has(t)) return;
  // docs/architecture.md src/*.ts spans get the module-specific check below.
  if (file === 'docs/architecture.md' && /^src\/[\w./-]+\.ts$/.test(t)) return;
  counts.paths++;
  if (!existsSync(path.join(root, t))) {
    fail(file, lineNo, `backticked path does not exist: ${t}`);
  } else if (fragment && t.endsWith('.md') && statSync(path.join(root, t)).isFile()
    && !anchorsOf(path.join(root, t)).has(fragment)) {
    fail(file, lineNo, `backticked path has broken anchor: ${t}#${fragment}`);
  }
}

function checkNpmMentions(file, lineNo, code) {
  for (const m of code.matchAll(/\bnpm\s+(run(?:-script)?\s+)?([A-Za-z][\w:.-]*)/g)) {
    const name = m[2].replace(/[.:-]+$/, '');
    if (/^[A-Z]$/.test(name) || ['script', 'name', 'command'].includes(name)) continue; // placeholder
    if (m[1]) { // `npm run <script>` always names a script
      counts.scripts++;
      if (!(name in npmScripts)) fail(file, lineNo, `npm script not in package.json: npm run ${name}`);
    } else if (['test', 't', 'tst', 'start', 'stop', 'restart'].includes(name)) {
      counts.scripts++; // shorthand aliases; every other bare `npm x` is a built-in
      const script = name === 't' || name === 'tst' ? 'test' : name;
      if (!(script in npmScripts)) fail(file, lineNo, `npm script not in package.json: npm ${name}`);
    }
  }
}

const spansByFile = new Map(); // file -> [{ text, line }]
for (const file of docFiles) {
  const lines = readFileSync(path.join(root, file), 'utf8').split(/\r?\n/);
  const spans = [];
  spansByFile.set(file, spans);
  let fence = null;
  let inFrontMatter = lines[0]?.trim() === '---'
    && lines.slice(1, 51).some((l) => /^(?:---|\.\.\.)\s*$/.test(l));
  lines.forEach((line, i) => {
    const lineNo = i + 1;
    if (inFrontMatter) {
      if (i > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) inFrontMatter = false;
      return;
    }
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fenceMatch && (!fence || (fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length))) {
      fence = fence ? null : fenceMatch[1];
      return;
    }
    if (fence) { checkNpmMentions(file, lineNo, line); return; }

    // Extract inline code spans; blank them out so links inside code are ignored.
    const stripped = line.replace(/(`+)(.+?)\1/g, (_m, _ticks, text) => {
      spans.push({ text, line: lineNo });
      checkBacktickedPath(file, lineNo, text);
      checkNpmMentions(file, lineNo, text);
      return ' '.repeat(_m.length);
    });
    for (const m of stripped.matchAll(/!?\[[^\]]*\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g)) {
      checkTarget(file, lineNo, m[1]);
    }
    const refDef = stripped.match(/^ {0,3}\[([^\]^][^\]]*)\]:\s*(<[^>]+>|\S+)/);
    if (refDef) checkTarget(file, lineNo, refDef[2]);
    for (const m of stripped.matchAll(/\b(?:href|src)\s*=\s*(?:"([^"]+)"|'([^']+)')/g)) {
      checkTarget(file, lineNo, m[1] ?? m[2]);
    }
    for (const m of stripped.matchAll(/<((?:\.{1,2}\/)?[\w./-]+\.md(?:#[^>\s]+)?)>/g)) {
      checkTarget(file, lineNo, m[1]);
    }
  });
}

const archFile = 'docs/architecture.md';
if (docFiles.includes(archFile)) {
  const archText = readFileSync(path.join(root, archFile), 'utf8');
  const archSpans = spansByFile.get(archFile) ?? [];
  const archSpanTexts = new Set(archSpans.map((s) => s.text.trim()));
  const srcDir = path.join(root, 'src');
  if (!existsSync(srcDir)) fail('src', 1, 'src directory is missing');
  const srcFiles = existsSync(srcDir)
    ? readdirSync(srcDir, { recursive: true })
      .map((p) => `src/${toPosix(String(p))}`)
      .filter((p) => p.endsWith('.ts'))
      .sort()
    : [];
  const agentsText = docFiles.includes('AGENTS.md')
    ? readFileSync(path.join(root, 'AGENTS.md'), 'utf8')
    : '';
  // Only the repo-map section counts: a module mentioned in passing
  // elsewhere in AGENTS.md (invariants, commands) is not in the map
  // agents navigate by. Missing section = empty map = every module fails.
  const repoMapLines = [];
  let inRepoMap = false;
  for (const line of agentsText.split(/\r?\n/)) {
    if (/^## Repo map\b/.test(line)) inRepoMap = true;
    else if (inRepoMap && /^## /.test(line)) break;
    else if (inRepoMap) repoMapLines.push(line);
  }
  const repoMap = repoMapLines.join('\n');
  if (agentsText && !repoMap)
    fail('AGENTS.md', 1, 'AGENTS.md has no "## Repo map" section (module coverage cannot be checked)');
  for (const src of srcFiles) {
    const named = archSpanTexts.has(src)
      || archSpanTexts.has(path.basename(src))
      || new RegExp(`(?<![\\w/.-])${escapeRegExp(src)}(?![\\w.-])`).test(archText);
    if (!named) fail(archFile, 1, `module not documented in architecture.md: ${src}`);
    // AGENTS.md is what agents read first; its repo map must not drift
    // behind src/ (flight.ts/audio.ts were missing when this was added).
    if (agentsText && repoMap && !repoMap.includes(path.basename(src)))
      fail('AGENTS.md', 1, `module missing from AGENTS.md repo map: ${src}`);
  }
  for (const span of archSpans) {
    const t = span.text.trim().replace(/:\d+(?::\d+)?$/, '');
    if (/^src\/[\w./-]+\.ts$/.test(t)) {
      counts.paths++;
      if (!srcFiles.includes(t)) {
        fail(archFile, span.line, `stale module in architecture.md (no such src file): ${t}`);
      }
    }
  }
}

if (errors.length) {
  for (const e of errors) console.error(e);
  console.error(`check:docs FAILED with ${errors.length} error(s)`);
  process.exitCode = 1;
} else {
  console.log(
    `check:docs OK (${docFiles.length} docs, ${counts.links} links, ` +
    `${counts.paths} backticked paths, ${counts.scripts} npm mentions)`,
  );
}
