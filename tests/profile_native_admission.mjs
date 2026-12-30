// Canonical checked-integer profile admission through both Native frontend stages.
import assert from "node:assert/strict";
import {calimaStage} from "../tools/calima-native-web.mjs";
import P from "../polyglot/profiles/core.cjs";
import * as Calima from "../calima/calima.mjs";
import {prng, randomProgram, write} from "../calima/generate.mjs";
import {compileProfile} from "../polyglot/profiles/compile.mjs";

const calima = calimaStage("calima_pilot");
const generatedRng = prng(20270107);
const generated = Array.from({length: 500}, () =>
  P.parse(write(randomProgram(generatedRng, {r001: true}), generatedRng), "Calima"));
const alphabet = " abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789(){}!<>=+-_/,;:\n";
let seed = 20261231;
const random = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
let checks = 0;
function lower(language, projection) {
  const checked = language === "C" ? projection : Buffer.concat([Buffer.from([8]), projection]);
  return calima.run(checked);
}
const stages = new Map();
for (const [language, name] of [["C", "c"], ["Rust", "rust"], ["Go", "go"]]) {
  const front = calimaStage(language === "Go" ? "go_expr_frontend" : `${name}_profile_frontend`);
  stages.set(language, front);
  const bases = P.SAMPLES.map(sample => {
    const profile = P.parse(sample.src, "Calima");
    return {source: P.project(profile, language), calima: P.project(profile, "Calima")};
  });
  for (const base of bases) {
    const result = front.run(Buffer.from(base.source));
    assert.equal(result.halt, 0, `${language} canonical source refused`);
    assert.equal(Buffer.from(result.output).toString(), base.calima);
    checks++;
  }
  for (const depth of [13, 14, 48, 49]) {
    const expression = "mosaic_neg(".repeat(depth) + "x" + ")".repeat(depth);
    const source = bases[4].source.replace("mosaic_mul(x, 2)", expression);
    const result = front.run(Buffer.from(source));
    assert.equal(result.halt, depth === 49 ? 13 : 0, `${language} first-stage depth ${depth}`);
    if (depth < 49) {
      assert.equal(lower(language, result.output).halt, 0, `${language} composed depth ${depth}`);
      const parsed = P.parse(source, language);
      assert.equal(Buffer.from(result.output).toString(), P.project(parsed, "Calima"));
    } else {
      assert.throws(() => P.parse(source, language), P.Refusal);
      assert.equal(result.output.length, 0);
      // Keep the independent downstream check even when the source stage refuses.
      const calima = bases[4].calima.replace("(x * 2)", "(-".repeat(depth) + "x" + ")".repeat(depth));
      assert.equal(lower(language, Buffer.from(calima)).halt, 13);
      checks++;
    }
    checks += 3;
  }
  for (let index = 0; index < 3600; index++) {
    const base = bases[random() % bases.length].source;
    const at = random() % base.length;
    const character = alphabet[random() % alphabet.length];
    const source = index % 3 === 0 ?
      base.slice(0, at) + character + base.slice(at + 1) : index % 3 === 1 ?
      base.slice(0, at) + character + base.slice(at) :
      base.slice(0, at) + base.slice(at + 1);
    let canonical = false;
    let expected = "";
    try {
      const parsed = P.parse(source, language);
      canonical = P.project(parsed, language) === source;
      expected = P.project(parsed, "Calima");
    } catch {}
    const result = front.run(Buffer.from(source));
    assert.ok(result.halt === 0 || result.halt === 13,
      `${language} unexpected stage halt ${result.halt} at case ${index}`);
    const actual = result.halt === 0 &&
      lower(language, result.output).halt === 0;
    assert.equal(actual, canonical,
      `${language} full admission mismatch at case ${index}: ${JSON.stringify(source)}`);
    if (canonical) assert.equal(Buffer.from(result.output).toString(), expected);
    checks++;
  }
}
stages.set("Python", calimaStage("python_profile_frontend"));
stages.set("Haskell", calimaStage("haskell_profile_frontend"));

// Polyglot can represent bindings reserved by Calima. Verify each projection
// and original position, sharing the Calima comparison across the five views.
const locator = calimaStage("calima_diagnostic"), mapper = calimaStage("profile_origin");
const bindings = "function demo(value: i32) -> i32:\n    effects none\n" +
  "    var slot: i32 = value\n    return slot";
for (const word of ["i64","u8","u32","f64","length","fsqrt","ffloor","fceil",
  "ftrunc","fround","fabs","fsin","fcos","ffma"]) {
  for (const role of ["demo","value","slot"]) {
    for (const name of [word, word + "_x"]) {
      const text = bindings.replaceAll(role, name);
      const model = P.parse(text, "Calima");
      const bytes = Buffer.from(P.project(model, "Calima"));
      let record;
      if (name === word) {
        let error;
        try { Calima.check(Calima.parse(bytes.toString())); } catch (e) { error = e; }
        assert.equal(error?.name, "CalimaError", text);
        assert.match(error.message, /Reserved word/);
        const located = locator.run(bytes);
        assert.equal(located.halt, 0, text);
        record = Buffer.from(located.output).toString();
        const {line, column} = JSON.parse(record);
        assert.deepEqual([line, column], [error.line, error.column], text);
        for (const mode of ["C", "Go"]) assert.equal(lower(mode, bytes).halt, 13, text);
      } else {
        const expected = Calima.toTessera(Calima.parse(bytes.toString()));
        for (const mode of ["C", "Go"]) {
          const result = lower(mode, bytes);
          assert.equal(result.halt, 0, text);
          assert.equal(Buffer.from(result.output).toString(), expected, text);
        }
      }
      for (const [language, front] of stages) {
        const original = P.project(model, language);
        assert.equal(P.project(P.parse(original, language), "Calima"), bytes.toString(), original);
        const result = front.run(Buffer.from(original));
        assert.equal(result.halt, 0, original);
        assert.deepEqual(Buffer.from(result.output), bytes, original);
        if (record) {
          const input = Buffer.from(language + "\n" + original + "\0" + bytes + "\0" + record);
          const mapped = mapper.run(input);
          assert.equal(mapped.halt, 0, original);
          const at = original.indexOf(name);
          assert.ok(at >= 0);
          const {line, column, code} = JSON.parse(Buffer.from(mapped.output));
          assert.deepEqual([line, column, code], [original.slice(0, at).split("\n").length,
            at - original.lastIndexOf("\n", at), role === "slot" ? 6 : 4], original);
        }
        checks++;
      }
    }
  }
}

// Every view shares the 48-level expression budget. Check both directions
// of descent and a wide tree whose depth is much smaller than its size.
const term = "(x > 0)";
const chain = n => Array(n).fill(term).join(" and ");
let balanced = term;
for (let i = 0; i < 8; i++) balanced = "(" + balanced + " and " + balanced + ")";
for (const [label, condition] of [
  ["chain16", chain(16)], ["chain17", chain(17)], ["balanced256", balanced],
  ["chain48", Array(48).fill("(x >= x)").join(" and ")],
  ["right48", "((x < x) or ".repeat(47) + "(x == x)" + ")".repeat(47)],
  ["not48", "not (".repeat(48) + "true" + ")".repeat(48)],
  ["equal48", "(".repeat(48) + "true" + " == true)".repeat(48)],
]) {
  const profile = P.parse("function terms(x: i32) -> i32:\n    require " + condition +
    "\n    effects none\n    return x", "Calima");
  const canonical = P.project(profile, "Calima");
  const tessera = Calima.toTessera(Calima.check(Calima.parse(canonical)));
  for (const [language, front] of stages) {
    const source = P.project(profile, language);
    const name = language + " " + label;
    assert.ok(source.length <= 4096, name);
    assert.equal(P.canonical(P.parse(source, language)), P.canonical(profile), name);
    const result = front.run(Buffer.from(source));
    assert.equal(result.halt, 0, name);
    assert.equal(Buffer.from(result.output).toString(), canonical, name);
    const lowered = lower(language, result.output);
    assert.equal(lowered.halt, 0, name);
    assert.equal(Buffer.from(lowered.output).toString(), tessera, name);
    checks++;
  }
}

// Keep each parser, admission decision and projection independent. Only share
// the second stage for byte-identical Calima with the same step-check mode.
let haskellRestricted = 0, views = 0, lowerings = 0;
for (const [index, profile] of generated.entries()) {
  const canonical = P.canonical(profile);
  const hlir = P.project(profile, "HLIR");
  const recovered = P.parse(hlir, "HLIR");
  assert.equal(P.canonical(recovered), canonical, "HLIR round trip " + index);
  const expected = P.project(recovered, "Calima");
  const bytes = Buffer.from(expected);
  const tessera = Calima.toTessera(Calima.check(Calima.parse(expected)));
  const byMode = new Map();
  for (const [language, front] of stages) {
    const source = P.project(profile, language);
    if (language === "Haskell" && source.startsWith("-- Restricted:")) {
      haskellRestricted++;
      continue;
    }
    const label = language + " generated " + index;
    assert.ok(Buffer.byteLength(source) <= 4096, label);
    assert.equal(P.canonical(P.parse(source, language)), canonical, label);
    const result = front.run(Buffer.from(source));
    assert.equal(result.halt, 0, label);
    assert.deepEqual(Buffer.from(result.output), bytes, label);
    const checked = language !== "C";
    if (!byMode.has(checked)) {
      const lowered = lower(language, bytes);
      byMode.set(checked, {halt: lowered.halt, text: Buffer.from(lowered.output).toString()});
      lowerings++;
    }
    const actual = byMode.get(checked);
    let refused = false;
    if (checked) {
      try { assert.equal(compileProfile(source, language).tessera, tessera, label); }
      catch (error) {
        assert.ok(error instanceof P.Refusal);
        assert.match(error.message, /100,000-step profile budget/);
        refused = true;
      }
    }
    assert.equal(actual.halt, refused ? 14 : 0, label);
    assert.equal(actual.text, refused ? "" : tessera, label);
    checks += 6;
    views++;
  }
}
assert.equal(haskellRestricted, 311);
assert.equal(views, 2189);
assert.equal(lowerings, 1000);
checks += generated.length + 3;
console.log(`RESULT PASS ${checks} five-profile Native admission checks on ${process.platform},`,
  `${views} generated views, ${lowerings} distinct second-stage requests by program and mode`);
