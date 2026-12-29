// Decides whether a Prisma migration may ship without asking the owner. Used by expansion-merge.mjs: `prisma
// migrate deploy` runs against the production DB during the deploy and nothing rolls it back.
//
// Allow-list, mirroring deployment.md clause ③ 「DB」 — change both together. Anything not recognised needs the
// owner: a wrong "ask" costs one hand merge, a wrong "pass" can cost data.
//   - CREATE TABLE / CREATE TYPE, and constraints, indexes and ENABLE ROW LEVEL SECURITY on a table created earlier
//     in the same file
//   - ADD COLUMN that is nullable or has a DEFAULT, without UNIQUE / REFERENCES / CHECK / …, and without a function
//     call in the default other than SAFE_DEFAULT_FN (PostgreSQL runs it during the ALTER)
//   - CREATE INDEX that is not UNIQUE
//
// Scope: migration files only. Data changed by application code or by scripts the deploy runs is not seen here.

const MIGRATION_RE = /^prisma\/migrations\/[^/]+\/migration\.sql$/;
export const REGULAR_FILE = "100644";
const MAX_WORD = 63;
const MAX_QUOTE = 120;
const UNREADABLE = "SQL 을 끝까지 읽지 못함";
// Column options that touch more than the new column itself, or that validate or rewrite existing rows.
const COLUMN_STOP = new Set(["UNIQUE", "PRIMARY", "REFERENCES", "CHECK", "GENERATED", "CONSTRAINT", "EXCLUDE"]);
const SAFE_DEFAULT_FN = new Set(["NOW", "GEN_RANDOM_UUID"]);

// Splits SQL into statements of tokens { t: "word" | "name" | "str" | "p", v, at, end }, or null when any part is not
// understood (unterminated quote or comment, dollar quoting, backslashes, E'' strings, stray characters).
function tokenize(sql) {
  const statements = [];
  let cur = [];
  let i = 0;
  const push = (t, v, end) => {
    cur.push({ t, v, at: i, end });
    i = end;
  };
  while (i < sql.length) {
    const rest = sql.slice(i, i + 2);
    const c = sql[i];
    if (/[ \t\r\n\f]/.test(c)) i++;
    else if (rest === "--") {
      while (i < sql.length && sql[i] !== "\n" && sql[i] !== "\r") i++;
    } else if (rest === "/*") {
      const end = blockCommentEnd(sql, i);
      if (end < 0) return null;
      i = end;
    } else if (c === "'" || c === '"') {
      const end = quoteEnd(sql, i, c);
      if (end < 0) return null;
      const inner = sql.slice(i + 1, end - 1);
      // With standard_conforming_strings off, a backslash would move the end of the literal.
      if (inner.includes("\\")) return null;
      // A letter right before a quote is a prefix (E'', U&'', B'') that changes how the literal is read.
      if (i > 0 && /[A-Za-z0-9_&]/.test(sql[i - 1])) return null;
      push(c === "'" ? "str" : "name", c === "'" ? "" : inner.replaceAll('""', '"'), end);
    } else if (c === ";") {
      if (cur.length) statements.push(cur);
      cur = [];
      i++;
    } else if (/[A-Za-z_]/.test(c)) {
      const word = /^\w+/.exec(sql.slice(i, i + MAX_WORD + 1))[0];
      if (word.length > MAX_WORD) return null; // PostgreSQL would cut the name short
      push("word", word.toUpperCase(), i + word.length);
    }
    else if (/[0-9]/.test(c)) push("p", "0", i + /^[0-9.]+/.exec(sql.slice(i, i + 200))[0].length);
    else if (/[(),.:[\]+\-*/<>=%|!]/.test(c)) push("p", c, i + 1);
    else return null;
  }
  if (cur.length) statements.push(cur);
  return statements;
}

function blockCommentEnd(sql, start) {
  let depth = 0;
  for (let i = start; i < sql.length - 1; i++) {
    const two = sql.slice(i, i + 2);
    if (two === "/*") { depth++; i++; }
    else if (two === "*/") { i++; if (--depth === 0) return i + 1; }
  }
  return -1;
}

function quoteEnd(sql, start, q) {
  for (let i = start + 1; i < sql.length; i++) {
    if (sql[i] !== q) continue;
    if (sql[i + 1] === q) i++;
    else return i + 1;
  }
  return -1;
}

const isWords = (toks, ...words) => words.every((w, k) => toks[k]?.t === "word" && toks[k].v === w);
const isP = (tok, v) => tok?.t === "p" && tok.v === v;

// Reads [schema.]name → { key, rest } or null. Unquoted names fold to lower case; no schema means public. An unquoted
// ONLY or a third name part is refused: reading either as the table would check the wrong one.
function readName(toks) {
  const ident = (tok) => (tok?.t === "name" ? tok.v : tok?.t === "word" ? tok.v.toLowerCase() : null);
  const a = ident(toks[0]);
  if (a === null || isWords(toks, "ONLY")) return null;
  if (!isP(toks[1], ".")) return { key: JSON.stringify(["public", a]), rest: toks.slice(1) };
  const b = ident(toks[2]);
  return b === null || isP(toks[3], ".") ? null : { key: JSON.stringify([a, b]), rest: toks.slice(3) };
}

// Index just past the parenthesis group opening at toks[0], or -1.
function groupEnd(toks) {
  if (!isP(toks[0], "(")) return -1;
  let depth = 0;
  for (let k = 0; k < toks.length; k++) {
    if (isP(toks[k], "(")) depth++;
    else if (isP(toks[k], ")") && --depth === 0) return k + 1;
  }
  return -1;
}

function splitTopLevel(toks) {
  const parts = [[]];
  let depth = 0;
  for (const tok of toks) {
    if (isP(tok, "(") || isP(tok, "[")) depth++;
    if (isP(tok, ")") || isP(tok, "]")) depth--;
    if (depth === 0 && isP(tok, ",")) parts.push([]);
    else parts.at(-1).push(tok);
  }
  return parts;
}

function createTableOk(toks, created) {
  const soft = isWords(toks, "IF", "NOT", "EXISTS"); // may be a no-op on an existing table: proves nothing is new
  const name = readName(soft ? toks.slice(3) : toks);
  if (!name || groupEnd(name.rest) !== name.rest.length) return false;
  if (!soft) created.add(name.key);
  return true;
}

function createIndexOk(toks, unique, created) {
  const on = toks.findIndex((tok) => tok.t === "word" && tok.v === "ON");
  if (on < 0) return false;
  const name = readName(toks.slice(on + 1));
  return !!name && (!unique || created.has(name.key));
}

// True when the tokens after DEFAULT call a function that is not known to be harmless. A name before "(" is a call
// unless it follows "::" (a type with a length, e.g. ::DECIMAL(10,2)).
function defaultCallsFunction(toks) {
  return toks.some((tok, k) => {
    if (!isP(toks[k + 1], "(") || (tok.t !== "word" && tok.t !== "name")) return false;
    if (isP(toks[k - 1], ":") && isP(toks[k - 2], ":")) return false;
    return tok.t === "name" || isP(toks[k - 1], ".") || !SAFE_DEFAULT_FN.has(tok.v);
  });
}

function addColumnOk(action) {
  const words = action.slice(2).filter((tok) => tok.t === "word").map((tok) => tok.v);
  if (words.some((w) => COLUMN_STOP.has(w))) return false;
  const notNull = words.some((w, k) => w === "NOT" && words[k + 1] === "NULL");
  const def = action.findIndex((tok, k) => k > 2 && tok.t === "word" && tok.v === "DEFAULT");
  if (def < 0) return !notNull;
  return !defaultCallsFunction(action.slice(def + 1));
}

function alterTableOk(toks, created) {
  const name = readName(toks);
  if (!name) return false;
  const isNew = created.has(name.key);
  return splitTopLevel(name.rest).every((action) => {
    if (isWords(action, "ADD", "COLUMN")) return addColumnOk(action);
    if (!isNew) return false;
    return isWords(action, "ADD", "CONSTRAINT") || (action.length === 4 && isWords(action, "ENABLE", "ROW", "LEVEL", "SECURITY"));
  });
}

function statementOk(toks, created) {
  if (isWords(toks, "CREATE", "TABLE")) return createTableOk(toks.slice(2), created);
  if (isWords(toks, "CREATE", "TYPE")) return true;
  if (isWords(toks, "CREATE", "INDEX")) return createIndexOk(toks.slice(2), false, created);
  if (isWords(toks, "CREATE", "UNIQUE", "INDEX")) return createIndexOk(toks.slice(3), true, created);
  if (isWords(toks, "ALTER", "TABLE")) return alterTableOk(toks.slice(2), created);
  return false;
}

function quote(sql, toks) {
  const s = sql.slice(toks[0].at, toks.at(-1).end).replace(/[^\x20-\x7e\uac00-\ud7a3]+/g, " ").replace(/ {2,}/g, " ").trim();
  return s.length > MAX_QUOTE ? `${s.slice(0, MAX_QUOTE)}…` : s;
}

// null = every statement is on the allow-list; otherwise what to show the owner (the first offending statement).
export function sqlNeedsOwner(sql) {
  const statements = tokenize(String(sql ?? ""));
  if (!statements) return UNREADABLE;
  if (!statements.length) return "SQL 문장이 없음";
  const created = new Set();
  const bad = statements.find((toks) => !statementOk(toks, created));
  return bad ? quote(sql, bad) : null;
}

// One changed file under prisma/migrations/: git status letter, path, new file mode, content at the new commit.
export function migrationNeedsOwner({ status, path, mode, sql }) {
  if (status === "D") return "이미 있는 DB 변경 파일 삭제";
  if (status !== "A") return "이미 있는 DB 변경 파일 수정";
  // A symlink or submodule entry: git shows the link itself, but prisma would run whatever it points to.
  if (mode !== REGULAR_FILE) return "일반 파일이 아닌 DB 변경 파일";
  if (!MIGRATION_RE.test(path)) return "prisma/migrations/ 의 예상 밖 파일";
  return sqlNeedsOwner(sql);
}
