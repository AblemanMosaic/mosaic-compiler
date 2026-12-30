// Locate multi-function Calima preflight refusals at original source positions.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import * as Calima from "../calima/calima.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = path.join(root, "build/calima-multi-effect-diagnostic", process.platform);
fs.mkdirSync(work, {recursive: true});
const invoke = (source, cli = false) => {
  const command = process.platform === "win32" ? "powershell.exe" : "bash";
  const script = path.join(root, process.platform === "win32" ?
    cli ? "native/mosaic.ps1" : "native/build-calima.ps1" :
    cli ? "native/mosaic.sh" : "native/build-calima.sh");
  const args = process.platform === "win32" ?
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
      ...(cli ? ["explain", source] :
        ["-Source", source, "-Output", path.join(work, "unused"), "-Mode", "explain"])] :
    [script, ...(cli ? ["explain", source] :
      [source, path.join(work, "unused"), "--explain"])];
  const result = spawnSync(command, args, {cwd: root, windowsHide: true, maxBuffer: 1 << 20});
  if (result.error) throw result.error;
  return result;
};
const input = "function helper() -> u64:\n    effects input 8\n" +
  "    return input[0]\n\nfunction main() -> u64:\n" +
  "    effects input 16\n    return helper()\n";
const output = "function helper() -> u64:\n    effects output 4\n" +
  "    return 0\n\nfunction main() -> u64:\n" +
  "    effects output 8\n    return helper()\n";
const caller = "function helper() -> u64:\n    effects input 8\n" +
  "    return input[0]\n\nfunction middle() -> u64:\n" +
  "    effects none\n    return helper()\n\nfunction main() -> u64:\n" +
  "    effects input 8\n    return middle()\n";
const entry = "function helper() -> u64:\n    effects input 8\n" +
  "    return input[0]\n\nfunction main() -> u64:\n" +
  "    effects none\n    return 1\n";
const forwardCall = "function main() -> u64:\n    effects none\n" +
  "    return later()\nfunction later() -> u64:\n" +
  "    effects none\n    return 1\n";
const named = "function helper() -> u64:\n    effects none\n    return 1\n" +
  "function main() -> u64:\n    effects none\n    return helper()\n";
const cases = [
  ["missing-effects", named.replace("    effects none\n", ""), 2, 5, 3],
  ["missing-effects-eof", named.slice(0, named.lastIndexOf("    effects")), 4, 1, 3],
  ["trailing-effect", named.replace("effects none", "effects none extra"), 2, 18, 3],
  ["missing-output-bound", input.replace("input 16", "input 8 output").replaceAll("\n", "\r\n"), 6, 27, 3],
  ["malformed-bound", input.replace("input 16", "input value"), 6, 19, 3],
  ["invalid-symbol", input.replace("input 16", "in%put 16"), 6, 15, 2],
  ["decimal-bound", output.replace("output 8", "output 1.5"), 6, 20, 3],
  ["exponent-bound", output.replace("output 8", "output 1e+5"), 6, 20, 3],
  ["parameter-collision", named.replace("main()", "main(helper: u64)"), 4, 15, 6],
  ["local-collision", named.replace("return helper()", "var helper: u64 = 1\n    return helper"), 6, 9, 6],
  ["recursion", named.replace("return 1", "return helper()"), 3, 12, 6],
  ["later-parameter", named.replace("helper()", "helper(main: u64)"), 1, 17, 6],
  ["preamble-forward", ("# lead\n\n" + forwardCall).replaceAll("\n", "\r\n"), 5, 12, 6],
  ["input", input, 6, 5, 7],
  ["output", output, 6, 5, 7],
  ["crlf-comment", ("# leading\n" + input).replaceAll("\n", "\r\n"), 7, 5, 7],
  ["caller", caller, 7, 12, 7],
  ["nested-caller", caller.replace("return helper()", "return 2 + (helper  ()) # helper()"), 7, 17, 7],
  ["zero-stream", input.replace("input 16", "input 0"), 6, 19, 7],
  ["zero-prefix", input.replace("input 16", "input 08"), 6, 19, 3],
  ["oversize-stream", input.replace("input 16", "input " + "9".repeat(120)), 6, 19, 7],
  ["output-after-input", output.replace("output 8", "input 8output 2097169"), 6, 27, 7],
  ["caller-require", caller.replace("function middle() -> u64:\n",
    "function middle() -> u64:\n    require helper() > 0\n"), 6, 13, 7],
  ["entry", entry, 2, 5, 7],
  ["forward-call", forwardCall, 3, 12, 6],
  ["forward-call-crlf", forwardCall.replaceAll("\n", "\r\n"), 3, 12, 6],
  ["single-indent", "# lead\nfunction main() -> u64:\nq    effects none\n    return 1\n", 2, 1, 3],
  ["single-lexical", "function main() -> u64:\n    effects in%put 8\n    return 1\n", 2, 15, 2],
  ["single-decimal", "function main() -> u64:\r\n    effects output 1.5\r\n    return 1\r\n", 2, 20, 3],
];
let checks = 0;
for (const [name, source, line, column, code] of cases) {
  assert.throws(() => Calima.toTessera(Calima.check(Calima.parse(source))),
    error => error.name === "CalimaError" && error.line === line && error.column === column,
    `${name} retained location`);
  checks++;
  const file = path.join(work, name + ".calima");
  fs.writeFileSync(file, source);
  const result = invoke(file);
  assert.equal(result.status, 1, `${name}: ${result.stderr}`);
  const records = result.stderr.toString().match(/\{"schema":"mosaic\.calima-native-diagnostic\.v1","code":\d+,"line":\d+,"column":\d+\}/g);
  assert.ok(records?.length, `${name}: ${result.stderr}`);
  assert.deepEqual(JSON.parse(records.at(-1)),
    {schema: "mosaic.calima-native-diagnostic.v1", code, line, column}, name);
  checks += 3;
  if (name === "input" || name === "forward-call" || name === "missing-output-bound" || name.startsWith("single-")) {
    const cli = invoke(file, true);
    assert.equal(cli.status, 1, cli.stderr.toString());
    assert.match(cli.stderr.toString(),
      new RegExp(`\\{"schema":"mosaic\\.calima-native-diagnostic\\.v1","code":${code},"line":${line},"column":${column}\\}`));
    checks += 2;
  }
}
console.log(`RESULT PASS ${checks} Calima declaration and file diagnostics on ${process.platform}`);
