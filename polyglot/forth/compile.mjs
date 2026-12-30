// Bounded Forth data stack: decimal u64, DUP, SWAP, OVER, ROT, +, -, *.
// One final value is written as a little-endian u64 word.
export class Refusal extends Error {
  constructor(message, line = 1, column = 1) {
    super(message);
    this.name = "ForthRefusal";
    this.line = line;
    this.column = column;
  }
}
const MASK = (1n << 64n) - 1n;
const MAX_SOURCE_BYTES = 1 << 20;
const MAX_TOKENS = 8192;
const MAX_STACK = 120;

export function compileForth(source) {
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) throw new Refusal("source exceeds 1 MiB");
  if (/[^\x00-\x7f]/.test(source)) throw new Refusal("this profile admits ASCII source only");
  const tokens = [];
  let cursor = 0, line = 1, column = 1;
  for (const match of source.matchAll(/\S+/g)) {
    for (let i = cursor; i < match.index; i++) {
      if (source[i] === "\n") { line++; column = 1; }
      else column++;
    }
    tokens.push({word: match[0], line, column});
    if (tokens.length > MAX_TOKENS) throw new Refusal("source exceeds 8192 words", line, column);
    cursor = match.index + match[0].length;
    column += match[0].length;
  }
  const statements = [];
  const add = (code, token) => statements.push({code, token});
  let depth = 0, maxDepth = 0, usesSwap = false;
  const need = (count, token) => {
    if (depth < count) throw new Refusal(token.word + " needs " + count + " stack value(s)", token.line, token.column);
  };
  const push = token => {
    if (depth >= MAX_STACK) throw new Refusal("stack exceeds 120 values", token.line, token.column);
    depth++;
    maxDepth = Math.max(maxDepth, depth);
  };
  for (const token of tokens) {
    const word = token.word.toUpperCase();
    if (/^[0-9]+$/.test(word)) {
      if (word.length > 256) throw new Refusal("literal exceeds 256 digits", token.line, token.column);
      push(token);
      add(`(assign s${depth - 1} (u64 ${BigInt(word) & MASK}))`, token);
    } else if (word === "DUP") {
      need(1, token);
      push(token);
      add(`(assign s${depth - 1} s${depth - 2})`, token);
    } else if (word === "SWAP") {
      need(2, token);
      usesSwap = true;
      add(`(assign pg_swap s${depth - 2})`, token);
      add(`(assign s${depth - 2} s${depth - 1})`, token);
      add(`(assign s${depth - 1} pg_swap)`, token);
    } else if (word === "OVER") {
      need(2, token);
      push(token);
      add(`(assign s${depth - 1} s${depth - 3})`, token);
    } else if (word === "ROT") {
      need(3, token);
      usesSwap = true;
      add(`(assign pg_swap s${depth - 3})`, token);
      add(`(assign s${depth - 3} s${depth - 2})`, token);
      add(`(assign s${depth - 2} s${depth - 1})`, token);
      add(`(assign s${depth - 1} pg_swap)`, token);
    } else if (["+", "-", "*"].includes(word)) {
      need(2, token);
      const op = {"+": "add", "-": "sub", "*": "mul"}[word];
      add(`(assign s${depth - 2} (${op} s${depth - 2} s${depth - 1}))`, token);
      depth--;
    } else throw new Refusal("word outside the declared subset: " + token.word, token.line, token.column);
  }
  if (depth !== 1) {
    const at = tokens.at(-1) || {line: 1, column: 1};
    throw new Refusal("one final stack value is required", at.line, at.column);
  }
  const locals = [...Array(maxDepth).keys()].map(i => `(s${i} u64)`);
  if (usesSwap) locals.push("(pg_swap u64)");
  const lines = [
    "(module forth_main (profile sh2) (entry main) (fuel 10000000) (effects bounded_stream) (input 1) (output 8)",
    ` (fn main (params) (locals ${locals.join(" ")}) (returns u64)`,
    "  (block",
    ...statements.map(({code}) => "   " + code),
    "   (putword output byte (u64 0) s0)",
    "   (return (u64 8)))))",
  ];
  const lineMap = statements.map(({token}, index) => ({generatedLine: index + 4,
    sourceLine: token.line, sourceColumn: token.column}));
  return {tessera: lines.join("\n") + "\n", lineMap};
}
