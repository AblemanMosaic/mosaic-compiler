import * as Calima from "../calima/calima.mjs";
import {prng, randomProgram9, write} from "../calima/generate.mjs";
import {calimaStage} from "./calima-native-web.mjs";

const frontend = calimaStage("calima_pilot");
const seed = Number(process.argv[2] ?? 20261231);
const rng = prng(seed);
const record = {seed, generated: 2400, bases: 0, baselineMissing: 0,
  baselineLowering: 0, mutated: 0, referenceAccepted: 0,
  nativeAccepted: 0, missing: 0, lowering: 0, refused: 0, extra: 0, first: []};
for (let index = 0; index < record.generated; index++) {
  const ast = randomProgram9(rng);
  if (ast.functions.length !== 1) continue;
  const base = write(ast, rng, "loose").replaceAll("\r\n", "\n");
  if (Buffer.byteLength(base) > 4096) continue;
  let expectedBase;
  try { expectedBase = Calima.toTessera(Calima.parse(base)); }
  catch { continue; }
  const baseline = frontend.run(Buffer.from(base));
  if (baseline.halt !== 0) {
    record.baselineMissing++;
    if (record.first.length < 5) record.first.push({index, kind: "baseline-missing",
      halt: baseline.halt, source: base});
    continue;
  }
  if (Buffer.from(baseline.output).toString() !== expectedBase) {
    record.baselineLowering++;
    if (record.first.length < 5) record.first.push({index, kind: "baseline-lowering",
      source: base});
    continue;
  }
  record.bases++;
  for (let mutation = 0; mutation < 8; mutation++) {
    const at = rng.below(base.length);
    let source;
    switch (mutation % 4) {
      case 0: source = base.slice(0, at) + " " + base.slice(at); break;
      case 1: source = base.slice(0, at) + "  " + base.slice(at); break;
      case 2: source = base[at] === " " ? base.slice(0, at) + base.slice(at + 1) : base; break;
      default: source = base.slice(0, at) + " # note" + base.slice(at); break;
    }
    if (source === base) continue;
    record.mutated++;
    let expected;
    const result = frontend.run(Buffer.from(source));
    try { expected = Calima.toTessera(Calima.parse(source)); }
    catch (error) {
      if (error.name !== "CalimaError") throw error;
      if (result.halt !== 13 || result.output.length) {
        record.extra++;
        if (record.first.length < 5) record.first.push({index, mutation, kind: "refusal",
          halt: result.halt, source, message: error.message});
      } else record.refused++;
      continue;
    }
    record.referenceAccepted++;
    if (result.halt !== 0) {
      record.missing++;
      if (record.first.length < 5) record.first.push({index, mutation, kind: "missing", halt: result.halt, source});
    } else {
      record.nativeAccepted++;
      if (Buffer.from(result.output).toString() !== expected) {
        record.lowering++;
        if (record.first.length < 5) record.first.push({index, mutation, kind: "lowering", source});
      }
    }
  }
}
console.log(JSON.stringify(record));
if (record.baselineMissing || record.baselineLowering || record.missing || record.lowering || record.extra)
  process.exitCode = 1;
else console.log(`RESULT PASS ${record.referenceAccepted} accepted and ${record.refused} refused Calima edits on ${process.platform}`);
