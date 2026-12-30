// Bounded COMP20C COBOL storage/add/display slice -> Tessera modular u64.
export class Refusal extends Error {
  constructor(message, line = 1, column = 1) {
    super(message);
    this.name = "CobolRefusal";
    this.line = line;
    this.column = column;
  }
}
const MASK = (1n << 64n) - 1n;
const MAX_SOURCE_BYTES = 1 << 20;
const MAX_STORAGE = 120;
const MAX_ADDS = 8192;
const fail = (message, row) => { throw new Refusal(message, row?.line ?? 1, row?.column ?? 1); };

export function compileCobol(source) {
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) fail("source exceeds 1 MiB");
  if (/[^\x00-\x7f]/.test(source)) fail("this profile admits ASCII source only");
  const rows = source.split(/\r?\n/).map((text, index) => ({
    text: text.trim(), line: index + 1, column: text.search(/\S/) + 1,
  })).filter(row => row.text);
  let index = 0;
  const take = (pattern, label) => {
    const row = rows[index++];
    if (!row || !pattern.test(row.text)) fail(label + " is required", row || rows.at(-1));
    return row;
  };
  take(/^IDENTIFICATION DIVISION\.$/i, "IDENTIFICATION DIVISION");
  take(/^PROGRAM-ID\.\s+[A-Z][A-Z0-9-]*\.$/i, "PROGRAM-ID");
  take(/^DATA DIVISION\.$/i, "DATA DIVISION");
  take(/^WORKING-STORAGE SECTION\.$/i, "WORKING-STORAGE SECTION");
  const storage = new Map(), statements = [];
  const add = (code, row) => statements.push({code, row});
  while (index < rows.length && !/^PROCEDURE DIVISION\.$/i.test(rows[index].text)) {
    const row = rows[index++];
    const match = /^01\s+([A-Z][A-Z0-9-]*)\s+PIC\s+9\(([0-9]+)\)\s+VALUE\s+([0-9]+)\.$/i.exec(row.text);
    if (!match) fail("unsupported working-storage declaration", row);
    const name = match[1].toLowerCase();
    const width = Number(match[2]);
    if (!Number.isInteger(width) || width < 1 || width > 18) fail("PIC width is 1..18", row);
    if (match[3].length > 256) fail("literal exceeds 256 digits", row);
    if (storage.has(name) || storage.size >= MAX_STORAGE) fail("duplicate or excess storage", row);
    const slot = "v" + storage.size;
    storage.set(name, slot);
    add(`(assign ${slot} (u64 ${BigInt(match[3]) & MASK}))`, row);
  }
  if (!storage.size) fail("at least one storage item is required", rows[index]);
  take(/^PROCEDURE DIVISION\.$/i, "PROCEDURE DIVISION");
  let adds = 0;
  while (index < rows.length && /^ADD\b/i.test(rows[index].text)) {
    const row = rows[index++];
    const match = /^ADD\s+([A-Z][A-Z0-9-]*)\s+TO\s+([A-Z][A-Z0-9-]*)\.$/i.exec(row.text);
    if (!match) fail("unsupported ADD statement", row);
    if (++adds > MAX_ADDS) fail("more than 8192 ADD statements", row);
    const left = storage.get(match[1].toLowerCase()), target = storage.get(match[2].toLowerCase());
    if (!left || !target) fail("ADD refers to unknown storage", row);
    add(`(assign ${target} (add ${target} ${left}))`, row);
  }
  const display = take(/^DISPLAY\s+([A-Z][A-Z0-9-]*)\.$/i, "DISPLAY");
  const displayed = /^DISPLAY\s+([A-Z][A-Z0-9-]*)\.$/i.exec(display.text)[1].toLowerCase();
  const result = storage.get(displayed);
  if (!result) fail("DISPLAY refers to unknown storage", display);
  take(/^STOP RUN\.$/i, "STOP RUN");
  if (index !== rows.length) fail("trailing statements are refused", rows[index]);
  add(`(putword output byte (u64 0) ${result})`, display);
  const locals = [...storage.values()].map(slot => `(${slot} u64)`).join(" ");
  const lines = [
    "(module cobol_main (profile sh2) (entry main) (fuel 10000000) (effects bounded_stream) (input 1) (output 8)",
    ` (fn main (params) (locals ${locals}) (returns u64)`,
    "  (block",
    ...statements.map(({code}) => "   " + code),
    "   (return (u64 8)))))",
  ];
  const lineMap = statements.map(({row}, position) => ({generatedLine: position + 4,
    sourceLine: row.line, sourceColumn: row.column}));
  return {tessera: lines.join("\n") + "\n", lineMap};
}
