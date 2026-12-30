// Mosaic Polyglot C front end (r010): command line and module entry.
//
//   node polyglot/pgc.mjs mcir FILE.c                         MCIR (encoding v1) as JSON on stdout
//   node polyglot/pgc.mjs tessera FILE.c|FILE.mcir [options]  Tessera module on stdout
//   node polyglot/pgc.mjs run FILE.c|FILE.mcir [options]      compile with the JS target, run it on
//                                                             stdin; output on stdout, exit code =
//                                                             halt code (0 = completed)
// options: --fuel N --input N --output N --depth N --bound N --status exit|byte --name NAME
//          (they override the /* mosaic: ... */ annotation, or give what an MCIR file lacks)
//
// A refused source prints "refused: LINE:COLUMN: reason" on stderr and exits 1.

import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {readC, stringify, Refusal} from "./cread.mjs";
import {lower} from "./lower.mjs";

export {readC, lower, stringify, Refusal};

// C source text -> Tessera module text
export function compileC(text, options = {}) {
  return lower(readC(text), options);
}

// a file (.c or .mcir) -> {mcir, tessera}
export function compileFile(file, options = {}) {
  const text = fs.readFileSync(file, "latin1");
  const mcir = /\.mcir$/i.test(file) ? JSON.parse(text) : readC(text);
  const name = options.name || path.basename(file).replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/^[^a-z]+/, "") || "c_program";
  return {mcir, tessera: lower(mcir, {...options, name})};
}

function parseOptions(argv) {
  const options = {};
  for (let k = 0; k < argv.length; k++) {
    const m = /^--(fuel|input|output|depth|bound|status|name)$/.exec(argv[k]);
    if (!m || argv[k + 1] === undefined) throw new Error("unknown option " + argv[k]);
    const v = argv[++k];
    options[m[1]] = m[1] === "status" || m[1] === "name" ? v : Number(v);
  }
  return options;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [command, file, ...rest] = process.argv.slice(2);
  try {
    if (!["mcir", "tessera", "run"].includes(command) || !file) throw new Error("usage: node polyglot/pgc.mjs mcir|tessera|run FILE [options]");
    const options = parseOptions(rest);
    if (command === "mcir") {
      process.stdout.write(stringify(readC(fs.readFileSync(file, "latin1"))) + "\n");
    } else {
      const {tessera} = compileFile(file, options);
      if (command === "tessera") process.stdout.write(tessera);
      else {
        const W = createRequire(import.meta.url)(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "wasm", "sh2-wasm-f64-strict.js"));
        const input = fs.readFileSync(0);
        const r = W.instantiate(W.compile(tessera)).run(new Uint8Array(input));
        process.stdout.write(Buffer.from(r.output));
        process.exitCode = r.halt;
      }
    }
  } catch (e) {
    if (e instanceof Refusal) { process.stderr.write("refused: " + e.message + "\n"); process.exitCode = 1; }
    else { process.stderr.write(String(e.message || e) + "\n"); process.exitCode = 1; }
  }
}
