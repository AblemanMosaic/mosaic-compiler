// Verify a native compiler using only that executable and its Tessera source.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
export const sourceForHost = () => process.platform === "win32" ?
  "source/win64-growable-compiler-v1.hlir" : process.platform === "linux" ?
  "source/growable-compiler-v1.hlir" : null;
export const compilerForHost = () => path.join(root, "build", process.platform === "win32" ?
  "mosaic-compiler.exe" : "mosaic-compiler-linux");

export function verifyNativeFixedPoint(executable, sourcePath = sourceForHost()) {
  if (!sourcePath) throw new Error("native fixed point requires Windows or Linux");
  const source = fs.readFileSync(path.resolve(root, sourcePath));
  const binary = fs.readFileSync(executable);
  const done = spawnSync(executable, [], {input: source, maxBuffer: 1 << 28,
    timeout: 600000, windowsHide: true});
  if (done.error || done.status !== 0)
    throw new Error(`native compiler failed to rebuild itself: ${done.error?.message || done.status}`);
  if (!binary.equals(done.stdout)) throw new Error("native compiler's rebuilt bytes differ");
  return {schema: "mosaic.native-fixedpoint.v1", host: process.platform,
    source: sourcePath, sourceSha256: sha256(source), compilerSha256: sha256(binary),
    compilerBytes: binary.length, identical: true};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const executable = process.argv[2] ? path.resolve(process.argv[2]) : compilerForHost();
    console.log(JSON.stringify(verifyNativeFixedPoint(executable)));
  } catch (error) { console.error("native fixed point: " + error.message); process.exitCode = 1; }
}
