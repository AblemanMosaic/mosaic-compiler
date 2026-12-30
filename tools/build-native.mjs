// Source-only bootstrap of the host's native compiler, followed by a native fixed point.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {wasmCompiler, compileWith, bootstrapHeader, JS_TARGET} from "./bootstrap.mjs";
import {sourceForHost, compilerForHost, verifyNativeFixedPoint} from "./native-fixedpoint.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

function main() {
  const sourcePath = sourceForHost();
  if (!sourcePath || process.arch !== "x64") throw new Error("bootstrap requires Windows or Linux x64");
  const output = process.argv[2] ? path.resolve(process.argv[2]) : compilerForHost();
  const source = fs.readFileSync(path.join(root, sourcePath));
  const hosted = wasmCompiler(root, sourcePath, bootstrapHeader);
  const result = compileWith(hosted, source);
  if (result.halt || !result.output.length)
    throw new Error(`hosted seed refused compiler source: category ${result.halt}, byte ${result.offset}`);
  fs.mkdirSync(path.dirname(output), {recursive: true});
  const scratch = fs.mkdtempSync(path.join(path.dirname(output), "native-bootstrap-"));
  try {
    const candidate = path.join(scratch, process.platform === "win32" ? "compiler.exe" : "compiler");
    fs.writeFileSync(candidate, result.output);
    if (process.platform !== "win32") fs.chmodSync(candidate, 0o700);
    const verified = verifyNativeFixedPoint(candidate, sourcePath);
    fs.copyFileSync(candidate, output);
    if (process.platform !== "win32") fs.chmodSync(output, 0o755);
    const record = {...verified, seed: JS_TARGET,
      seedSha256: sha256(fs.readFileSync(path.join(root, JS_TARGET))),
      output: path.relative(root, output).replaceAll("\\", "/")};
    const evidence = path.join(root, "build", `native-bootstrap-${process.platform}.json`);
    fs.writeFileSync(evidence, JSON.stringify(record, null, 2) + "\n");
    console.log(JSON.stringify(record));
  } finally { fs.rmSync(scratch, {recursive: true, force: true}); }
}

try { main(); }
catch (error) { console.error("native bootstrap: " + error.message); process.exitCode = 1; }
