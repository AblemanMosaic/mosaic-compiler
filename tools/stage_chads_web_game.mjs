// Build a disposable copy of the Chads browser game with this compiler's WebAssembly bytes.
// The original game workspace is read only. The staged copy must stay under this repo's build/.
// Usage: node tools/stage_chads_web_game.mjs WEB_GAME_ROOT build/OUTPUT [COMPILER]
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const game = process.argv[2] && path.resolve(process.argv[2]);
const out = process.argv[3] && path.resolve(process.argv[3]);
const compiler = path.resolve(process.argv[4] || path.join(root, "build/mosaic-compiler.exe"));
const build = path.join(root, "build");
if (!game || !out || !out.startsWith(build + path.sep) || fs.existsSync(out)) {
  console.error("usage: node tools/stage_chads_web_game.mjs WEB_GAME_ROOT build/NEW_OUTPUT [COMPILER]");
  process.exit(2);
}
const site = path.join(game, "site");
const sources = path.join(game, "build/modules");
if (!fs.existsSync(site) || !fs.existsSync(sources) || !fs.existsSync(compiler)) {
  console.error("missing game site, game module sources, or compiler");
  process.exit(2);
}
const verified = spawnSync(process.execPath,
  [path.join(root, "tools/check_chads_web_modules.mjs"), game, compiler],
  {encoding: "utf8", maxBuffer: 1 << 20, timeout: 120000});
if (verified.status !== 0) {
  console.error(verified.stdout || verified.stderr || "module check failed");
  process.exit(1);
}
const names = fs.readdirSync(sources).filter(n => n.endsWith(".hlir")).sort();
fs.mkdirSync(build, {recursive: true});
fs.cpSync(site, out, {recursive: true});
let bytes = 0;
for (const name of names) {
  const source = fs.readFileSync(path.join(sources, name));
  const made = spawnSync(compiler, [], {input: Buffer.concat([Buffer.from("(target wasm)\n"), source]),
                                        maxBuffer: 1 << 27, timeout: 60000});
  if (made.status !== 0) throw Error(`${name}: compiler refused after verification`);
  const target = path.join(out, "modules", name.slice(0, -5) + ".wasm");
  fs.writeFileSync(target, made.stdout);
  bytes += made.stdout.length;
}
console.log(`RESULT PASS staged ${names.length} compiler-built Chads web modules (${bytes} bytes) in ${out}; no GCC`);
