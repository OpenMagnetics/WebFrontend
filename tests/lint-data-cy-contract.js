/**
 * tests/lint-data-cy-contract.js
 *
 * Static guard behind the `data-cy-contract` rule of tests/lint-tests.js: every `data-cy` id a
 * test references must be producible by the application source. No Playwright, no dev server,
 * no allowlist: an id the app cannot produce is a finding.
 *
 * TEST SIDE (tests/**.spec.js, tests/utils/**, tests/_coverage.js; not _scratch/, docshots/)
 *   [data-cy="X"]  [data-cy='X']  data-cy=X  [data-cy$="X"]  [data-cy^="X"]  [data-cy*="X"]
 *   Template literals keep their static fragments; `${NAME}` is replaced by its value when NAME
 *   is a module-level `const NAME = '<string>'` of the same file that nothing shadows, and is a
 *   wildcard otherwise. A token made only of an interpolation is followed one step to the string
 *   literals that feed it (arguments of the enclosing helper, a `for (const cy of [...])` list);
 *   what cannot be followed is counted as "interpolation-only, not checked".
 *   Also read: object properties named `cy` / `*Cy` with a string value, and the linkCy column of
 *   the wizard catalogue (third argument of `w(...)` in tests/utils/catalog.js).
 *
 * APP SIDE (src/**, MagneticBuilder/src/**, WebSharedComponents/**; .vue .js .ts; the nested
 * MagneticBuilder/WebSharedComponents only when it differs from WebSharedComponents)
 *   Every `data-cy="X"` / `:data-cy="expr"` attribute and every `setAttribute('data-cy', expr)`
 *   is a production: a sequence of string literals, references and holes.
 *     - a reference is a prop / data / computed of the component (`dataTestLabel`, `modalName`,
 *       `dataCy`, ...). It is resolved through the tags that pass it (`<Dimension
 *       :dataTestLabel="dataTestLabel + '-Gap'">`, tag resolved through the file's imports), the
 *       prop default and local string constants, recursively, so a production expands to the
 *       full ids the app can emit (`MagneticBuilder` + `-Core` + `-Advise-button`).
 *     - local one-line helpers are inlined (`cy(suffix)`, `cardCy(item)`), `.replace()` /
 *       `toPascalCase()` are applied (the real toPascalCase is read from WebSharedComponents).
 *     - a hole is whatever is left: a v-for index (digits) or a run-time value.
 *
 * CLASSES of a test id
 *   static    equals (or, for $= ^= *=, matches) an id written literally in a data-cy attribute
 *   composed  every static character of the test id is covered by literals the app composes; a
 *             hole may only take text that the source lists for it (CLOSED_HOLE_PROPS below) or
 *             digits (index holes) or a test interpolation
 *   dynamic   as composed, but some static text of the test id falls in a run-time hole. The
 *             production that builds it is named (file:line); the value cannot be checked here
 *   unmatched no production can emit it: a finding
 */

import fs from 'node:fs';
import path from 'node:path';

export const RULE_ID = 'data-cy-contract';

const APP_ROOTS = ['src', 'MagneticBuilder/src', 'WebSharedComponents'];
const NESTED_SHARED = 'MagneticBuilder/WebSharedComponents';
const APP_EXTS = ['.vue', '.js', '.ts'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);

/**
 * Holes whose values are written in the app source, so the hole is CLOSED: it may only take a
 * string literal assigned somewhere in the scanned source to a property of that name
 * (`title: 'Magnetic Builder'`, `cy: 'Buck-link'`). Anything else in such a hole is a finding.
 * Every other hole is open: text falling in it is reported as "dynamic, source located".
 */
const CLOSED_HOLE_PROPS = new Set(['title', 'cy']);

/** Attributes Vue never hands to a component as a prop. */
const SPECIAL_ATTRS = new Set(['key', 'ref', 'is', 'class', 'style', 'slot', 'id']);

const TRANSFORMS = ['toPascalCase', 'toCamelCase', 'toDashCase', 'toTitleCase'];
const MAX_VARIANTS = 20000;
const MAX_LISTED_VALUES = 200;

/* ── small helpers ──────────────────────────────────────────────────────── */

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function isAppSource(file) {
  return APP_EXTS.includes(path.extname(file)) && !file.endsWith('.wasm.js');
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineAt(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pascalTag(tag) {
  return tag.split('-').map((p) => (p ? p[0].toUpperCase() + p.slice(1) : '')).join('');
}

function camelAttr(name) {
  return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

/** Index just past the bracket/quote that closes the one opened at `open`. -1 if unbalanced. */
function matchClose(text, open) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const stack = [];
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\'' || c === '"' || c === '`') {
      i = skipString(text, i) - 1;
      if (i < 0) return -1;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === ')' || c === ']' || c === '}') {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i + 1;
    }
  }
  return -1;
}

/** Index just past the string / template literal starting at `start` (a quote). */
function skipString(text, start) {
  const q = text[start];
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (q === '`' && c === '$' && text[i + 1] === '{') {
      const end = matchClose(text, i + 1);
      if (end === -1) return text.length;
      i = end - 1;
      continue;
    }
    if (c === q) return i + 1;
  }
  return text.length;
}

/** Split `expr` on a top-level operator (outside strings and brackets). */
function splitTop(expr, op) {
  const parts = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === '\'' || c === '"' || c === '`') { i = skipString(expr, i) - 1; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && expr.startsWith(op, i)) {
      if (op === '+' && (expr[i + 1] === '+' || expr[i - 1] === '+' || expr[i + 1] === '=')) continue;
      parts.push(expr.slice(last, i));
      last = i + op.length;
      i += op.length - 1;
    }
  }
  parts.push(expr.slice(last));
  return parts;
}

/** `cond ? a : b` at top level → [cond, a, b], else null. */
function splitTernary(expr) {
  let depth = 0;
  let q = -1;
  let nested = 0;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === '\'' || c === '"' || c === '`') { i = skipString(expr, i) - 1; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && c === '?') {
      if (expr[i + 1] === '.' || expr[i + 1] === '?' || expr[i - 1] === '?') continue;
      if (q === -1) q = i; else nested++;
    } else if (depth === 0 && c === ':' && q !== -1) {
      if (nested > 0) { nested--; continue; }
      return [expr.slice(0, q), expr.slice(q + 1, i), expr.slice(i + 1)];
    }
  }
  return null;
}

function unquote(body) {
  return body.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
}

/* ── application model ──────────────────────────────────────────────────── */

const LIT = (v) => ({ t: 'lit', v });

export class AppModel {
  constructor(repoRoot) {
    this.root = repoRoot;
    this.files = new Map();        // rel → { text, starts }
    this.byBase = new Map();       // 'Dimension' → [rel]
    this.imports = new Map();      // rel → Map(local name → [rel])
    this.passes = new Map();       // target rel → Map(prop → [{ file, line, bound, raw }])
    this.anyPasses = new Map();    // prop → passes on <component :is>
    this.productions = [];         // { file, line, alts, isStatic }
    this.harvest = new Map();      // property name → Set(string literal values)
    this.fileHarvest = new Map();  // rel → Map(property name → Set(values written in that file))
    this.refMemo = new Map();
    this.refBusy = new Set();
    this.stats = { files: 0, nestedSharedIncluded: false, tagFallbacks: 0 };
    this.#load();
    this.#loadTransforms();
    this.#scan();
    this.#expand();
  }

  #load() {
    const roots = [...APP_ROOTS];
    if (!this.#nestedSharedIdentical()) {
      roots.push(NESTED_SHARED);
      this.stats.nestedSharedIncluded = true;
    }
    this.roots = roots;
    for (const root of roots) {
      for (const full of walk(path.join(this.root, root), [])) {
        if (!isAppSource(full)) continue;
        const rel = path.relative(this.root, full).split(path.sep).join('/');
        // MagneticBuilder/WebSharedComponents is listed under its own root only
        if (root !== NESTED_SHARED && rel.startsWith(NESTED_SHARED + '/')) continue;
        if (this.files.has(rel)) continue;
        const raw = fs.readFileSync(full, 'utf-8');
        // blank HTML comments, keep offsets and line numbers
        const text = raw.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
        this.files.set(rel, { text, starts: lineStarts(text) });
        const base = path.basename(rel, path.extname(rel));
        if (rel.endsWith('.vue')) {
          if (!this.byBase.has(base)) this.byBase.set(base, []);
          this.byBase.get(base).push(rel);
        }
      }
    }
    this.stats.files = this.files.size;
  }

  #nestedSharedIdentical() {
    const list = (root) => walk(path.join(this.root, root), [])
      .filter(isAppSource)
      .map((f) => path.relative(path.join(this.root, root), f))
      .sort();
    const a = list('WebSharedComponents');
    const b = list(NESTED_SHARED);
    if (b.length === 0) return true; // submodule not checked out: nothing to add
    if (a.length !== b.length || a.some((f, i) => f !== b[i])) return false;
    return a.every((f) => fs.readFileSync(path.join(this.root, 'WebSharedComponents', f))
      .equals(fs.readFileSync(path.join(this.root, NESTED_SHARED, f))));
  }

  /** The id transforms are the app's own functions, read from the source (no private copy). */
  #loadTransforms() {
    const rel = 'WebSharedComponents/assets/js/utils.js';
    const entry = this.files.get(rel);
    if (!entry) throw new Error(`${RULE_ID}: ${rel} not found; it defines toPascalCase used to build data-cy ids`);
    const sources = [];
    for (const name of TRANSFORMS) {
      const at = entry.text.search(new RegExp(`export function ${name}\\s*\\(`));
      if (at === -1) throw new Error(`${RULE_ID}: ${name}() not found in ${rel}`);
      const end = matchClose(entry.text, entry.text.indexOf('{', at));
      if (end === -1) throw new Error(`${RULE_ID}: cannot read the body of ${name}() in ${rel}`);
      sources.push(entry.text.slice(at, end).replace(/^export /, ''));
    }
    this.transforms = new Function(`${sources.join('\n')}\nreturn { ${TRANSFORMS.join(', ')} };`)();
    this.transformSource = rel;
  }

  line(file, offset) {
    return lineAt(this.files.get(file).starts, offset);
  }

  /* ── scanning ── */

  #scan() {
    for (const [file, { text }] of this.files) this.#scanImports(file, text);
    for (const [file, { text }] of this.files) {
      this.#scanTags(file, text);
      this.#scanSetAttribute(file, text);
      this.#scanObjectPasses(file, text);
      this.#scanHarvest(file, text);
    }
  }

  #resolveSpec(fromFile, spec) {
    const bases = [];
    const inBuilder = fromFile.startsWith('MagneticBuilder/');
    if (spec.startsWith('./') || spec.startsWith('../')) {
      bases.push(path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec)));
    } else if (spec.startsWith('/')) {
      bases.push(spec.slice(1));
      if (inBuilder) bases.push('MagneticBuilder' + spec);
    } else if (spec.startsWith('@/')) {
      bases.push('src/' + spec.slice(2));
      if (inBuilder) bases.push('MagneticBuilder/src/' + spec.slice(2));
    } else if (spec.startsWith('WebSharedComponents/')) {
      bases.push(spec);
      if (inBuilder) bases.push('MagneticBuilder/' + spec);
    } else {
      return [];
    }
    const out = [];
    for (let base of bases) {
      // the nested copy is not scanned when it is identical: use the canonical one
      if (!this.stats.nestedSharedIncluded && base.startsWith(NESTED_SHARED + '/')) {
        base = base.slice('MagneticBuilder/'.length);
      }
      for (const candidate of [base, base + '.vue', base + '.js', base + '.ts', base + '/index.js']) {
        if (this.files.has(candidate) && !out.includes(candidate)) out.push(candidate);
      }
    }
    return out;
  }

  #scanImports(file, text) {
    const map = new Map();
    const add = (name, spec) => {
      const targets = this.#resolveSpec(file, spec);
      if (targets.length === 0) return;
      if (!map.has(name)) map.set(name, []);
      for (const t of targets) if (!map.get(name).includes(t)) map.get(name).push(t);
    };
    for (const m of text.matchAll(/(?<![\w$])import\s+([A-Za-z_$][\w$]*)\s*(?:,\s*\{[^}]*\})?\s+from\s+['"]([^'"]+)['"]/g)) add(m[1], m[2]);
    for (const m of text.matchAll(/(?<![\w$])([A-Za-z_$][\w$]*)\s*[:=]\s*defineAsyncComponent\(\s*(?:async\s*)?\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1], m[2]);
    for (const m of text.matchAll(/(?<![\w$])import\s+\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/g)) {
      for (const piece of m[1].split(',')) {
        const local = piece.trim().split(/\s+as\s+/).pop();
        if (local) add(local, m[2]);
      }
    }
    this.imports.set(file, map);
  }

  /** Files a tag of `file` can be: its import of that name, else every component of that name. */
  #tagTargets(file, tag) {
    const name = pascalTag(tag);
    const imported = this.imports.get(file)?.get(name) ?? this.imports.get(file)?.get(tag);
    if (imported) return imported.filter((f) => f.endsWith('.vue'));
    const selfBase = path.basename(file, path.extname(file));
    if (name === selfBase) return [file]; // recursive component
    const byName = this.byBase.get(name);
    if (byName) { this.stats.tagFallbacks++; return byName; }
    return [];
  }

  #scanTags(file, text) {
    const TAG = /<([A-Za-z][\w.-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*\/?>/g;
    const ATTR = /([^\s"'<>\/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    for (const tag of text.matchAll(TAG)) {
      const attrs = tag[2];
      if (!attrs || !attrs.includes('=')) continue;
      const attrsAt = tag.index + 1 + tag[1].length;
      let targets = null;
      for (const attr of attrs.matchAll(ATTR)) {
        let name = attr[1];
        const raw = attr[2] ?? attr[3];
        let bound = false;
        if (name.startsWith('v-bind:')) { bound = true; name = name.slice(7); }
        else if (name.startsWith(':')) { bound = true; name = name.slice(1); }
        else if (/^[@#]|^v-/.test(name)) continue;
        const line = this.line(file, attrsAt + attr.index);
        if (name === 'data-cy') {
          this.productions.push({
            file, line, isStatic: !bound,
            alts: bound ? this.parse(raw, { file, line, params: null }) : [[LIT(raw)]],
          });
        }
        const isHtmlTag = /^[a-z][a-z0-9]*$/.test(tag[1]) && tag[1] !== 'component';
        if (isHtmlTag || SPECIAL_ATTRS.has(name)) continue;
        const prop = camelAttr(name);
        const pass = { file, line, bound, raw };
        if (tag[1] === 'component') {
          if (!this.anyPasses.has(prop)) this.anyPasses.set(prop, []);
          this.anyPasses.get(prop).push(pass);
          continue;
        }
        targets ??= this.#tagTargets(file, tag[1]);
        for (const target of targets) {
          if (!this.passes.has(target)) this.passes.set(target, new Map());
          const props = this.passes.get(target);
          if (!props.has(prop)) props.set(prop, []);
          props.get(prop).push(pass);
        }
      }
    }
  }

  /** `element.setAttribute('data-cy', expr)`, followed through the method that wraps it. */
  #scanSetAttribute(file, text) {
    for (const m of text.matchAll(/setAttribute\(\s*['"]data-cy['"]\s*,/g)) {
      const open = text.indexOf('(', m.index);
      const close = matchClose(text, open);
      if (close === -1) continue;
      let expr = text.slice(m.index + m[0].length, close - 1).trim();
      const line = this.line(file, m.index);
      // enclosing method: nearest preceding `name(params) {`
      const before = text.slice(0, m.index);
      const headers = [...before.matchAll(/^[ \t]*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{[ \t]*$/gm)]
        .filter((h) => !/^(if|for|while|switch|catch|function)$/.test(h[1]));
      const header = headers[headers.length - 1];
      if (!header) {
        this.productions.push({ file, line, isStatic: false, alts: this.parse(expr, { file, line, params: null }) });
        continue;
      }
      const body = before.slice(header.index + header[0].length);
      if (/^[A-Za-z_$][\w$]*$/.test(expr)) {
        const local = body.match(new RegExp(`(?:const|let|var)\\s+${expr}\\s*=\\s*([^\\n;]+)`));
        if (local) expr = local[1].trim();
      }
      const params = header[2].split(',').map((p) => p.trim().split('=')[0].trim()).filter(Boolean);
      const usesParams = params.some((p) => new RegExp(`\\b${escapeRegex(p)}\\b`).test(expr));
      if (!usesParams) {
        this.productions.push({ file, line, isStatic: false, alts: this.parse(expr, { file, line, params: null }) });
        continue;
      }
      // one production per call site of the wrapping method
      const callRe = new RegExp(`(?<![\\w$])(?:this\\.)?${escapeRegex(header[1])}\\(`, 'g');
      for (const call of text.matchAll(callRe)) {
        if (call.index === header.index + header[0].indexOf(header[1])) continue;
        const callOpen = call.index + call[0].length - 1;
        const callClose = matchClose(text, callOpen);
        if (callClose === -1) continue;
        const inner = text.slice(callOpen + 1, callClose - 1);
        if (text.slice(callClose).match(/^\s*\{/)) continue; // the definition itself
        const args = splitTop(inner, ',');
        const callLine = this.line(file, call.index);
        const ctx = { file, line: callLine, params: null };
        const bound = new Map();
        params.forEach((p, i) => bound.set(p, args[i] === undefined ? [[]] : this.parse(args[i], ctx)));
        this.productions.push({
          file, line: callLine, isStatic: false,
          alts: this.parse(expr, { file, line: callLine, params: bound }),
        });
      }
    }
  }

  #scanHarvest(file, text) {
    const own = new Map();
    for (const m of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*:\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")/g)) {
      const value = unquote(m[2] ?? m[3]);
      if (!this.harvest.has(m[1])) this.harvest.set(m[1], new Set());
      this.harvest.get(m[1]).add(value);
      if (!own.has(m[1])) own.set(m[1], new Set());
      own.get(m[1]).add(value);
    }
    this.fileHarvest.set(file, own);
  }

  /**
   * Props handed over in a script object (`{ dataTestLabel: this.dataTestLabel }` bound with
   * v-bind on a `<component :is>`): the receiver is not known statically, so the value counts
   * for every component that declares the prop and is given it by no tag.
   */
  #scanObjectPasses(file, text) {
    for (const m of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*:\s*((?:this|props)\.([A-Za-z_$][\w$]*))\s*[,}\n]/g)) {
      if (m[1] !== m[3] && !/TestLabel$|^dataCy$/.test(m[1])) continue;
      if (!this.anyPasses.has(m[1])) this.anyPasses.set(m[1], []);
      this.anyPasses.get(m[1]).push({ file, line: this.line(file, m.index), bound: true, raw: m[2] });
    }
  }

  /* ── expression parser: alternatives of symbol sequences ── */

  hole(expr, ctx, extra = {}) {
    const member = expr.match(/(?:\.|\?\.)([A-Za-z_$][\w$]*)$/);
    const plain = /^[A-Za-z_$][\w$]*$/.test(expr) ? expr : null;
    return { t: 'hole', kind: 'opaque', expr, prop: member ? member[1] : plain, file: ctx.file, line: ctx.line, xforms: [], ...extra };
  }

  parse(source, ctx) {
    let expr = source.trim();
    while (expr.startsWith('(') && matchClose(expr, 0) === expr.length) expr = expr.slice(1, -1).trim();
    if (expr === '') return [[]];
    if (/^(null|undefined|false|true)$/.test(expr)) return []; // no attribute rendered

    const ternary = splitTernary(expr);
    if (ternary) return [...this.parse(ternary[1], ctx), ...this.parse(ternary[2], ctx)];
    for (const op of ['||', '??']) {
      const alt = splitTop(expr, op);
      if (alt.length > 1) return alt.flatMap((p) => this.parse(p, ctx));
    }

    const sum = splitTop(expr, '+');
    if (sum.length > 1) {
      if (!/['"`]/.test(expr)) return [[this.hole(expr, ctx, { kind: this.#isIndexExpr(expr, ctx) ? 'int' : 'opaque' })]];
      return this.#product(sum.map((p) => this.parse(p, ctx)));
    }
    if (/^[\w$.\s()]+[-*\/%][\w$.\s()]+$/.test(expr) && !/['"`]/.test(expr)) {
      return [[this.hole(expr, ctx, { kind: this.#isIndexExpr(expr, ctx) ? 'int' : 'opaque' })]];
    }

    // literals
    if ((expr[0] === '\'' || expr[0] === '"') && skipString(expr, 0) === expr.length) return [[LIT(unquote(expr.slice(1, -1)))]];
    if (expr[0] === '`' && skipString(expr, 0) === expr.length) return this.#parseTemplate(expr.slice(1, -1), ctx);
    if (/^\d+$/.test(expr)) return [[LIT(expr)]];

    // trailing method call on a value: x.replace(/a/, 'b'), x.toLowerCase()
    const method = expr.match(/\.(replace|replaceAll|toLowerCase|toUpperCase|trim|toString)\(/g);
    if (method && expr.endsWith(')')) {
      const name = method[method.length - 1];
      const at = expr.lastIndexOf(name);
      const open = at + name.length - 1;
      if (matchClose(expr, open) === expr.length) {
        const inner = this.parse(expr.slice(0, at), ctx);
        const fn = this.#methodTransform(name.slice(1, -1), expr.slice(open + 1, -1));
        return [[{ t: 'xform', label: expr.slice(at), fn, inner, expr, ctx }]];
      }
    }

    // calls
    const call = expr.match(/^(?:this\.)?([A-Za-z_$][\w$]*)\(/);
    if (call && matchClose(expr, call[0].length - 1) === expr.length) {
      const args = splitTop(expr.slice(call[0].length, -1), ',');
      if (TRANSFORMS.includes(call[1])) {
        return [[{ t: 'xform', label: call[1], fn: this.transforms[call[1]], inner: this.parse(args[0], ctx), expr, ctx }]];
      }
      if (call[1] === 'String') return this.parse(args[0], ctx);
      const local = this.#localFunction(ctx.file, call[1]);
      if (local) {
        const bound = new Map();
        local.params.forEach((p, i) => bound.set(p, args[i] === undefined || args[i].trim() === '' ? [[]] : this.parse(args[i], ctx)));
        const rawLocals = new Map();
        const inner = { file: ctx.file, line: ctx.line, params: bound, rawLocals };
        for (const [name, value] of local.locals) {
          bound.set(name, this.parse(value, inner));
          rawLocals.set(name, value);
        }
        return local.returns.flatMap((r) => this.parse(r, inner));
      }
      return [[this.hole(expr, ctx)]];
    }

    // identifiers
    const ident = expr.match(/^(?:this\.|props\.|\$props\.)?([A-Za-z_$][\w$]*)$/);
    if (ident) {
      if (ctx.params?.has(ident[1])) return ctx.params.get(ident[1]);
      if (!/^(?:this|props|\$props)\./.test(expr)) {
        const args = this.#enclosingParam(ctx.file, ident[1], ctx.line);
        if (args) return args;
      }
      return [[{ t: 'ref', file: ctx.file, name: ident[1], line: ctx.line }]];
    }
    // a field of a prop's element held in a helper's local: `def.data` with `def = this.columns[i]`
    const member = expr.match(/^([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)$/);
    const owner = member && ctx.rawLocals?.get(member[1])?.match(/^(?:this\.|props\.)?([A-Za-z_$][\w$]*)\s*\[[^\]]*\]$/);
    if (owner && this.#isPropOf(ctx.file, owner[1])) {
      return [[{ t: 'item', file: ctx.file, prop: owner[1], field: member[2], expr, line: ctx.line }]];
    }
    // member of a bound parameter (item.cy with item unknown) or anything else: a hole
    return [[this.hole(expr, ctx)]];
  }

  #parseTemplate(body, ctx) {
    const pieces = [];
    let lit = '';
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '\\') { lit += body[i + 1] ?? ''; i++; continue; }
      if (body[i] === '$' && body[i + 1] === '{') {
        const end = matchClose(body, i + 1);
        if (end === -1) { lit += body.slice(i); break; }
        if (lit) { pieces.push([[LIT(lit)]]); lit = ''; }
        pieces.push(this.parse(body.slice(i + 2, end - 1), ctx));
        i = end - 1;
        continue;
      }
      lit += body[i];
    }
    if (lit) pieces.push([[LIT(lit)]]);
    return this.#product(pieces);
  }

  #product(lists) {
    let out = [[]];
    for (const alts of lists) {
      const next = [];
      for (const head of out) for (const tail of alts) next.push([...head, ...tail]);
      out = next;
      if (out.length > MAX_VARIANTS) throw new Error(`${RULE_ID}: more than ${MAX_VARIANTS} variants while expanding an expression`);
    }
    return out;
  }

  #methodTransform(name, argText) {
    const args = splitTop(argText, ',').map((a) => a.trim());
    const str = (a) => (a && (a[0] === '\'' || a[0] === '"') ? unquote(a.slice(1, -1)) : null);
    if (name === 'toLowerCase') return (v) => v.toLowerCase();
    if (name === 'toUpperCase') return (v) => v.toUpperCase();
    if (name === 'trim') return (v) => v.trim();
    if (name === 'toString') return (v) => v;
    const to = str(args[1]);
    if (to === null) return null;
    const re = args[0].match(/^\/(.+)\/([a-z]*)$/s);
    if (re) {
      const flags = name === 'replaceAll' && !re[2].includes('g') ? re[2] + 'g' : re[2];
      const rx = new RegExp(re[1], flags);
      return (v) => v.replace(rx, to);
    }
    const from = str(args[0]);
    if (from === null) return null;
    return name === 'replaceAll' ? (v) => v.split(from).join(to) : (v) => v.replace(from, to);
  }

  /**
   * A local helper: `name(a, b) { ... }` / `function name(a, b) { ... }` whose body is only local
   * constants, `if (...) return EXPR` and `return EXPR` (the body is read with matchClose, so a
   * template literal's `}` does not cut it short), or `name = (a, b) => EXPR`.
   * Returns { params, returns: [EXPR], locals: [[name, EXPR]] } or null.
   */
  #localFunction(file, name) {
    const text = this.files.get(file).text;
    const n = escapeRegex(name);
    const params = (list) => list.split(',').map((p) => p.trim().split('=')[0].trim()).filter(Boolean);
    const head = text.match(new RegExp(`(?:^|[\\s,{])(?:function\\s+)?${n}\\s*\\(([^)]*)\\)\\s*\\{`));
    if (head) {
      const open = head.index + head[0].length - 1;
      const close = matchClose(text, open);
      const body = close === -1 ? null : readReturnBody(text.slice(open + 1, close - 1));
      if (body) return { params: params(head[1]), ...body };
    }
    const arrow = text.match(new RegExp(`(?:const|let)\\s+${n}\\s*=\\s*\\(?([^)=]*?)\\)?\\s*=>\\s*([^;{\\n]+)`));
    if (!arrow) return null;
    return { params: params(arrow[1]), returns: [arrow[2].trim()], locals: [] };
  }

  /**
   * `name` is a parameter of a local arrow / function (`const makeGroup = (label, suffix) => {`)
   * whose body encloses `line` of `file`: the alternatives are the arguments of its calls in
   * that file. null when no such enclosing function, or when a call's argument list is unreadable.
   */
  #enclosingParam(file, name, line) {
    if (!line) return null;
    const entry = this.files.get(file);
    const { text, starts } = entry;
    const at = starts[line - 1];
    if (at === undefined) return null;
    const n = escapeRegex(name);
    entry.fnHeads ??= [...text.matchAll(/(?<![\w$])(?:(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^()]*)\)\s*=>\s*\{|function\s+([A-Za-z_$][\w$]*)\s*\(([^()]*)\)\s*\{)/g)]
      .map((head) => Object.assign(head, { close: matchClose(text, head.index + head[0].length - 1) }));
    const heads = entry.fnHeads.filter((head) => head.index < at);
    for (let h = heads.length - 1; h >= 0; h--) {
      const head = heads[h];
      const close = head.close;
      if (close === -1 || close <= at) continue; // does not enclose the use
      const list = (head[2] ?? head[4]).split(',').map((p) => p.trim().split('=')[0].trim());
      const position = list.indexOf(name);
      if (position === -1) {
        // the innermost enclosing function does not declare it: look further out
        if (new RegExp(`(?:^|[\\s,{])${n}(?:$|[\\s,}=])`).test(head[2] ?? head[4])) return null; // destructured
        continue;
      }
      const fn = escapeRegex(head[1] ?? head[3]);
      const key = `${file}|${head.index}|${name}`;
      if (this.refBusy.has(key)) return [];
      this.refBusy.add(key);
      const alts = [];
      for (const call of text.matchAll(new RegExp(`(?<![\\w$.])${fn}\\(`, 'g'))) {
        if (call.index === head.index + head[0].indexOf(head[1] ?? head[3])) continue;
        if (/function\s+$/.test(text.slice(Math.max(0, call.index - 20), call.index))) continue;
        const open = call.index + call[0].length - 1;
        const callClose = matchClose(text, open);
        if (callClose === -1) { this.refBusy.delete(key); return null; }
        const arg = splitTop(text.slice(open + 1, callClose - 1), ',')[position];
        alts.push(...(arg === undefined || arg.trim() === '' ? [[]] : this.parse(arg, { file, line: this.line(file, call.index), params: null })));
      }
      this.refBusy.delete(key);
      return alts.length > 0 ? alts : null;
    }
    return null;
  }

  /**
   * The column field read through a local `const def = this.columns[i]` (`def.data`): the
   * literals the files passing that prop to this component assign to `field`. Closed: a value
   * those files do not write is not a value of this field. An opaque hole when no passing file
   * writes one.
   */
  #itemOptions(sym) {
    let passes = this.passes.get(sym.file)?.get(sym.prop) ?? [];
    if (passes.length === 0) passes = this.anyPasses.get(sym.prop) ?? [];
    const values = new Set();
    let unresolved = passes.length === 0;
    for (const pass of passes) {
      const own = this.fileHarvest.get(pass.file)?.get(sym.field);
      if (!own || own.size === 0) { unresolved = true; continue; }
      for (const v of own) values.add(v);
    }
    const options = [...values].map((v) => [LIT(v)]);
    if (unresolved) options.push([{ t: 'hole', kind: 'opaque', expr: sym.expr, prop: sym.field, file: sym.file, line: sym.line, xforms: [] }]);
    return options;
  }

  #isIndexExpr(expr, ctx) {
    const names = expr.match(/[A-Za-z_$][\w$.]*/g) ?? [];
    return names.length > 0 && names.every((n) => this.#isIndexName(ctx.file, n));
  }

  /**
   * The second name of `v-for="(value, name) in OBJ"` iterates the KEYS of OBJ when OBJ is an
   * object literal of the file (`const TABS = { geometry: ..., alternatives: ... }`), directly
   * or through a computed whose body takes `Object.entries(TABS)` / `Object.keys(TABS)`. Returns
   * those keys, or null when the iterable is not such an object.
   */
  #vforObjectKeys(file, name) {
    const text = this.files.get(file).text;
    const n = escapeRegex(name);
    const loop = text.match(new RegExp(`v-for\\s*=\\s*"\\s*\\(\\s*[A-Za-z_$][\\w$]*\\s*,\\s*${n}\\s*(?:,\\s*[A-Za-z_$][\\w$]*\\s*)?\\)\\s+(?:in|of)\\s+([A-Za-z_$][\\w$]*)\\s*"`));
    if (!loop) return null;
    const objectKeys = (ident) => {
      const decl = text.match(new RegExp(`(?<![\\w$.])(?:const|let)\\s+${escapeRegex(ident)}\\s*=\\s*(?:Object\\.freeze\\(\\s*)?\\{`));
      if (!decl) return null;
      const close = matchClose(text, decl.index + decl[0].length - 1);
      if (close === -1) return null;
      const keys = [];
      for (const piece of splitTop(text.slice(decl.index + decl[0].length, close - 1).replace(/\/\/.*$/gm, ''), ',')) {
        const key = piece.trim().match(/^(?:([A-Za-z_$][\w$]*)|'([^']*)'|"([^"]*)")\s*(?::|$|\()/);
        if (piece.trim() === '') continue;
        if (!key) return null; // a spread or a computed key: not a closed list
        keys.push(key[1] ?? key[2] ?? key[3]);
      }
      return keys.length > 0 ? keys : null;
    };
    const direct = objectKeys(loop[1]);
    if (direct) return direct;
    const computed = text.match(new RegExp(`^[ \\t]*${escapeRegex(loop[1])}\\s*\\(\\s*\\)\\s*\\{`, 'm'));
    if (!computed) return null;
    const close = matchClose(text, computed.index + computed[0].length - 1);
    if (close === -1) return null;
    const sources = [...text.slice(computed.index, close).matchAll(/Object\.(?:entries|keys)\(\s*([A-Za-z_$][\w$]*)\s*\)/g)];
    if (sources.length !== 1) return null;
    return objectKeys(sources[0][1]);
  }

  /** True when `name` is a v-for index or a Number prop of `file`. */
  #isIndexName(file, name) {
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) return false;
    const text = this.files.get(file).text;
    const n = escapeRegex(name);
    if (new RegExp(`v-for\\s*=\\s*"\\s*\\([^)"]*,\\s*${n}\\s*\\)\\s+(?:in|of)\\b`).test(text) && !this.#vforObjectKeys(file, name)) return true;
    if (new RegExp(`v-for\\s*=\\s*"\\s*${n}\\s+in\\s+\\d+\\s*"`).test(text)) return true;
    if (new RegExp(`\\b${n}\\s*:\\s*(?:Number\\b|\\{[^{}]*?type\\s*:\\s*Number\\b)`).test(text)) return true;
    // a local every declaration of which is an index: `.index()`, `.findIndex(`, `.indexOf(`
    const decls = [...text.matchAll(new RegExp(`(?<![\\w$.])(?:const|let|var)\\s+${n}\\s*=\\s*([^\\n;]+)`, 'g'))];
    if (decls.length > 0 && decls.every((d) => /^[\w$.\s]*\.(?:index|findIndex|indexOf|lastIndexOf)\(/.test(d[1].trim()))) return true;
    return false;
  }

  /* ── references ── */

  #isPropOf(file, name) {
    const n = escapeRegex(name);
    return new RegExp(`\\b${n}\\s*:\\s*(?:\\{|\\[|String\\b|Number\\b|Boolean\\b|Array\\b|Object\\b|Function\\b)|['"]${n}['"]`).test(this.files.get(file).text);
  }

  /** Alternatives a prop / data / computed `name` of `file` can take, or null when unknown. */
  #refSources(file, name) {
    const text = this.files.get(file).text;
    const n = escapeRegex(name);
    const alts = [];
    let known = false;

    const isProp = this.#isPropOf(file, name);
    let passes = isProp ? this.passes.get(file)?.get(name) ?? [] : [];
    if (isProp && passes.length === 0) passes = this.anyPasses.get(name) ?? [];
    for (const pass of passes) {
      known = true;
      const ctx = { file: pass.file, line: pass.line, params: null };
      alts.push(...(pass.bound ? this.parse(pass.raw, ctx) : [[LIT(pass.raw)]]));
    }
    const def = text.match(new RegExp(`\\b${n}\\s*:\\s*\\{[^{}]*?default\\s*:\\s*(?:\\(\\)\\s*=>\\s*)?(['"\`])((?:(?!\\1)[^\\\\\\n]|\\\\.)*)\\1`));
    if (def) { known = true; alts.push([LIT(unquote(def[2]))]); }
    for (const m of text.matchAll(new RegExp(`(?:const|let|var)\\s+${n}\\s*=\\s*(['"])((?:(?!\\1)[^\\\\\\n]|\\\\.)*)\\1`, 'g'))) {
      known = true; alts.push([LIT(unquote(m[2]))]);
    }
    for (const m of text.matchAll(new RegExp(`^[ \\t]*${n}\\s*:\\s*(['"])((?:(?!\\1)[^\\\\\\n]|\\\\.)*)\\1\\s*,?[ \\t]*$`, 'gm'))) {
      known = true; alts.push([LIT(unquote(m[2]))]);
    }
    const computed = text.match(new RegExp(`^[ \\t]*${n}\\s*\\(\\s*\\)\\s*\\{\\s*return\\s+([^;}]+?);?\\s*\\}`, 'm'))
      ?? text.match(new RegExp(`(?:const|let)\\s+${n}\\s*=\\s*computed\\(\\s*\\(\\)\\s*=>\\s*([^;{\\n]+?)\\)\\s*;?\\s*$`, 'm'));
    if (computed) { known = true; alts.push(...this.parse(computed[1], { file, line: 0, params: null })); }
    const objectKeys = this.#vforObjectKeys(file, name);
    if (objectKeys) {
      known = true;
      for (const key of objectKeys) alts.push([LIT(key)]);
    }
    if (this.#isIndexName(file, name)) {
      known = true;
      alts.push([{ t: 'hole', kind: 'int', expr: name, prop: name, file, line: 0, xforms: [] }]);
    }
    // v-for item: `name in ['a', 'b']` or `name in LIST` with LIST a list of strings in this file
    for (const m of text.matchAll(new RegExp(`v-for\\s*=\\s*"\\s*\\(?\\s*${n}\\s*(?:,[^)"]*)?\\)?\\s+(?:in|of)\\s+([^"]+)"`, 'g'))) {
      known = true;
      const iterable = m[1].trim();
      let items = null;
      if (iterable.startsWith('[')) {
        items = stringArray(iterable, 0);
      } else if (/^[A-Za-z_$][\w$]*$/.test(iterable)) {
        const list = escapeRegex(iterable);
        const decl = text.match(new RegExp(`(?:(?:const|let)\\s+${list}\\s*=|^[ \\t]*${list}\\s*:)\\s*(?:Object\\.freeze\\(\\s*)?\\[`, 'm'));
        if (decl) items = stringArray(text, decl.index + decl[0].length - 1);
      }
      if (items && items.length > 0) for (const item of items) alts.push([LIT(item.value)]);
      else alts.push([{ t: 'hole', kind: 'opaque', expr: name, prop: name, file, line: this.line(file, m.index), xforms: [] }]);
    }
    // a script local set from an expression (`const key = this.columnKey(colIdx)`), only when
    // nothing above names the value: every such declaration of the file is an alternative
    if (!known) {
      for (const m of text.matchAll(new RegExp(`(?<![\\w$.])(?:const|let|var)\\s+${n}\\s*=\\s*([^\\n;]+)`, 'g'))) {
        const value = m[1].trim();
        if (/^['"]/.test(value) || /[=>{]\s*$/.test(value)) continue; // literal (handled above) / multi-line
        known = true;
        alts.push(...this.parse(value, { file, line: this.line(file, m.index), params: null }));
      }
    }
    return known ? alts : null;
  }

  /** Flat variants (literals and holes only) of a reference. */
  #flatRef(sym) {
    const key = sym.file + '|' + sym.name;
    if (this.refMemo.has(key)) return this.refMemo.get(key);
    if (this.refBusy.has(key)) return []; // recursive component: one level is enough
    this.refBusy.add(key);
    const sources = this.#refSources(sym.file, sym.name);
    let out;
    if (sources === null) {
      out = null; // unknown: an open hole, located at each use
    } else {
      const seen = new Map();
      for (const alt of sources) for (const flat of this.#flatten(alt)) seen.set(flatKey(flat), flat);
      // known to be set, but by nothing this scan can follow: an open hole, never "no id"
      out = seen.size > 0 ? [...seen.values()] : null;
    }
    this.refBusy.delete(key);
    this.refMemo.set(key, out);
    return out;
  }

  #flatten(seq) {
    let out = [[]];
    for (const sym of seq) {
      let options;
      if (sym.t === 'lit') options = [[sym]];
      else if (sym.t === 'hole') options = this.#holeOptions(sym);
      else if (sym.t === 'item') options = this.#itemOptions(sym);
      else if (sym.t === 'ref') {
        const flats = this.#flatRef(sym);
        options = flats === null
          ? [[{ t: 'hole', kind: 'opaque', expr: sym.name, prop: sym.name, file: sym.file, line: sym.line, xforms: [] }]]
          : flats;
      } else if (sym.t === 'xform') {
        options = [];
        for (const alt of sym.inner) {
          for (const flat of this.#flatten(alt)) {
            if (sym.fn && flat.every((s) => s.t === 'lit')) {
              options.push([LIT(sym.fn(flat.map((s) => s.v).join('')))]);
            } else if (sym.fn && flat.length === 1 && flat[0].kind === 'opaque') {
              options.push([{ ...flat[0], expr: sym.expr, xforms: [...flat[0].xforms, sym.fn] }]);
            } else {
              options.push([this.hole(sym.expr, sym.ctx)]);
            }
          }
        }
      }
      const next = [];
      for (const head of out) for (const tail of options) next.push(mergeLits([...head, ...tail]));
      out = next;
      if (out.length > MAX_VARIANTS) throw new Error(`${RULE_ID}: more than ${MAX_VARIANTS} variants while expanding ${seq.map((s) => s.v ?? s.name ?? s.expr).join(' + ')}`);
    }
    return out;
  }

  /**
   * A hole whose values the source lists becomes those literals: a CLOSED hole takes the
   * literals assigned anywhere to its property and nothing else; a member hole (`r.key`) also
   * takes the literals its own file assigns to that property (`key: 'turnsRatio'`) and stays
   * open for run-time values.
   */
  #holeOptions(hole) {
    if (hole.kind !== 'opaque' || !hole.prop) return [[hole]];
    if (CLOSED_HOLE_PROPS.has(hole.prop)) {
      const values = [...(this.harvest.get(hole.prop) ?? [])];
      return values.length > 0 ? values.map((v) => [LIT(v)]) : [[hole]];
    }
    if (!/\.[A-Za-z_$][\w$]*$/.test(hole.expr)) return [[hole]];
    const own = [...(this.fileHarvest.get(hole.file)?.get(hole.prop) ?? [])];
    if (own.length === 0 || own.length > MAX_LISTED_VALUES) return [[hole]];
    const closed = this.#memberClosed(hole.file, hole.prop);
    if (closed) return closed.map((v) => [LIT(v)]);
    return [...own.map((v) => [LIT(v)]), [hole]];
  }

  /**
   * The values of property `prop` when every `prop: VALUE` of `file` is a string literal or
   * hands on the same property of another object (`state: verdict.state`), and no object of the
   * file sets it by shorthand (`{ state }`): the file's literals, and, for hand-ons, the literals
   * the scanned source assigns to `prop` anywhere. null (open) otherwise.
   */
  #memberClosed(file, prop) {
    const entry = this.files.get(file);
    entry.memberClosed ??= new Map();
    if (entry.memberClosed.has(prop)) return entry.memberClosed.get(prop);
    // comments describe values (`// { state: 'a' | 'b' }`), they do not assign them
    entry.uncommented ??= entry.text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|\s)\/\/.*$/gm, '$1');
    const text = entry.uncommented;
    const n = escapeRegex(prop);
    let closed = true;
    let handsOn = false;
    if (new RegExp(`[{,]\\s*${n}\\s*(?=[,}])`).test(text)) closed = false;
    for (const m of text.matchAll(new RegExp(`(?<![\\w$.'"\`-])${n}\\s*:(?!:)\\s*`, 'g'))) {
      if (!closed) break;
      const rest = text.slice(m.index + m[0].length);
      const value = splitTop(rest.split('\n')[0], ',')[0].replace(/[\s})\]]+$/, '').trim();
      if (/^(['"])(?:(?!\1)[^\\]|\\.)*\1$/.test(value)) continue;
      if (new RegExp(`^[A-Za-z_$][\\w$]*(?:\\??\\.[A-Za-z_$][\\w$]*)*\\??\\.${n}$`).test(value)) { handsOn = true; continue; }
      closed = false;
    }
    const values = closed
      ? [...new Set([...(this.fileHarvest.get(file)?.get(prop) ?? []), ...(handsOn ? this.harvest.get(prop) ?? [] : [])])]
      : null;
    const out = values && values.length > 0 && values.length <= MAX_LISTED_VALUES ? values : null;
    entry.memberClosed.set(prop, out);
    return out;
  }

  /* ── expansion into the ids the app can emit ── */

  #expand() {
    this.staticIds = new Map();   // id → { file, line }      written literally in an attribute
    this.fullIds = new Map();     // id → { file, line }      composed, no hole left
    this.holeProds = [];          // { seq, file, line, key }  at least one hole
    this.bareHoleProds = [];      // productions with no literal text at all (not used for matching)
    const seenHole = new Set();
    for (const prod of this.productions) {
      const site = { file: prod.file, line: prod.line };
      if (prod.isStatic) {
        const id = prod.alts[0][0].v;
        if (!this.staticIds.has(id)) this.staticIds.set(id, site);
        continue;
      }
      for (const alt of prod.alts) {
        for (const flat of this.#flatten(alt)) {
          if (flat.length === 0) continue;
          if (flat.every((s) => s.t === 'lit')) {
            const id = flat.map((s) => s.v).join('');
            if (id && !this.fullIds.has(id)) this.fullIds.set(id, site);
          } else {
            const key = flatKey(flat);
            if (seenHole.has(key)) continue;
            seenHole.add(key);
            if (!flat.some((s) => s.t === 'lit' && /[A-Za-z0-9]/.test(s.v))) {
              // an id that is only a run-time value names nothing a test id could be held against
              this.bareHoleProds.push({ ...site, text: flat.map((s) => (s.t === 'lit' ? s.v : `{${s.expr}}`)).join('') });
              continue;
            }
            this.holeProds.push(makeHoleProd(flat, site));
          }
        }
      }
    }
  }

  /** True when the hole only takes values listed in the source (CLOSED_HOLE_PROPS). */
  isClosed(hole) {
    return Boolean(hole.prop) && CLOSED_HOLE_PROPS.has(hole.prop);
  }

  /**
   * Values the source shows for a hole: the string literals assigned anywhere to a property of
   * the hole's name, and every string literal of the file the hole's expression is written in,
   * each passed through the hole's transforms.
   */
  holeValues(hole) {
    if (hole.values) return hole.values;
    const raw = new Set(hole.prop ? this.harvest.get(hole.prop) ?? [] : []);
    if (!this.isClosed(hole)) for (const v of this.#fileLiterals(hole.file)) raw.add(v);
    const out = new Set();
    for (const v of raw) {
      try { out.add(hole.xforms.reduce((acc, fn) => fn(acc), v)); } catch { /* a literal the transform does not take */ }
    }
    hole.values = [...out];
    return hole.values;
  }

  #fileLiterals(file) {
    const entry = this.files.get(file);
    entry.literals ??= [...entry.text.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)].map((m) => unquote(m[1] ?? m[2]));
    return entry.literals;
  }
}

/**
 * A helper body made only of `const X = EXPR`, `if (COND) return EXPR` and `return EXPR`
 * statements: { returns, locals }, or null for anything else (loops, assignments, calls).
 */
function readReturnBody(body) {
  const returns = [];
  const locals = [];
  const clean = body.replace(/^\s*\/\/.*$/gm, '');
  for (const piece of splitTop(clean, '\n').flatMap((s) => splitTop(s, ';'))) {
    let st = piece.trim();
    if (st === '') continue;
    const decl = st.match(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/);
    if (decl) { locals.push([decl[1], decl[2].trim()]); continue; }
    if (/^if\s*\(/.test(st)) {
      const close = matchClose(st, st.indexOf('('));
      if (close === -1) return null;
      st = st.slice(close).trim();
    }
    const ret = st.match(/^return\s+([\s\S]+)$/);
    if (!ret) return null;
    returns.push(ret[1].trim());
  }
  return returns.length > 0 ? { returns, locals } : null;
}

function mergeLits(seq) {
  const out = [];
  for (const sym of seq) {
    if (sym.t === 'lit' && sym.v === '') continue;
    const last = out[out.length - 1];
    if (sym.t === 'lit' && last?.t === 'lit') out[out.length - 1] = LIT(last.v + sym.v);
    else out.push(sym);
  }
  return out;
}

function flatKey(flat) {
  return flat.map((s) => (s.t === 'lit' ? 'L' + s.v : `H${s.kind}:${s.file}:${s.expr}:${s.xforms.length}`)).join('\u0001');
}

const isAlnum = (c) => typeof c === 'string' && /[A-Za-z0-9]/.test(c);

/**
 * A production with holes, ready for matching. For every hole it records the ANCHOR a test id
 * must spell out literally before the hole may take any of its static text: the last word of
 * the app's literal text on the left of the hole (`chip` in `-WindingStudio-chip-{name}`), or,
 * for a hole that opens the id, the first word on its right. Without this a `$=` selector would
 * hide all app literals in its open end and pour its text into the holes.
 */
function makeHoleProd(flat, site) {
  const tokens = []; // chars and hole objects
  for (const sym of flat) {
    if (sym.t === 'lit') tokens.push(...sym.v);
    else tokens.push(sym);
  }
  const anchorStart = new Map(); // hole index → index the literal run must reach back to
  const anchorEnd = new Map();   // hole index → index (exclusive) the literal run must reach on the right
  const words = new Set();
  tokens.forEach((token, j) => {
    if (typeof token === 'string') return;
    let k = j - 1;
    while (k >= 0 && !isAlnum(tokens[k])) k--;
    if (k >= 0) {
      const end = k + 1;
      while (k >= 0 && isAlnum(tokens[k])) k--;
      anchorStart.set(j, k + 1);
      words.add(tokens.slice(k + 1, end).join(''));
      return;
    }
    k = j + 1;
    while (k < tokens.length && typeof tokens[k] === 'string' && !isAlnum(tokens[k])) k++;
    if (k < tokens.length && typeof tokens[k] === 'string') {
      const start = k;
      while (k < tokens.length && isAlnum(tokens[k])) k++;
      anchorEnd.set(j, k);
      words.add(tokens.slice(start, k).join(''));
    }
  });
  const first = flat[0];
  const last = flat[flat.length - 1];
  return {
    seq: flat, tokens, anchorStart, anchorEnd, words: [...words], file: site.file, line: site.line,
    head: first.t === 'lit' ? first.v : '',
    tail: last.t === 'lit' ? last.v : '',
    regex: new RegExp('^' + flat.map((s) => (s.t === 'lit' ? escapeRegex(s.v) : s.kind === 'int' ? '\\d+' : '[\\s\\S]+')).join('') + '$'),
    // holes as a character no test literal contains: only a test interpolation can cover them
    sentinel: flat.map((s) => (s.t === 'lit' ? s.v : '\u0001')).join(''),
    text: flat.map((s) => (s.t === 'lit' ? s.v : `{${s.expr}}`)).join(''),
  };
}

/* ── test ids ───────────────────────────────────────────────────────────── */

const WILD = null; // a test token that is an interpolation or an operator's open end

function isTestSource(rel) {
  if (rel.startsWith('tests/_scratch/') || rel.startsWith('tests/docshots/')) return false;
  if (rel.endsWith('.spec.js')) return true;
  if (rel.startsWith('tests/utils/') && rel.endsWith('.js')) return true;
  return rel === 'tests/_coverage.js';
}

/** Module-level `const NAME = '<string>'` values of a test file that no other binding shadows. */
function moduleConstants(text) {
  const raw = new Map();
  for (const m of text.matchAll(/^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(['"`])((?:(?!\2)[^\\\n]|\\.)*)\2\s*;?[ \t]*(?:\/\/.*)?$/gm)) {
    raw.set(m[1], { quote: m[2], body: m[3] });
  }
  const shadowed = (name) => {
    const n = escapeRegex(name);
    if ((text.match(new RegExp(`\\b(?:const|let|var)\\s+${n}\\b`, 'g')) ?? []).length !== 1) return true;
    // a parameter or a destructured binding of the same name
    for (const m of text.matchAll(/(?:function\b[^(]*\(([^)]*)\)|\(([^()]*)\)\s*=>|(?:const|let|var)\s*[{[]([^}\]]*)[}\]]\s*=|for\s*\(\s*(?:const|let|var)\s+([^)]*?)\s+(?:of|in)\b)/g)) {
      const list = m[1] ?? m[2] ?? m[3] ?? m[4] ?? '';
      if (new RegExp(`(?:^|[\\s,{[:])${n}(?:$|[\\s,}\\]=])`).test(list)) return true;
    }
    return new RegExp(`(?:^|[^\\w$.])${n}\\s*=>`).test(text);
  };
  const resolved = new Map();
  const resolve = (name, depth) => {
    if (resolved.has(name)) return resolved.get(name);
    const entry = raw.get(name);
    if (!entry || depth > 4 || shadowed(name)) return null;
    let value = entry.body;
    if (entry.quote === '`') {
      let failed = false;
      value = value.replace(/\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g, (_, inner) => {
        const v = resolve(inner, depth + 1);
        if (v === null) failed = true;
        return v ?? '';
      });
      if (failed || value.includes('${')) return null;
    }
    value = unquote(value);
    resolved.set(name, value);
    return value;
  };
  for (const name of raw.keys()) resolve(name, 0);
  return resolved;
}

function isCommented(text, starts, offset) {
  const lineStart = starts[lineAt(starts, offset) - 1];
  const before = text.slice(lineStart, offset);
  if (/^\s*(?:\*|\/\*)/.test(before)) return true;
  const slashes = before.search(/(?<!:)\/\//);
  return slashes !== -1;
}

/** Read a selector value starting at `at` (just after `data-cy=`): parts and the end offset. */
function readSelectorValue(text, at) {
  let i = at;
  let closer = null;
  if (text[i] === '\\' && (text[i + 1] === '"' || text[i + 1] === '\'')) { closer = text.slice(i, i + 2); i += 2; }
  else if (text[i] === '"' || text[i] === '\'') { closer = text[i]; i += 1; }
  const parts = [];
  let lit = '';
  for (; i < text.length; i++) {
    if (closer !== null && text.startsWith(closer, i)) break;
    if (closer === null && /[\]\s'"`)]/.test(text[i])) break;
    if (text[i] === '\n') return null;
    if (text[i] === '$' && text[i + 1] === '{') {
      const end = matchClose(text, i + 1);
      if (end === -1) return null;
      if (lit) { parts.push({ lit }); lit = ''; }
      parts.push({ wild: text.slice(i + 2, end - 1).trim() });
      i = end - 1;
      continue;
    }
    if (text[i] === '\\' && closer !== null && closer.length === 1) { lit += text[i + 1] ?? ''; i++; continue; }
    lit += text[i];
  }
  if (lit) parts.push({ lit });
  return { parts, end: i };
}

function normalizeParts(parts, constants) {
  const out = [];
  for (const part of parts) {
    let piece = part;
    if (part.wild !== undefined && constants.has(part.wild)) piece = { lit: constants.get(part.wild) };
    const last = out[out.length - 1];
    if (piece.lit !== undefined && last?.lit !== undefined) last.lit += piece.lit;
    else out.push({ ...piece });
  }
  return out;
}

function displayOf(parts) {
  return parts.map((p) => (p.lit !== undefined ? p.lit : '${' + p.wild + '}')).join('');
}

/** String literals of the array literal opening at `open` ('['), or null if it holds more. */
function stringArray(text, open) {
  const close = matchClose(text, open);
  if (close === -1) return null;
  const body = text.slice(open + 1, close - 1).replace(/\/\/.*$/gm, '');
  const items = [];
  for (const piece of splitTop(body, ',')) {
    const t = piece.trim();
    if (t === '') continue;
    if (!((t[0] === '\'' || t[0] === '"') && skipString(t, 0) === t.length)) return null;
    items.push({ value: unquote(t.slice(1, -1)), offset: open + 1 + text.slice(open + 1).indexOf(t) });
  }
  return items;
}

/**
 * Follow an interpolation-only token (`[data-cy="${cy}"]`) one step back to string literals:
 * a `for (const cy of [...])` / `for (const cy of NAME)` list, or the arguments passed to the
 * enclosing helper. Returns [{ value, file, offset }] or null when it cannot be followed.
 */
function followInterpolation(name, rel, text, offset, sources) {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return null;
  const n = escapeRegex(name);
  const before = text.slice(0, offset);
  const candidates = [];
  const loopRe = new RegExp(`for\\s*\\(\\s*(?:const|let)\\s+${n}\\s+of\\s+`, 'g');
  for (const m of before.matchAll(loopRe)) candidates.push({ kind: 'loop', index: m.index, after: m.index + m[0].length });
  const fnRe = /(?:(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^()]*)\)\s*=>)/g;
  for (const m of before.matchAll(fnRe)) {
    const params = (m[2] ?? m[4]).split(',').map((p) => p.trim().split('=')[0].trim());
    const position = params.indexOf(name);
    if (position !== -1) candidates.push({ kind: 'fn', index: m.index, fn: m[1] ?? m[3], position });
  }
  if (candidates.length === 0) return null;
  const nearest = candidates.sort((a, b) => b.index - a.index)[0];
  const out = [];
  if (nearest.kind === 'loop') {
    let open = nearest.after;
    if (text[open] !== '[') {
      const listName = text.slice(open).match(/^([A-Za-z_$][\w$]*)\s*\)/);
      if (!listName) return null;
      const decl = text.match(new RegExp(`(?:const|let)\\s+${escapeRegex(listName[1])}\\s*=\\s*(?:Object\\.freeze\\(\\s*)?\\[`));
      if (!decl) return null;
      open = decl.index + decl[0].length - 1;
    }
    const items = stringArray(text, open);
    if (!items) return null;
    for (const item of items) out.push({ value: item.value, file: rel, offset: item.offset });
    return out;
  }
  // helper arguments: calls in the same file, and in every test file when the helper is exported
  const fn = escapeRegex(nearest.fn);
  const exported = new RegExp(`export\\s+(?:async\\s+)?(?:function|const)\\s+${fn}\\b`).test(text);
  let followedAll = true;
  for (const [otherRel, otherText] of exported ? sources : [[rel, text]]) {
    for (const call of otherText.matchAll(new RegExp(`(?<![\\w$.])${fn}\\(`, 'g'))) {
      const open = call.index + call[0].length - 1;
      const close = matchClose(otherText, open);
      if (close === -1) continue;
      if (/^\s*(?:\{|=>)/.test(otherText.slice(close))) continue; // the definition
      if (/function\s+$/.test(otherText.slice(0, call.index))) continue;
      const arg = splitTop(otherText.slice(open + 1, close - 1), ',')[nearest.position]?.trim();
      if (arg && (arg[0] === '\'' || arg[0] === '"') && skipString(arg, 0) === arg.length) {
        out.push({ value: unquote(arg.slice(1, -1)), file: otherRel, offset: call.index });
      } else {
        followedAll = false;
      }
    }
  }
  return out.length > 0 || followedAll ? Object.assign(out, { partial: !followedAll }) : null;
}

export function collectTestIds(repoRoot) {
  const testsDir = path.join(repoRoot, 'tests');
  const sources = new Map();
  for (const full of walk(testsDir, []).sort()) {
    const rel = path.relative(repoRoot, full).split(path.sep).join('/');
    if (isTestSource(rel)) sources.set(rel, fs.readFileSync(full, 'utf-8'));
  }
  const refs = []; // { file, line, op, parts, form }
  const stats = {
    files: sources.size, occurrences: 0, occurrencesSpecs: 0, occurrencesUtils: 0,
    interpolationOnly: 0, interpolationFollowed: 0, interpolationNotChecked: [],
    indirect: 0, noStaticText: 0,
  };
  const push = (ref) => {
    const text = ref.parts.filter((p) => p.lit !== undefined).map((p) => p.lit).join('');
    if (!/[A-Za-z0-9]/.test(text)) { stats.noStaticText++; return; }
    refs.push(ref);
  };

  for (const [rel, text] of sources) {
    const starts = lineStarts(text);
    const constants = moduleConstants(text);
    const isSpec = rel.endsWith('.spec.js');

    const matches = [...text.matchAll(/data-cy\s*([$^*~|]?)=\s*/g)];
    for (let k = 0; k < matches.length; k++) {
      const m = matches[k];
      if (isCommented(text, starts, m.index)) continue;
      const value = readSelectorValue(text, m.index + m[0].length);
      if (!value || value.parts.length === 0) continue;
      stats.occurrences++;
      if (isSpec) stats.occurrencesSpecs++; else stats.occurrencesUtils++;
      const line = lineAt(starts, m.index);
      const op = m[1] === '' ? '=' : m[1] + '=';
      const parts = normalizeParts(value.parts, constants);
      // compound selector on one element: `[data-cy*="A"][data-cy$="B"]`, both must hold
      const conds = [{ op, parts }];
      for (let end = value.end; k + 1 < matches.length;) {
        const closer = text[end] === '\\' ? 2 : /['"]/.test(text[end]) ? 1 : 0;
        const at = end + closer;
        if (!(text.startsWith('][', at) && matches[k + 1].index === at + 2)) break;
        const next = matches[k + 1];
        const nextValue = readSelectorValue(text, next.index + next[0].length);
        if (!nextValue || nextValue.parts.length === 0) break;
        k++;
        stats.occurrences++;
        if (isSpec) stats.occurrencesSpecs++; else stats.occurrencesUtils++;
        conds.push({ op: next[1] === '' ? '=' : next[1] + '=', parts: normalizeParts(nextValue.parts, constants) });
        end = nextValue.end;
      }
      if (conds.length > 1) {
        push({ file: rel, line, op: 'and', conds, parts: conds.flatMap((c) => c.parts), form: 'selector' });
        continue;
      }
      if (parts.length === 1 && parts[0].wild !== undefined) {
        stats.interpolationOnly++;
        const followed = followInterpolation(parts[0].wild, rel, text, m.index, sources);
        if (followed === null) {
          stats.interpolationNotChecked.push({ file: rel, line, expr: parts[0].wild });
          continue;
        }
        stats.interpolationFollowed++;
        if (followed.partial) stats.interpolationNotChecked.push({ file: rel, line, expr: parts[0].wild, partial: true });
        for (const item of followed) {
          const src = sources.get(item.file);
          stats.indirect++;
          push({ file: item.file, line: lineAt(lineStarts(src), item.offset), op, parts: [{ lit: item.value }], form: 'followed' });
        }
        continue;
      }
      push({ file: rel, line, op, parts, form: 'selector' });
    }

    // object properties named cy / *Cy holding an id
    for (const m of text.matchAll(/(?<![-\w$"'[.])([A-Za-z_$]*[cC]y)\s*:\s*(['"])((?:(?!\2)[^\\\n]|\\.)*)\2/g)) {
      if (isCommented(text, starts, m.index)) continue;
      if (!/^(cy|[A-Za-z_$]+Cy)$/.test(m[1])) continue;
      stats.indirect++;
      push({ file: rel, line: lineAt(starts, m.index), op: '=', parts: [{ lit: unquote(m[3]) }], form: 'property ' + m[1] });
    }

    // wizard catalogue: w(key, title, linkCy, wizardPrefix, ...)
    if (rel === 'tests/utils/catalog.js') {
      for (const m of text.matchAll(/^\s*w\(/gm)) {
        const open = m.index + m[0].length - 1;
        const close = matchClose(text, open);
        if (close === -1) continue;
        const arg = splitTop(text.slice(open + 1, close - 1), ',')[2]?.trim();
        if (!arg || !((arg[0] === '\'' || arg[0] === '"') && skipString(arg, 0) === arg.length)) continue;
        stats.indirect++;
        push({ file: rel, line: lineAt(starts, m.index), op: '=', parts: [{ lit: unquote(arg.slice(1, -1)) }], form: 'catalogue linkCy' });
      }
    }
  }

  // one entry per distinct id, first use first
  const distinct = new Map();
  for (const ref of refs) {
    const display = ref.conds
      ? ref.conds.map((c) => `[data-cy${c.op}"${displayOf(c.parts)}"]`).join('')
      : displayOf(ref.parts);
    const key = ref.op + ' ' + display;
    if (!distinct.has(key)) distinct.set(key, { ...ref, display, uses: 0, usesSpecs: 0, usesUtils: 0 });
    const entry = distinct.get(key);
    entry.uses++;
    (entry.sites ||= []).push({ file: ref.file, line: ref.line, form: ref.form });
    if (ref.file.endsWith('.spec.js')) entry.usesSpecs++; else entry.usesUtils++;
  }
  return { ids: [...distinct.values()], refs, stats };
}

/* ── matcher ────────────────────────────────────────────────────────────── */

const OK = 0;
const DYN = 1;
const FAIL = 2;

/** Test tokens: characters, and WILD for interpolations and the open ends of $= ^= *=. */
function testTokens(op, parts) {
  const tokens = [];
  const pushWild = () => { if (tokens[tokens.length - 1] !== WILD || tokens.length === 0) tokens.push(WILD); };
  if (op === '$=' || op === '*=') pushWild();
  for (const part of parts) {
    if (part.lit !== undefined) tokens.push(...part.lit);
    else pushWild();
  }
  if (op === '^=' || op === '*=') pushWild();
  return tokens;
}

function tokensRegex(tokens) {
  return new RegExp('^' + tokens.map((t) => (t === WILD ? '[\\s\\S]*' : escapeRegex(t))).join('') + '$');
}

function unify(model, tokens, prod) {
  const T = tokens;
  const A = prod.tokens;
  const memo = new Map();

  /** Class of hole A[j] taking test tokens [from, to); `run` = where the literal run began. */
  const spanClass = (j, from, to, run) => {
    const hole = A[j];
    let text = '';
    let hasWild = false;
    for (let k = from; k < to; k++) {
      if (T[k] === WILD) hasWild = true; else text += T[k];
    }
    if (text === '') return { cls: OK, literal: false, exact: to - from === 1 };
    // static text of the test id goes into the hole: the anchor must have been spelled out
    if (prod.anchorStart.has(j)) {
      if (run > prod.anchorStart.get(j)) return { cls: FAIL };
    } else if (prod.anchorEnd.has(j)) {
      for (let k = j + 1, t = to; k < prod.anchorEnd.get(j); k++, t++) if (T[t] !== A[k]) return { cls: FAIL };
    } else {
      return { cls: FAIL };
    }
    const literal = !hasWild;
    if (hole.kind === 'int') return /^\d+$/.test(text) ? { cls: OK, literal } : { cls: FAIL };
    const rx = tokensRegex(T.slice(from, to));
    if (model.holeValues(hole).some((v) => rx.test(v))) return { cls: OK, literal };
    // not a value the source shows: a closed hole takes nothing else, and a run-time value is
    // one segment of a dash-joined id, never several
    // (several only for a hole that ends an id spelled out in full from its first character)
    const mayHoldDashes = j === A.length - 1 && run === 0;
    if (model.isClosed(hole) || (text.includes('-') && !mayHoldDashes)) return { cls: FAIL };
    return {
      cls: DYN, literal,
      dyn: { expr: hole.expr, file: hole.file, text: T.slice(from, to).map((t) => (t === WILD ? '*' : t)).join('') },
    };
  };

  // state: test index i, app index j, run = app index where the current run of literally
  // matched app tokens began (j when the run is empty)
  const best = (i, j, run) => {
    const key = (i * 4096 + j) * 4096 + run;
    if (memo.has(key)) return memo.get(key);
    let result;
    if (j === A.length) {
      result = T.slice(i).every((t) => t === WILD) ? { cls: OK, dyn: [] } : { cls: FAIL };
    } else if (i === T.length) {
      result = { cls: FAIL };
    } else if (typeof A[j] === 'string') {
      if (T[i] === WILD) {
        const a = best(i, j + 1, j + 1);
        result = a.cls === OK ? a : pick(a, best(i + 1, j, run));
      } else {
        result = T[i] === A[j] ? best(i + 1, j + 1, run) : { cls: FAIL };
      }
    } else {
      result = { cls: FAIL };
      for (let e = i + 1; e <= T.length; e++) {
        const span = spanClass(j, i, e, run);
        if (span.cls === FAIL) continue;
        // an interpolation that stands exactly for this hole does not break the literal run
        const nextRun = span.literal || span.exact ? run : j + 1;
        const tails = [best(e, j + 1, nextRun)];
        if (T[e - 1] === WILD) tails.push(best(e - 1, j + 1, j + 1));
        for (const tail of tails) {
          if (tail.cls === FAIL) continue;
          result = pick(result, { cls: Math.max(span.cls, tail.cls), dyn: span.dyn ? [span.dyn, ...tail.dyn] : tail.dyn });
        }
        if (result.cls === OK) break;
      }
    }
    memo.set(key, result);
    return result;
  };
  return best(0, 0, 0);
}

function pick(a, b) {
  if (a.cls !== b.cls) return a.cls < b.cls ? a : b;
  if (a.cls !== DYN) return a;
  const size = (r) => r.dyn.reduce((n, d) => n + d.text.length, 0);
  return size(a) <= size(b) ? a : b;
}

/**
 * Classify one test id against the app model.
 * @returns {{ cls: 'static'|'composed'|'dynamic'|'unmatched', via?: object }}
 */
export function classify(model, op, parts, conds = null) {
  if (op === 'and') return classifyAnd(model, conds);
  return classifyTokens(model, testTokens(op, parts));
}

const CLASS_RANK = { static: 0, composed: 1, dynamic: 2, unmatched: 3 };

/**
 * Every id that satisfies two attribute conditions at once, written as token sequences: the two
 * literals placed one after the other with a gap, or overlapping where their characters agree,
 * kept only where each condition's anchors (`^=` start, `$=` end, `=` both) allow it.
 */
function conjunctionTokens(a, b) {
  const anchor = (op) => ({ start: op === '=' || op === '^=', end: op === '=' || op === '$=' });
  const x = { s: a.parts[0].lit, ...anchor(a.op) };
  const y = { s: b.parts[0].lit, ...anchor(b.op) };
  const out = [];
  // d = offset of y relative to x
  for (let d = -y.s.length; d <= x.s.length; d++) {
    const overlapFrom = Math.max(0, d);
    const overlapTo = Math.min(x.s.length, d + y.s.length);
    let agree = true;
    for (let i = overlapFrom; i < overlapTo; i++) if (x.s[i] !== y.s[i - d]) { agree = false; break; }
    if (!agree) continue;
    const startOff = { x: Math.max(0, -d), y: Math.max(0, d) };
    const endX = startOff.x + x.s.length;
    const endY = startOff.y + y.s.length;
    const total = Math.max(endX, endY);
    if (x.start && startOff.x !== 0) continue;
    if (y.start && startOff.y !== 0) continue;
    if (x.end && endX !== total) continue;
    if (y.end && endY !== total) continue;
    const merged = d >= 0 ? x.s + y.s.slice(x.s.length - d) : y.s + x.s.slice(y.s.length + d);
    const tokens = [];
    if (!x.start && !y.start) tokens.push(WILD);
    tokens.push(...merged);
    if (!x.end && !y.end) tokens.push(WILD);
    out.push(tokens);
  }
  // the two literals apart, with anything between them
  for (const [p, q] of [[x, y], [y, x]]) {
    if (p.end || q.start) continue;
    out.push([...(p.start ? [] : [WILD]), ...p.s, WILD, ...q.s, ...(q.end ? [] : [WILD])]);
  }
  return out;
}

function classifyAnd(model, conds) {
  const literalOnly = conds.length === 2 && conds.every((c) => c.parts.length === 1 && c.parts[0].lit !== undefined);
  if (!literalOnly) {
    // not merged: every condition must hold on its own (weaker than one element holding both)
    let worst = null;
    for (const c of conds) {
      const r = classifyTokens(model, testTokens(c.op, c.parts));
      if (!worst || CLASS_RANK[r.cls] > CLASS_RANK[worst.cls]) worst = r;
    }
    return worst;
  }
  let best = { cls: 'unmatched' };
  for (const tokens of conjunctionTokens(conds[0], conds[1])) {
    const r = classifyTokens(model, tokens);
    if (CLASS_RANK[r.cls] < CLASS_RANK[best.cls]) best = r;
    if (best.cls === 'static') break;
  }
  return best;
}

function classifyTokens(model, tokens) {
  const hasWild = tokens.includes(WILD);
  const literalText = tokens.map((t) => (t === WILD ? '\u0002' : t)).join('');
  if (!hasWild) {
    if (model.staticIds.has(literalText)) return { cls: 'static', via: model.staticIds.get(literalText) };
    if (model.fullIds.has(literalText)) return { cls: 'composed', via: model.fullIds.get(literalText) };
  } else {
    const rx = tokensRegex(tokens);
    for (const [id, site] of model.staticIds) if (rx.test(id)) return { cls: 'static', via: { ...site, id } };
    for (const [id, site] of model.fullIds) if (rx.test(id)) return { cls: 'composed', via: { ...site, id } };
    // holes covered by the test's own interpolations / open ends only
    for (const prod of model.holeProds) {
      if (rx.test(prod.sentinel)) return { cls: 'composed', via: { file: prod.file, line: prod.line, id: prod.text } };
    }
  }
  // static text of the test id has to go into a hole: only productions whose anchor word the
  // test id spells out can take it
  let bestDyn = null;
  for (const prod of model.holeProds) {
    if (!hasWild && !prod.regex.test(literalText)) continue;
    if (!prod.words.some((w) => literalText.includes(w))) continue;
    const result = unify(model, tokens, prod);
    if (result.cls === OK) return { cls: 'composed', via: { file: prod.file, line: prod.line, id: prod.text } };
    if (result.cls === DYN && (!bestDyn || pick(bestDyn.result, result) !== bestDyn.result)) bestDyn = { result, prod };
  }
  if (bestDyn) {
    return {
      cls: 'dynamic',
      via: { file: bestDyn.prod.file, line: bestDyn.prod.line, id: bestDyn.prod.text, holes: bestDyn.result.dyn },
    };
  }
  return { cls: 'unmatched' };
}

/* ── rule entry points ──────────────────────────────────────────────────── */

/**
 * ABSENCE GUARD: a test that asserts an id is gone (`expect(page.locator('[data-cy$="X"]')).toHaveCount(0)`)
 * is not stale when the app cannot produce X; that is what it checks. Accepted only when EVERY use of the
 * id is such a statement: an `expect(` opened on the id's own line whose matcher is `.toHaveCount(0)`,
 * or a one-line locator helper (`const NAME = (page) => page.locator(...)`) every call of which, in its
 * file, sits in such a statement. Any other use of an unproducible id keeps it a finding.
 */
const ZERO_COUNT = /\.toHaveCount\(\s*0\s*\)\s*;/;
function statementFrom(lines, i) {
  let stmt = '';
  for (let k = i; k < Math.min(lines.length, i + 5); k++) { stmt += lines[k] + '\n'; if (/;\s*(\/\/.*)?$/.test(lines[k])) break; }
  return stmt;
}
function isZeroCountExpect(stmt) { return /^\s*(await\s+)?expect\s*\(/.test(stmt) && ZERO_COUNT.test(stmt) && !/\.not\s*\.\s*toHaveCount/.test(stmt); }
function isAbsenceGuard(repoRoot, id) {
  if (!id.sites || !id.sites.length) return false;
  return id.sites.every((site) => {
    if (site.form !== 'selector' || !site.file || !site.line) return false;
    const file = path.isAbsolute(site.file) ? site.file : path.join(repoRoot, site.file);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const own = lines[site.line - 1] || '';
    if (isZeroCountExpect(statementFrom(lines, site.line - 1))) return true;
    const helper = own.match(/^\s*const\s+([A-Za-z_$][\w$]*)\s*=\s*\(\s*page\s*\)\s*=>\s*page\.locator\(/);
    if (!helper) return false;
    const call = new RegExp(`(?<![\\w$])${helper[1]}\\s*\\(`);
    const calls = lines.map((l, i) => (i !== site.line - 1 && call.test(l) ? i : -1)).filter((i) => i >= 0);
    return calls.length > 0 && calls.every((i) => isZeroCountExpect(statementFrom(lines, i)));
  });
}

export function runDataCyContract(repoRoot) {
  const model = new AppModel(repoRoot);
  const tests = collectTestIds(repoRoot);
  const counts = { total: tests.ids.length, static: 0, composed: 0, dynamic: 0, unmatched: 0, absent: 0 };
  const rows = [];
  for (const id of tests.ids) {
    const result = classify(model, id.op, id.parts, id.conds);
    if (result.cls === 'unmatched' && isAbsenceGuard(repoRoot, id)) result.cls = 'absent';
    counts[result.cls]++;
    rows.push({ ...id, ...result });
  }
  const selector = (row) => (row.op === 'and' ? row.display : `[data-cy${row.op}"${row.display}"]`);
  const findings = rows.filter((r) => r.cls === 'unmatched').map((r) => ({
    file: r.file,
    line: r.line,
    rule: RULE_ID,
    snippet: `${selector(r)}  (${r.uses} use${r.uses === 1 ? '' : 's'}${r.form === 'selector' ? '' : ', ' + r.form})`,
  }));
  return { model, tests, rows, counts, findings, selector };
}

export function summaryLines(run) {
  const { counts, tests, model } = run;
  const s = tests.stats;
  return [
    `${RULE_ID}: ${counts.total} distinct test ids (${s.occurrences} data-cy selectors in ${s.files} files, ${s.indirect} ids read from properties / lists / helper arguments)`,
    `  matched static ${counts.static}, matched composed ${counts.composed}, dynamic with source located ${counts.dynamic}, absence guards ${counts.absent}, unmatched ${counts.unmatched}`,
    `  not checked: ${s.interpolationNotChecked.filter((x) => !x.partial).length} interpolation-only selectors (of ${s.interpolationOnly}; ${s.interpolationFollowed} followed to literals), ${s.noStaticText} selectors without alphanumeric static text`,
    `  app: ${model.stats.files} source files, ${model.staticIds.size} literal ids, ${model.fullIds.size} composed ids, ${model.holeProds.length} productions with a run-time hole`
      + (model.stats.nestedSharedIncluded ? `; ${NESTED_SHARED} differs from WebSharedComponents and is scanned too` : ''),
  ];
}

/**
 * Self-test of the matcher against the real application source: three ids that exist (one per
 * form) must be matched, three made-up ids must be findings. Returns { ok, lines }.
 */
export function selfTest(repoRoot) {
  const model = new AppModel(repoRoot);
  const wild = (name) => ({ wild: name });
  const cases = [
    { name: 'static id', op: '=', parts: [{ lit: 'Header-Load-MAS-file-button' }], expect: ['static'] },
    { name: 'suffix-composed id', op: '=', parts: [wild('prefix'), { lit: '-Core-Advise-button' }], expect: ['composed'] },
    { name: 'title-derived id', op: '=', parts: [{ lit: 'storyline-MagneticBuilder-button' }], expect: ['composed'] },
    { name: 'made-up storyline step', op: '=', parts: [{ lit: 'storyline-DoesNotExist-button' }], expect: ['unmatched'] },
    { name: 'made-up suffix', op: '=', parts: [wild('x'), { lit: '-Core-Advize-button' }], expect: ['unmatched'] },
    { name: 'made-up static id', op: '=', parts: [{ lit: 'Header-Load-MASS-file-button' }], expect: ['unmatched'] },
    // helper with a template literal (cy(suffix)) and its setAttribute wrapper (setCy)
    { name: 'helper-built id', op: '=', parts: [wild('x'), { lit: '-AdvancedCoreInfo-MaterialTable-filter-clear-all' }], expect: ['composed'] },
    { name: 'made-up helper suffix', op: '=', parts: [wild('x'), { lit: '-AdvancedCoreInfo-MaterialTable-filter-clear-some' }], expect: ['unmatched'] },
    // a column field read through `def = this.columns[i]`, from the columns the parent passes
    { name: 'column-key id', op: '=', parts: [wild('x'), { lit: '-AdvancedCoreInfo-MaterialTable-filter-initialPermeabilityA' }], expect: ['composed'] },
    { name: 'made-up column key', op: '=', parts: [wild('x'), { lit: '-AdvancedCoreInfo-MaterialTable-filter-doesNotExist' }], expect: ['unmatched'] },
    // a parameter of an enclosing local arrow (makeGroup('Min', 'min'))
    { name: 'arrow-argument id', op: '=', parts: [wild('x'), { lit: '-AdvancedCoreInfo-ShapeTable-filter-effectiveArea-max' }], expect: ['composed'] },
    { name: 'made-up arrow argument', op: '=', parts: [wild('x'), { lit: '-AdvancedCoreInfo-ShapeTable-filter-effectiveArea-avg' }], expect: ['unmatched'] },
    // the key of a v-for over an object literal (TABS)
    { name: 'object-key id', op: '=', parts: [wild('x'), { lit: '-Cockpit-tab-alternatives' }], expect: ['composed'] },
    { name: 'made-up object key', op: '=', parts: [wild('x'), { lit: '-Cockpit-tab-settings' }], expect: ['unmatched'] },
    { name: 'index for object key', op: '=', parts: [wild('x'), { lit: '-Cockpit-tab-0' }], expect: ['unmatched'] },
    // a member hole whose every assignment is a literal or a hand-on (state: verdict.state)
    { name: 'closed member id', op: '=', parts: [wild('x'), { lit: '-KeyParameter-CoreLosses-held' }], expect: ['composed'] },
    { name: 'made-up closed member', op: '=', parts: [wild('x'), { lit: '-KeyParameter-CoreLosses-HeldAtDataLimit' }], expect: ['unmatched'] },
    // compound selector: both conditions on ONE production
    { name: 'compound selector', op: 'and', conds: [{ op: '*=', parts: [{ lit: '-Performance-' }] }, { op: '$=', parts: [{ lit: '-held' }] }], expect: ['composed'] },
    { name: 'made-up compound', op: 'and', conds: [{ op: '*=', parts: [{ lit: '-Performance-' }] }, { op: '$=', parts: [{ lit: '-doesNotExist' }] }], expect: ['unmatched'] },
    { name: 'compound across ids', op: 'and', conds: [{ op: '*=', parts: [{ lit: '-Cockpit-tab-' }] }, { op: '$=', parts: [{ lit: '-held' }] }], expect: ['unmatched'] },
  ];
  const lines = [];
  let ok = true;
  for (const c of cases) {
    const result = classify(model, c.op, c.parts ?? [], c.conds);
    const pass = c.expect.includes(result.cls);
    ok &&= pass;
    const where = result.via ? `  <- ${result.via.file}:${result.via.line}${result.via.id ? ' ' + result.via.id : ''}` : '';
    lines.push(`  ${pass ? 'PASS' : 'FAIL'}  ${c.name.padEnd(24)} ${c.conds ? c.conds.map((d) => `[data-cy${d.op}"${displayOf(d.parts)}"]`).join('') : `[data-cy="${displayOf(c.parts)}"]`}  expected ${c.expect.join('|')}, got ${result.cls}${where}`);
  }
  return { ok, lines };
}
