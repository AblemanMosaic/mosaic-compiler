// Discover gaps in canonical restricted Haskell admission and lowering.
import {calimaStage} from "../tools/calima-native-web.mjs";
import P from "../polyglot/profiles/core.cjs";

const front = calimaStage("haskell_profile_frontend");
const calima = calimaStage("calima_pilot");
const bases = P.SAMPLES.flatMap(sample => {
  const source = P.project(P.parse(sample.src, "Calima"), "Haskell");
  try {
    const parsed = P.parse(source, "Haskell");
    return P.project(parsed, "Haskell") === source ? [source] : [];
  } catch { return []; }
});
const initialSeed = process.argv[2] === undefined ? 20261231 : Number(process.argv[2]);
if (!Number.isSafeInteger(initialSeed) || initialSeed < 0 || initialSeed > 0xffffffff)
  throw new Error("seed must be a 32-bit unsigned integer");
let seed = initialSeed;
const random = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const alphabet = " abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789(){}!<>=+-_/,;:\n";
const summary = {seed: initialSeed, bases: bases.length, cases: 3600, canonical: 0,
  nativeAccepted: 0, extraAdmission: 0, missingAdmission: 0, loweringMismatch: 0, first: []};
for (let index = 0; index < summary.cases; index++) {
  const base = bases[random() % bases.length];
  const at = random() % base.length;
  const character = alphabet[random() % alphabet.length];
  const source = index % 3 === 0 ?
    base.slice(0, at) + character + base.slice(at + 1) : index % 3 === 1 ?
      base.slice(0, at) + character + base.slice(at) :
      base.slice(0, at) + base.slice(at + 1);
  let canonical = false;
  let expected = "";
  try {
    const parsed = P.parse(source, "Haskell");
    canonical = P.project(parsed, "Haskell") === source;
    expected = P.project(parsed, "Calima");
  } catch {}
  const first = front.run(Buffer.from(source));
  const native = first.halt === 0 &&
    calima.run(Buffer.concat([Buffer.from([8]), first.output])).halt === 0;
  if (canonical) summary.canonical++;
  if (native) summary.nativeAccepted++;
  const loweringMismatch = canonical && native && Buffer.from(first.output).toString() !== expected;
  const kind = native && !canonical ? "extraAdmission" :
    canonical && !native ? "missingAdmission" : loweringMismatch ? "loweringMismatch" : null;
  if (kind) {
    summary[kind]++;
    if (summary.first.length < 5) summary.first.push({index, kind, source});
  }
}
console.log(JSON.stringify(summary));
if (summary.extraAdmission || summary.missingAdmission || summary.loweringMismatch)
  process.exitCode = 1;
