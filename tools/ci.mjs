// ci: the steps of .github/workflows/ci.yml that are more than one command.
//
//   node tools/ci.mjs suites <list>       run a named list of suites, print a summary
//   node tools/ci.mjs qualify-summary     summarize qualification/results-qualify.json and the sha256
//                                         of build/mosaic-compiler.exe (writes qualification/compiler.sha256)
//   node tools/ci.mjs line-ends           every tracked file is in the working tree as committed
//
// Lists: "linux" (the suites that need Node alone, run where no Windows compiler can run) and
// "windows" (the suites qualify.py does not run). A suite passes when it exits 0 and, if it is a
// test, its last line starts with "RESULT PASS". Every suite of a list is run, even after a failure.
// When GITHUB_STEP_SUMMARY names a file, the summary is appended to it as Markdown.
// Reads only this repository; writes only qualification/ and the summary file. Exit status 0 when
// everything passes, 1 otherwise, 2 for a usage error.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// [script and arguments, what decides: "result" (exit 0 and a RESULT PASS last line) or "exit" (exit 0)]
const LISTS = {
  linux: [
    [["tests/profile.mjs"], "result"],
    [["tests/cli.mjs"], "result"],
    [["tests/engine_modes.mjs"], "result"],
    [["tests/pe_stack.mjs"], "result"],
    [["tests/esp32/mxw2.mjs"], "result"],
    [["tests/upgrade_check.mjs"], "result"],
    [["tests/pi_streams.mjs"], "result"],
    [["tests/r008_kit.mjs", "build/mosaic-compiler-linux"], "result"],
    [["tests/calima_native_pilot.mjs"], "result"],
    [["tests/calima_type_locations.mjs"], "result"],
    [["tests/calima_file_cells.mjs"], "result"],
    [["tests/calima_native_long_float.mjs"], "result"],
    [["tests/go_native_expr_pilot.mjs"], "result"],
    [["tests/go_native_diagnostic.mjs"], "result"],
    [["tests/native_go_pipeline.mjs"], "result"],
    [["tests/python_native_frontend.mjs"], "result"],
    [["tests/python_native_admission.mjs"], "result"],
    [["tests/python_native_diagnostic.mjs"], "result"],
    [["tests/native_python_pipeline.mjs"], "result"],
    [["tests/rust_native_frontend.mjs"], "result"],
    [["tests/profile_native_admission.mjs"], "result"],
    [["tests/polyglot_semantic_bridge.mjs"], "result"],
    [["tests/profile_native_limits.mjs"], "result"],
    [["tests/c_rust_native_diagnostic.mjs"], "result"],
    [["tests/profile_origin_diagnostic.mjs"], "result"],
    [["tests/profile_origin_spans.mjs"], "result"],
    [["tests/native_profile_steps.mjs"], "result"],
    [["tests/native_profile_source_bound.mjs"], "result"],
    [["tests/native_rust_pipeline.mjs"], "result"],
    [["tests/c_native_frontend.mjs"], "result"],
    [["tests/native_c_pipeline.mjs"], "result"],
    [["tests/haskell_native_frontend.mjs"], "result"],
    [["tests/haskell_native_admission.mjs"], "result"],
    [["tests/haskell_native_diagnostic.mjs"], "result"],
    [["tests/native_haskell_pipeline.mjs"], "result"],
    [["tests/calima_native_diagnostic.mjs"], "result"],
    [["tools/calima-admission-differential.mjs"], "result"],
    [["tools/calima-diagnostic-differential.mjs"], "result"],
    [["tests/native_calima_pipeline.mjs"], "result"],
    [["tests/native_calima_multi.mjs"], "result"],
    [["tests/calima_file_index.mjs"], "result"],
    [["tests/calima_multi_capacity.mjs"], "result"],
    [["tests/calima_multi_capacity.mjs", "--ceiling"], "result"],
    [["tests/calima_multi_effect_diagnostic.mjs"], "result"],
    [["tests/calima_multi_call_type_diagnostic.mjs"], "result"],
    [["tests/native_cli.mjs"], "result"],
    [["tests/native_inspect_snapshot.mjs"], "result"],
    [["tests/native_trust_guard.mjs"], "result"],
    [["tests/native_runtime_contract.mjs"], "result"],
    [["tests/loader_header_bounds.mjs"], "result"],
    [["tests/native_wasm_map.mjs"], "result"],
    [["tests/native_fixedpoint_cli.mjs"], "result"],
    [["tests/calima_base64.mjs"], "result"],
    [["tests/window_failure_contract.mjs"], "result"],
    [["tests/hosted_headroom.mjs"], "result"],
    [["tests/run.mjs"], "result"],
    [["calima/test.mjs"], "result"],
    [["polyglot/test.mjs"], "result"],
    [["tests/forth_profile.mjs"], "result"],
    [["tests/forth_native_frontend.mjs"], "result"],
    [["tests/native_forth_pipeline.mjs"], "result"],
    [["tests/cobol_profile.mjs"], "result"],
    [["tests/cobol_native_frontend.mjs"], "result"],
    [["tests/native_cobol_pipeline.mjs"], "result"],
    [["tests/scheme_native_frontend.mjs"], "result"],
    [["tests/native_scheme_pipeline.mjs"], "result"],
    [["tests/basic_native_frontend.mjs"], "result"],
    [["tests/native_basic_pipeline.mjs"], "result"],
    [["tools/check_language_json.mjs"], "result"],
    [["tests/explain_test.mjs", "node"], "result"],
    [["examples/run.mjs"], "result"],
    [["tests/sourcemap_test.mjs"], "result"],
    [["tests/r009_finemap.mjs"], "result"],
    [["tests/playground_test.mjs", "--no-browser"], "result"],
    [["tools/make_playground.mjs", "--check"], "exit"],
    [["tools/make-armv7.mjs", "--check"], "exit"],
    [["tools/make-riscv32.mjs", "--check"], "exit"],
    [["tools/make-riscv64.mjs", "--check"], "exit"],
    [["tools/make-xtensa.mjs", "--check"], "exit"],
    [["tools/make-esp32.mjs", "--check"], "exit"],
    [["tools/make-pico2.mjs", "--check"], "exit"],
    [["tools/make-arm64.mjs", "--check"], "exit"],
  ],
  windows: [
    [["tests/profile.mjs"], "result"],
    [["tests/cli.mjs"], "result"],
    [["tests/engine_modes.mjs"], "result"],
    [["tests/pe_stack.mjs"], "result"],
    [["tests/esp32/mxw2.mjs"], "result"],
    [["tests/upgrade_check.mjs"], "result"],
    [["tests/pi_streams.mjs"], "result"],
    [["tests/win64_returns.mjs", "build/mosaic-compiler.exe"], "result"],
    [["tests/calima_native_pilot.mjs"], "result"],
    [["tests/calima_type_locations.mjs"], "result"],
    [["tests/calima_file_cells.mjs"], "result"],
    [["tests/calima_native_long_float.mjs"], "result"],
    [["tests/go_native_expr_pilot.mjs"], "result"],
    [["tests/go_native_diagnostic.mjs"], "result"],
    [["tests/native_go_pipeline.mjs"], "result"],
    [["tests/python_native_frontend.mjs"], "result"],
    [["tests/python_native_admission.mjs"], "result"],
    [["tests/python_native_diagnostic.mjs"], "result"],
    [["tests/native_python_pipeline.mjs"], "result"],
    [["tests/rust_native_frontend.mjs"], "result"],
    [["tests/profile_native_admission.mjs"], "result"],
    [["tests/polyglot_semantic_bridge.mjs"], "result"],
    [["tests/profile_native_limits.mjs"], "result"],
    [["tests/c_rust_native_diagnostic.mjs"], "result"],
    [["tests/profile_origin_diagnostic.mjs"], "result"],
    [["tests/profile_origin_spans.mjs"], "result"],
    [["tests/native_profile_steps.mjs"], "result"],
    [["tests/native_profile_source_bound.mjs"], "result"],
    [["tests/native_rust_pipeline.mjs"], "result"],
    [["tests/c_native_frontend.mjs"], "result"],
    [["tests/native_c_pipeline.mjs"], "result"],
    [["tests/haskell_native_frontend.mjs"], "result"],
    [["tests/haskell_native_admission.mjs"], "result"],
    [["tests/haskell_native_diagnostic.mjs"], "result"],
    [["tests/native_haskell_pipeline.mjs"], "result"],
    [["tests/calima_native_diagnostic.mjs"], "result"],
    [["tools/calima-admission-differential.mjs"], "result"],
    [["tools/calima-diagnostic-differential.mjs"], "result"],
    [["tests/native_calima_pipeline.mjs"], "result"],
    [["tests/native_calima_multi.mjs"], "result"],
    [["tests/calima_file_index.mjs"], "result"],
    [["tests/calima_multi_capacity.mjs"], "result"],
    [["tests/calima_multi_capacity.mjs", "--ceiling"], "result"],
    [["tests/calima_multi_effect_diagnostic.mjs"], "result"],
    [["tests/calima_multi_call_type_diagnostic.mjs"], "result"],
    [["tests/native_cli.mjs"], "result"],
    [["tests/native_trust_guard.mjs"], "result"],
    [["tests/native_runtime_contract.mjs"], "result"],
    [["tests/loader_header_bounds.mjs"], "result"],
    [["tests/native_wasm_map.mjs"], "result"],
    [["tests/native_fixedpoint_cli.mjs"], "result"],
    [["tests/calima_base64.mjs"], "result"],
    [["tests/window_failure_contract.mjs"], "result"],
    [["tests/hosted_headroom.mjs"], "result"],
    [["tests/forth_profile.mjs"], "result"],
    [["tests/forth_native_frontend.mjs"], "result"],
    [["tests/native_forth_pipeline.mjs"], "result"],
    [["tests/cobol_profile.mjs"], "result"],
    [["tests/cobol_native_frontend.mjs"], "result"],
    [["tests/native_cobol_pipeline.mjs"], "result"],
    [["tests/scheme_native_frontend.mjs"], "result"],
    [["tests/native_scheme_pipeline.mjs"], "result"],
    [["tests/basic_native_frontend.mjs"], "result"],
    [["tests/native_basic_pipeline.mjs"], "result"],
    [["tests/explain_test.mjs", "node"], "result"],
    [["tools/make_playground.mjs", "--check"], "exit"],
    [["tools/make-armv7.mjs", "--check"], "exit"],
    [["tools/make-riscv32.mjs", "--check"], "exit"],
    [["tools/make-riscv64.mjs", "--check"], "exit"],
    [["tools/make-xtensa.mjs", "--check"], "exit"],
    [["tools/make-esp32.mjs", "--check"], "exit"],
    [["tools/make-pico2.mjs", "--check"], "exit"],
    [["tools/make-arm64.mjs", "--check"], "exit"],
  ],
};

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function summary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + "\n");
}
const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/`/g, "'");

function suites(name) {
  const list = LISTS[name];
  if (!list) {
    console.error("unknown list " + name + "; lists: " + Object.keys(LISTS).join(", "));
    return 2;
  }
  const rows = [];
  for (const [command, mode] of list) {
    const label = "node " + command.join(" ");
    console.log("::group::" + label);
    const started = Date.now();
    const done = spawnSync(process.execPath, command, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const out = (done.stdout || "") + (done.stderr ? "\n" + done.stderr : "");
    process.stdout.write(out.endsWith("\n") ? out : out + "\n");
    console.log("::endgroup::");
    const last = ((done.stdout || "").trim().split(/\r?\n/).pop() || "").trim();
    const pass = done.status === 0 && (mode === "exit" || last.startsWith("RESULT PASS"));
    rows.push({ label, pass, seconds, status: done.status, last });
    console.log((pass ? "PASS " : "FAIL ") + label + " (exit " + done.status + ", " + seconds + " s): " + last);
  }
  const failed = rows.filter((r) => !r.pass).length;
  console.log("");
  for (const r of rows) console.log((r.pass ? "PASS  " : "FAIL  ") + r.label.padEnd(44) + String(r.seconds).padStart(7) + " s  " + r.last);
  console.log(failed ? `SUITES FAIL ${failed} of ${rows.length}` : `SUITES PASS ${rows.length} of ${rows.length}`);
  summary(`### Node suites (${name})\n\n| Suite | Result | Last line | Seconds |\n|---|---|---|---|\n` +
    rows.map((r) => `| \`${cell(r.label)}\` | ${r.pass ? "PASS" : "FAIL (exit " + r.status + ")"} | ${cell(r.last)} | ${r.seconds} |`).join("\n") + "\n");
  return failed ? 1 : 0;
}

function qualifySummary() {
  const exe = path.join(ROOT, "build", "mosaic-compiler.exe");
  const resultsFile = path.join(ROOT, "qualification", "results-qualify.json");
  fs.mkdirSync(path.join(ROOT, "qualification"), { recursive: true });
  const lines = ["### Qualification (Windows)", ""];
  let good = true;
  if (fs.existsSync(exe)) {
    const bytes = fs.readFileSync(exe);
    const hash = sha256(bytes);
    fs.writeFileSync(path.join(ROOT, "qualification", "compiler.sha256"), hash + "  build/mosaic-compiler.exe\n");
    lines.push(`build/mosaic-compiler.exe: ${bytes.length} bytes, sha256 \`${hash}\``, "");
    console.log("build/mosaic-compiler.exe: " + bytes.length + " bytes, sha256 " + hash);
  } else {
    lines.push("build/mosaic-compiler.exe: NOT BUILT", "");
    console.log("build/mosaic-compiler.exe: NOT BUILT");
    good = false;
  }
  if (fs.existsSync(resultsFile)) {
    const r = JSON.parse(fs.readFileSync(resultsFile, "utf8"));
    lines.push(`Status ${r.status}, ${r.seconds} s; Python ${r.tools.python}, Node ${r.tools.node}, ${cell(r.tools.gcc)}`, "");
    lines.push("| Check | Result |", "|---|---|");
    lines.push(`| bootstrap with no binary; rebuilds itself | ${r.bootstrap.rebuilds_itself ? "yes" : "NO"}, ${r.bootstrap.compiler_bytes} bytes |`);
    for (const [k, v] of Object.entries({ ...r.r006, ...r.surfaces })) lines.push(`| ${cell(k)} | ${cell(v)} |`);
    for (const [k, v] of Object.entries(r.against_js_target))
      lines.push(`| against the JS target: ${cell(k)} | ${v.programs} sources: ${v.byte_identical} the same bytes, ${v.both_refuse} refused by both, ${v.js_only.length} JS only |`);
    const t = r.native_totals;
    lines.push(`| native runs against wasm runs | ${t.programs} programs, ${t.runs} runs, ${t.host_calls_logged} host calls |`);
    lines.push(`| run.mjs | ${cell(r.run_mjs.summary[r.run_mjs.summary.length - 1])} |`);
    lines.push(`| end to end | ${cell(r.end_to_end.status)}, ${r.end_to_end.checks.length} checks |`);
    lines.push("");
    console.log("qualification/results-qualify.json: status " + r.status + ", " + r.seconds + " s");
    good = good && r.status === "PASS";
  } else {
    lines.push("qualification/results-qualify.json: NOT WRITTEN (the full qualification did not finish)", "");
    console.log("qualification/results-qualify.json: NOT WRITTEN");
    good = false;
  }
  summary(lines.join("\n"));
  return good ? 0 : 1;
}

function lineEnds() {
  // git ls-files --eol: "i/<index> w/<worktree> attr/<attributes> <TAB>path"
  const done = spawnSync("git", ["ls-files", "--eol"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 });
  if (done.status !== 0) {
    console.error("git ls-files failed: " + done.stderr);
    return 1;
  }
  const rows = done.stdout.split("\n").filter(Boolean);
  const changed = rows.filter((row) => {
    const [i, w] = row.split(/\s+/);
    return i.slice(2) !== w.slice(2);
  });
  for (const row of changed.slice(0, 20)) console.log("CHANGED " + row);
  console.log(changed.length ? `LINE ENDS FAIL: ${changed.length} of ${rows.length} files differ from the index`
    : `LINE ENDS PASS: ${rows.length} files as committed`);
  return changed.length ? 1 : 0;
}

const [command, ...rest] = process.argv.slice(2);
if (command === "suites" && rest.length === 1) process.exitCode = suites(rest[0]);
else if (command === "qualify-summary" && rest.length === 0) process.exitCode = qualifySummary();
else if (command === "line-ends" && rest.length === 0) process.exitCode = lineEnds();
else {
  console.error("usage: node tools/ci.mjs suites <" + Object.keys(LISTS).join("|") + "> | qualify-summary | line-ends");
  process.exitCode = 2;
}
