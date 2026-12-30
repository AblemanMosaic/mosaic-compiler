// Playground page: the DOM side. All compile, run and explain work is MosaicPlayground (logic.js).
(() => {
  "use strict";
  const P = window.MosaicPlayground;
  const $ = (id) => document.getElementById(id);
  const source = $("source"), gutterLines = $("gutter-lines"), mark = $("mark");
  const exampleSelect = $("example"), caseSelect = $("case");
  const statusLine = $("source-status"), problem = $("problem");
  const tesseraPanel = $("tessera-panel"), tesseraText = $("tessera"), tesseraNote = $("tessera-note");
  const inputHex = $("input-hex"), inputArgs = $("input-args"), inputFuel = $("input-fuel");
  const result = $("result"), targetsBody = $("targets-body");
  const downloadWasm = $("download-wasm"), downloadExe = $("download-exe"), downloadHlir = $("download-hlir");
  const OUTPUT_SHOWN = 2048;

  const state = { mode: "tessera", view: "run", target: "wasm", example: null, analysis: null, markLine: null, timer: 0, lineCount: 0 };

  // ---- small DOM helpers ------------------------------------------------------------------------
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) for (const key of Object.keys(attrs)) {
      if (key === "class") node.className = attrs[key];
      else if (key === "text") node.textContent = attrs[key];
      else node.setAttribute(key, attrs[key]);
    }
    for (const child of children) if (child !== null && child !== undefined) node.append(child);
    return node;
  }
  const clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); };
  const number = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const spaced = (hexText) => hexText.replace(/(..)(?=.)/g, "$1 ");
  const tessera = () => (state.analysis ? (state.mode === "calima" ? state.analysis.inner : state.analysis) : null);

  // ---- editor: line numbers, scroll, the marked line -------------------------------------------
  function updateGutter() {
    const count = source.value.split("\n").length;
    if (count !== state.lineCount) {
      state.lineCount = count;
      let text = "";
      for (let i = 1; i <= count; i++) text += (i > 1 ? "\n" : "") + i;
      gutterLines.textContent = text;
    }
    syncScroll();
  }
  function syncScroll() {
    gutterLines.style.transform = "translateY(" + -source.scrollTop + "px)";
    if (state.markLine === null) { mark.hidden = true; return; }
    const lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 20;
    mark.style.top = 8 + (state.markLine - 1) * lineHeight - source.scrollTop + "px";
    mark.style.height = lineHeight + "px";
    mark.hidden = false;
  }
  function setMark(line, reveal) {
    state.markLine = line;
    if (line !== null && reveal) {
      const lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 20;
      const top = (line - 1) * lineHeight;
      if (top < source.scrollTop || top > source.scrollTop + source.clientHeight - 2 * lineHeight) source.scrollTop = Math.max(0, top - source.clientHeight / 3);
    }
    syncScroll();
  }

  // ---- examples ---------------------------------------------------------------------------------
  function caseLabel(c) {
    if (state.mode === "calima") {
      return "(" + c.args.join(", ") + ")" + (c.fuel === undefined ? "" : " fuel " + c.fuel) + " -> " + P.calimaCaseText(c);
    }
    return c.what + (c.halt ? " (halt " + c.halt + ")" : "");
  }
  function fillExamples() {
    clear(exampleSelect);
    const list = P.examples[state.mode];
    const groups = [["Examples", list.filter((e) => !e.broken)], ["Refused on purpose", list.filter((e) => e.broken)]];
    for (const [label, items] of groups) {
      if (!items.length) continue;
      const group = el("optgroup", { label });
      for (const e of items) group.append(el("option", { value: e.name, text: e.title.length > 70 ? e.title.slice(0, 67) + "..." : e.title }));
      exampleSelect.append(group);
    }
  }
  function fillCases() {
    clear(caseSelect);
    const cases = state.example ? state.example.cases : [];
    cases.forEach((c, k) => caseSelect.append(el("option", { value: String(k), text: caseLabel(c) })));
    caseSelect.disabled = cases.length === 0;
    if (!cases.length) caseSelect.append(el("option", { value: "", text: state.example && state.example.broken ? "none: the source is refused" : "none" }));
  }
  function applyCase() {
    const c = state.example && state.example.cases[Number(caseSelect.value)];
    if (state.mode === "calima") {
      inputArgs.value = c ? c.args.join(" ") : "";
      inputFuel.value = c && c.fuel !== undefined ? String(c.fuel) : String(P.defaultFuel);
    } else inputHex.value = c ? spaced(c.input) : "";
  }
  function loadExample(name, run) {
    const list = P.examples[state.mode];
    state.example = list.find((e) => e.name === name) || list[0];
    exampleSelect.value = state.example.name;
    source.value = state.example.source;
    source.scrollTop = 0;
    source.scrollLeft = 0;
    fillCases();
    applyCase();
    updateGutter();
    writeHash();
    if (run) runNow(); else checkNow(true);
  }
  function setMode(mode, name) {
    state.mode = mode;
    $("mode-" + mode).checked = true;
    const calima = mode === "calima";
    tesseraPanel.hidden = !calima;
    $("field-hex").hidden = calima;
    $("field-args").hidden = !calima;
    $("field-fuel").hidden = !calima;
    downloadHlir.hidden = !calima;
    fillExamples();
    loadExample(name || (calima ? "gcd.calima" : "02_bytes.hlir"), true);
  }

  // ---- showing a problem (a Calima error or a refusal) -----------------------------------------
  function sourceWithCaret(line, column, text) {
    const label = line + ":" + column + " | ";
    let caret = column - 1;
    if (text.length > 160) {
      const from = Math.max(0, Math.min(caret - 60, text.length - 160));
      text = text.slice(from, from + 160);
      caret -= from;
    }
    return el("pre", { "aria-label": "The source line, with a caret under the place" }, label + text + "\n", el("span", { class: "caret", text: " ".repeat(label.length + Math.max(0, caret)) + "^" }));
  }
  function showProblem(parts) {
    clear(problem);
    if (!parts) { problem.hidden = true; return; }
    problem.hidden = false;
    problem.append(el("h3", { text: parts.title }));
    if (parts.line !== null && parts.sourceLine !== null) problem.append(sourceWithCaret(parts.line, parts.column, parts.sourceLine));
    if (parts.form) problem.append(el("p", null, el("span", { class: "quiet", text: "In the form " }), el("code", { text: parts.form })));
    if (parts.message) problem.append(el("p", { text: parts.message }));
    if (parts.hints && parts.hints.length) {
      problem.append(el("p", { class: "quiet", text: "Likely causes:" }));
      const list = el("ul");
      for (const hint of parts.hints) list.append(el("li", { text: hint }));
      problem.append(list);
    }
    if (parts.extra) problem.append(el("p", { class: "quiet", text: parts.extra }));
  }
  function refusalParts(r, js, ofGenerated) {
    const where = r.line !== null ? " at line " + r.line + ", column " + r.column : "";
    const what = ofGenerated ? "The generated Tessera is refused" : r.target === "wasm" ? "Refused for WebAssembly" : "Refused";
    const title = r.kind === "refusal" ? what + where + ": " + r.title : "The compiler in this page halted (code " + r.category + ")";
    let extra = js && !js.ok ? "The JS target says: " + js.message : null;
    if (r.target === "wasm") extra = "The compiler accepts this source as a Windows program and refuses it with (target wasm)." + (extra ? " " + extra : "");
    if (ofGenerated) extra = "Calima should never produce Tessera that is refused: this is a bug worth reporting." + (extra ? " " + extra : "");
    return { title, line: r.line, column: r.column, sourceLine: r.source_line, form: r.form, message: r.message, hints: r.hints, extra };
  }

  // ---- compile: status, problem, generated Tessera, targets, downloads -------------------------
  function fuelOption() {
    const text = inputFuel.value.trim();
    if (text === "") return {};
    if (!/^[0-9]+$/.test(text)) throw new Error("Module fuel must be a whole number.");
    return { fuel: Number(text) };
  }
  function analyzeNow() {
    let options = {};
    if (state.mode === "calima") { try { options = fuelOption(); } catch (error) { options = { fuel: NaN }; } }
    state.analysis = P.analyze(state.mode, source.value, options);
    return state.analysis;
  }
  function showCompile(reveal) {
    const a = state.analysis;
    const t = tessera();
    let line = null;
    statusLine.className = "status";
    if (state.mode === "calima") {
      if (a.error) {
        tesseraText.classList.add("stale");
        tesseraNote.textContent = tesseraText.value ? "from the last source that checked" : "";
        line = a.error.line;
        const text = line !== null ? (source.value.split("\n")[line - 1] || "") : null;
        statusLine.textContent = "Calima refuses this source" + (line !== null ? " at line " + line + ", column " + a.error.column + "." : ".");
        statusLine.classList.add("bad");
        showProblem({ title: "Calima: " + a.error.message, line, column: a.error.column, sourceLine: text, form: null, message: line !== null ? "" : "This is not about one place in the source.", hints: [] });
      } else {
        tesseraText.classList.remove("stale");
        tesseraText.value = a.tessera;
        tesseraNote.textContent = number(a.tessera.length) + " bytes, entry " + a.entry.name + "(" + a.entry.params.map((p) => p.type).join(", ") + ") -> " + a.entry.type;
      }
    }
    if (t) {
      if (t.refusal) {
        const generated = state.mode === "calima";
        if (!generated) line = t.refusal.line;
        statusLine.textContent = generated ? "Calima accepted the source, but the generated Tessera is refused." : "Refused" + (t.refusal.line !== null ? " at line " + t.refusal.line + ", column " + t.refusal.column + "." : ".");
        statusLine.classList.add("bad");
        showProblem(refusalParts(t.refusal, t.js, generated));
      } else if (!t.js.ok) {
        statusLine.textContent = "The JS target refuses this source.";
        statusLine.classList.add("bad");
        showProblem({ title: "Refused by the JS target", line: null, column: null, sourceLine: null, form: null, message: t.js.message, hints: [] });
      } else {
        const sizes = "wasm module " + number(t.js.compiled.bytes.length) + " bytes" + (t.native.ok ? ", Windows program " + number(t.native.bytes.length) + " bytes" : "");
        statusLine.textContent = "Compiles: " + sizes + (t.platform ? ". Uses declared host bindings." : ".");
        statusLine.classList.add("good");
        showProblem(null);
      }
    }
    setMark(line, reveal);
    showTargets(t);
    downloadWasm.disabled = !(t && (t.js.ok || t.wasm.ok));
    downloadExe.disabled = !(t && t.native.ok);
    downloadHlir.disabled = !(state.mode === "calima" && a.tessera);
    if (state.mode === "calima") {
      // the arguments field holds the input bytes for a program with effects input
      const reads = !!(a.entry && a.entry.effects && a.entry.effects.input !== undefined);
      const label = document.querySelector("label[for=input-args]");
      if (label) label.textContent = reads ? "Input bytes, as decimal numbers 0..255 (at most " + a.entry.effects.input + ")" : "Arguments, as decimal numbers";
      inputArgs.placeholder = reads ? "for example 5 3 9 1 3" : "for example 1071 462";
    }
    document.body.dataset.compile = t ? (t.js.ok ? "accepted" : "refused") : "calima-error";
    if (state.view === "inspect") showInspect();
  }
  function showTargets(t) {
    clear(targetsBody);
    const section = $("targets");
    if (!t) {
      targetsBody.append(el("p", { class: "quiet", text: "No Tessera to compile yet: Calima refused the source." }));
      section.dataset.agree = "none";
      return;
    }
    if (t.disagree) {
      targetsBody.append(el("div", { class: "box warn", role: "alert" }, el("strong", { text: "Targets disagree" }), t.disagree + " The two must agree on every source: this would be a bug worth reporting, with the source."));
    }
    const list = el("ul");
    list.append(el("li", { text: "JS target (wasm/sh2-wasm-f64-strict.js): " + (t.js.ok ? "accepts, wasm module of " + number(t.js.compiled.bytes.length) + " bytes." : "refuses. " + t.js.message) }));
    const real = (r, what) => r.ok ? what + " of " + number(r.bytes.length) + " bytes" : r.problem ? "could not be asked (" + r.problem + ")" : "refuses for " + what + " (category " + r.category + ")";
    list.append(el("li", { text: "The compiler, running in this page as WebAssembly: " + real(t.native, "Windows program") + "; " + real(t.wasm, "wasm module") + "." }));
    if (t.identical) list.append(el("li", { class: "ok-line", text: "The two wasm modules are equal, byte for byte." }));
    else if (!t.disagree && !t.js.ok && !t.wasm.ok && t.wasm.category !== undefined) list.append(el("li", { class: "ok-line", text: "Both refuse this source." }));
    for (const note of t.notes) list.append(el("li", { text: note }));
    targetsBody.append(list);
    section.dataset.agree = t.disagree ? "no" : t.identical ? "identical" : "same-verdict";
  }
  function checkNow(reveal) {
    analyzeNow();
    showCompile(Boolean(reveal));
  }

  // ---- run --------------------------------------------------------------------------------------
  function fact(list, name, value, mono) {
    list.append(el("dt", { text: name }), typeof value === "string" ? el("dd", mono ? { class: "mono", text: value } : { text: value }) : el("dd", mono ? { class: "mono" } : null, value));
  }
  function expectedNote(r) {
    const e = state.example;
    const c = e && e.cases[Number(caseSelect.value)];
    if (!c || source.value !== e.source) return null;
    if (state.mode === "calima") {
      if (inputArgs.value.trim().split(/[\s,]+/).filter(Boolean).join(" ") !== c.args.join(" ")) return null;
      if ((c.fuel === undefined ? P.defaultFuel : c.fuel) !== state.analysis.fuel) return null;
      const ok = P.calimaCaseMatches(c, r);
      return [ok, ok ? "As calima/examples/EXPECTED.json says." : "calima/examples/EXPECTED.json says " + P.calimaCaseText(c) + "."];
    }
    let input;
    try { input = P.hex(P.parseHex(inputHex.value)); } catch (error) { return null; }
    if (input !== c.input) return null;
    const ok = (c.halt ? r.halt === c.halt : r.halt === 0 && P.hex(r.output) === c.output) && r.used === c.fuel;
    return [ok, ok ? "As examples/EXPECTED.json says: same output, same halt, same fuel." : "examples/EXPECTED.json says " + (c.halt ? "halt " + c.halt : "output " + (c.output || "(none)")) + ", fuel " + c.fuel + "."];
  }
  function showRun(r) {
    clear(result);
    result.classList.remove("stale");
    delete result.dataset.halt;
    delete result.dataset.output;
    delete result.dataset.value;
    result.dataset.ran = r.ran ? "yes" : "no";
    if (!r.ran) {
      result.append(el("p", { class: r.reason === "platform" ? "box" : "box warn", text: r.message }));
      return;
    }
    const t = tessera();
    const outputHex = P.hex(r.output);
    result.dataset.halt = String(r.halt);
    result.dataset.output = outputHex;
    const calima = state.mode === "calima";
    if (r.halt) {
      result.append(el("p", { class: "headline bad", text: "Halted with code " + r.halt + ": " + r.meaning + "." }));
    } else if (calima) {
      result.dataset.value = r.value;
      const given = inputArgs.value.trim().split(/[\s,]+/).filter(Boolean);
      // a program that reads its input takes no arguments: what was typed is the input bytes
      const call = state.analysis.entry.name + "(" + (r.reads ? "" : given.join(", ")) + ")" + (r.reads ? " on " + number(given.length) + " input byte" + (given.length === 1 ? "" : "s") : "");
      if (r.bytes) {
        const shown = Array.from(r.output.subarray(0, OUTPUT_SHOWN)).join(" ") + (r.output.length > OUTPUT_SHOWN ? " ..." : "");
        result.append(el("p", { class: "headline good" }, call + " wrote " + number(r.output.length) + " byte" + (r.output.length === 1 ? "" : "s") + (r.output.length ? ": " : "."),
          el("span", { class: "value", text: shown })));
      } else {
        result.append(el("p", { class: "headline good" }, call + " = ", el("span", { class: "value", text: r.value }), el("span", { class: "quiet", text: "  (" + r.type + ")" })));
      }
    } else {
      result.append(el("p", { class: "headline good", text: "Ran to the end: " + number(r.output.length) + " output byte" + (r.output.length === 1 ? "" : "s") + "." }));
    }
    const facts = el("dl", { class: "facts" });
    if (!r.halt) {
      const shown = r.output.subarray(0, OUTPUT_SHOWN);
      const more = r.output.length > OUTPUT_SHOWN ? " ... (" + number(r.output.length - OUTPUT_SHOWN) + " more bytes; the download buttons give programs, not this output)" : "";
      fact(facts, "Output, hex", r.output.length ? spaced(P.hex(shown)) + more : "(no bytes)", true);
      if (r.output.length && (!calima || r.bytes)) fact(facts, "Output, as text", P.printable(shown), true);
      if (calima && !r.bytes && r.type === "f64") fact(facts, "Result", r.value + ": the output is the 64 bits of this f64, low byte first", false);
      if (calima && r.reads) fact(facts, "Input, hex", r.input.length ? spaced(P.hex(r.input)) : "(no bytes)", true);
      const words = P.words(shown);
      if (words && !calima) {
        const table = el("table", { class: "words" }, el("tr", null, el("th", { text: "word" }), el("th", { text: "u64" }), el("th", { text: "i64" })));
        words.forEach((w, k) => table.append(el("tr", null, el("td", { text: String(k) }), el("td", { text: w.u64 }), el("td", { text: w.i64 }))));
        fact(facts, "As 64-bit words", table, false);
      }
    } else if (calima && r.input) {
      fact(facts, "Input, hex", r.input.length ? spaced(P.hex(r.input)) : "(no bytes)", true);
    }
    fact(facts, "Halt code", r.halt + " (" + r.meaning + ")", false);
    fact(facts, "Fuel", number(r.used) + " used of " + number(r.fuel) + " declared", false);
    if (t && t.js.ok) fact(facts, "Module", "wasm " + number(t.js.compiled.bytes.length) + " bytes" + (t.native.ok ? ", Windows program " + number(t.native.bytes.length) + " bytes" : "") + "; input up to " + number(t.js.compiled.inputCap) + " bytes, output up to " + number(t.js.compiled.outputCap), false);
    if (calima && r.evaluator) {
      const e = r.evaluator;
      fact(facts, "Reference evaluator", e.error ? "failed: " + e.error : (e.halt ? "halt " + e.halt : r.bytes ? e.value + " output byte" + (e.value === "1" ? "" : "s") : e.value) + ", fuel " + number(e.fuel) + (e.agrees ? ": the same" : ": DIFFERENT from the compiled run, a bug worth reporting"), false);
    }
    const expected = expectedNote(r);
    if (expected) fact(facts, "Expected", expected[1], false);
    result.append(facts);
    if (expected) result.dataset.expected = expected[0] ? "match" : "differ"; else delete result.dataset.expected;
  }
  function runNow() {
    let r;
    try {
      if (state.mode === "calima") fuelOption();
      analyzeNow();
      showCompile(true);
      if (state.mode === "calima") r = P.runCalima(state.analysis, P.parseArguments(inputArgs.value));
      else r = P.run(state.analysis, P.parseHex(inputHex.value));
    } catch (error) {
      r = { ran: false, reason: "input", message: String(error.message) };
    }
    showRun(r);
  }

  // ---- inspect: the source's forms beside the output's bytes ------------------------------------
  // P.inspect gives the map; here it is drawn. The byte rows are windowed: only the rows in view
  // (and a few around them) exist, so a large output costs no more than a small one.
  const main = $("main"), inspectPanel = $("inspect"), inspectBody = $("inspect-body");
  const inspectSource = $("inspect-source"), hexPane = $("inspect-hex"), hexRows = $("hex-rows");
  const inspectSummary = $("inspect-summary"), inspectSelected = $("inspect-selected"), functionsBody = $("inspect-functions-body");
  const inspectExpression = $("inspect-expression"), treeBody = $("inspect-tree-body"), treeNote = $("tree-note");
  const HEX_ROW = 18;              // px: the height of a byte row, as style.css has it
  const HEX_CAP = 1 << 20;         // bytes drawn at most
  const FUNCTIONS_SHOWN = 200;
  const TREE_SHOWN = 400;          // rows of the expression tree drawn at most
  // selected, hover: an entry of the map (function or statement); xsel, xhover: an expression of
  // the finer map (ins.fine.expressions), drawn in the source as spans of class xf.
  const insp = { ins: null, selected: -1, hover: -1, picked: -1, forms: [], rows: [], xsel: -1, xhover: -1, xforms: [] };
  const hex4 = (n) => "0x" + n.toString(16).padStart(4, "0");
  const plural = (n, word) => number(n) + " " + word + (n === 1 ? "" : "s");

  function currentHash() {
    const name = state.example ? "/" + state.example.name.replace(/\.[a-z]+$/, "") : "";
    return "#" + state.mode + name + (state.view === "inspect" ? "/inspect" + (state.target === "win64" ? "/win64" : "") : "");
  }
  function writeHash() {
    try { history.replaceState(null, "", currentHash()); } catch (error) { /* file:// in some browsers */ }
  }
  function applyView() {
    const inspecting = state.view === "inspect";
    $("view-" + state.view).checked = true;
    $("inspect-" + state.target).checked = true;
    main.classList.toggle("inspecting", inspecting);
    inspectPanel.hidden = !inspecting;
    document.body.dataset.view = state.view;
  }
  function setView(view) {
    state.view = view;
    applyView();
    writeHash();
    if (view === "inspect") { clearTimeout(state.timer); checkNow(false); } else { updateGutter(); }
  }

  function firstLine(e, ins) {
    const line = ins.text.slice(e.source, e.source_end).split("\n")[0];
    return line.length > 64 ? line.slice(0, 61) + "..." : line;
  }
  function describeEntry(e, ins) {
    const what = e.kind === "fn" ? "Function" : "Statement";
    return [what + " ", el("code", { text: firstLine(e, ins) }), " at " + e.line + ":" + e.column + ", bytes ", el("span", { class: "mono", id: "inspect-range", text: hex4(e.from) + ".." + hex4(e.to) }),
      " (" + e.from + ".." + e.to + ", the end not included), length " + plural(e.to - e.from, "byte") + "."];
  }

  function showInspect() {
    const a = state.analysis;
    const t = tessera();
    const refusedBox = $("inspect-refused"), faultBox = $("inspect-faults");
    let ins;
    if (state.mode === "calima" && a && a.error) ins = { ok: false, reason: "refused", message: "Calima refuses the source, so no Tessera was generated and nothing was compiled." };
    else ins = P.inspect(t, state.target);
    insp.ins = ins.ok ? ins : null;
    insp.selected = -1; insp.hover = -1; insp.picked = -1; insp.forms = [];
    insp.xsel = -1; insp.xhover = -1; insp.xforms = [];
    inspectPanel.dataset.state = ins.ok ? (ins.faults.length || ins.fine.faults.length ? "faulty" : "ready") : ins.reason;
    inspectPanel.dataset.target = state.target;
    for (const key of ["functions", "statements", "output", "covered", "selected", "from", "to", "expressions", "expression", "xfrom", "xto", "tree"]) delete inspectPanel.dataset[key];
    clear(inspectExpression);
    inspectExpression.hidden = true;
    refusedBox.hidden = ins.ok;
    inspectBody.hidden = !ins.ok;
    faultBox.hidden = true;
    if (!ins.ok) {
      $("inspect-refused-text").textContent = ins.message + (ins.reason === "refused" ? " The explanation is above, where the refusal is shown with its line, column and likely causes. Go to the Run view to edit the source." : "");
      clear(inspectSource); clear(hexRows); clear(functionsBody); clear(treeBody);
      return;
    }
    const allFaults = ins.faults.concat(ins.fine.faults);
    if (allFaults.length) {
      clear(faultBox);
      faultBox.hidden = false;
      faultBox.append(el("strong", { text: "The map is not sound" }), "The compiler's map of this output breaks a rule every map must keep. This is a bug in the compiler worth reporting, with the source.");
      const list = el("ul");
      for (const fault of allFaults.slice(0, 20)) list.append(el("li", { text: fault }));
      if (allFaults.length > 20) list.append(el("li", { text: "... and " + (allFaults.length - 20) + " more." }));
      faultBox.append(list);
    }
    const s = ins.summary;
    inspectPanel.dataset.functions = String(s.functions);
    inspectPanel.dataset.statements = String(s.statements);
    inspectPanel.dataset.output = String(ins.output.length);
    inspectPanel.dataset.covered = String(s.covered);
    const expressions = ins.fine.expressions;
    inspectPanel.dataset.expressions = String(expressions.length);
    const share = ins.output.length ? " (" + (100 * s.covered / ins.output.length).toFixed(1) + "%)" : "";
    inspectSummary.textContent = ins.what + ": " + plural(ins.output.length, "byte") + ". " + plural(s.functions, "function") + ", " + plural(s.statements, "statement") +
      (ins.fine.problem ? "" : ", " + plural(expressions.length, "expression")) + ". Functions cover " +
      plural(s.covered, "byte") + share + "; the other " + number(ins.output.length - s.covered) + " are headers, the runtime and data.";
    $("forms-note").textContent = state.mode === "calima" ? "the generated Tessera: the map is of this text" : "";
    $("hex-note").textContent = ins.output.length > HEX_CAP ? "the first " + number(HEX_CAP) + " of " + number(ins.output.length) + " bytes are shown" : "offset, 16 bytes a row, the bytes as text";

    // The source, cut at the forms of the map: functions and statements (class form), and the
    // expressions inside them (class xf).
    clear(inspectSource);
    const open = [inspectSource];
    const cuts = ins.entries.map((e, k) => ({ e, k })).concat(expressions.map((e, x) => ({ e, x }))).sort((p, q) => p.e.source - q.e.source);
    for (const piece of P.markup(ins.text, cuts.map((c) => c.e))) {
      if (typeof piece === "string") open[open.length - 1].append(piece);
      else if (piece.open !== undefined) {
        const cut = cuts[piece.open];
        let form;
        if (cut.x !== undefined) {
          form = el("span", { class: "xf", "data-x": String(cut.x) });
          insp.xforms[cut.x] = form;
        } else {
          const e = cut.e;
          form = el("span", { class: "form " + (e.kind === "fn" ? "fn" : "st"), "data-k": String(cut.k), tabindex: "-1", role: "button",
            "aria-label": (e.kind === "fn" ? "function" : "statement") + " at line " + e.line + ", " + (e.to - e.from) + " bytes: " + firstLine(e, ins) });
          insp.forms[cut.k] = form;
        }
        open[open.length - 1].append(form);
        open.push(form);
      } else open.pop();
    }
    inspectSource.scrollTop = 0;
    inspectSource.scrollLeft = 0;

    // Bytes per function.
    clear(functionsBody);
    for (const row of s.table.slice(0, FUNCTIONS_SHOWN)) {
      const own = row.size - row.inStatements;
      functionsBody.append(el("tr", { "data-k": String(row.entry) },
        el("td", { class: "left" }, el("button", { type: "button", class: "link", "data-k": String(row.entry), text: row.name })),
        el("td", { text: String(row.line) }), el("td", { text: number(row.size) }),
        el("td", null, el("span", { class: "bar", style: "width:" + (s.covered ? Math.max(1, Math.round(60 * row.size / s.covered)) : 0) + "px" }), " " + (s.covered ? (100 * row.size / s.covered).toFixed(1) : "0.0") + "%"),
        el("td", { class: "mono", text: hex4(row.from) }), el("td", { class: "mono", text: hex4(row.to) }),
        el("td", { text: number(row.statements) }), el("td", { text: number(own) })));
    }
    $("functions-note").textContent = "largest first; pick one to see its bytes" + (s.table.length > FUNCTIONS_SHOWN ? "; the largest " + FUNCTIONS_SHOWN + " of " + number(s.table.length) + " are listed" : "");

    // The dump gets its full height before anything scrolls it.
    hexRows.style.paddingTop = "0px";
    hexRows.style.height = Math.max(1, Math.ceil(Math.min(ins.output.length, HEX_CAP) / 16)) * HEX_ROW + "px";
    hexPane.scrollTop = 0;
    const first = ins.entries.findIndex((e) => e.kind !== "fn");
    if (first >= 0 || ins.entries.length) selectEntry(first >= 0 ? first : 0, { hex: true, source: true });
    else { inspectSelected.textContent = "The map has no entries: the module has no function."; drawHex(); }
  }

  // The rows of the dump that are in view.
  function drawHex() {
    const ins = insp.ins;
    if (!ins) return;
    const shown = Math.min(ins.output.length, HEX_CAP);
    const rows = Math.ceil(shown / 16);
    const height = hexPane.clientHeight || 30 * HEX_ROW;
    const first = Math.max(0, Math.min(rows, Math.floor(hexPane.scrollTop / HEX_ROW) - 6));
    const last = Math.min(rows, Math.ceil((hexPane.scrollTop + height) / HEX_ROW) + 6);
    hexRows.style.height = Math.max(1, rows) * HEX_ROW + "px";
    hexRows.style.paddingTop = first * HEX_ROW + "px";
    const index = ins.index, entries = ins.entries;
    const sel = insp.selected >= 0 ? entries[insp.selected] : null;
    const hov = insp.hover >= 0 && insp.hover !== insp.selected ? entries[insp.hover] : null;
    const xs = insp.xsel >= 0 ? ins.fine.expressions[insp.xsel] : null;
    const xh = insp.xhover >= 0 && insp.xhover !== insp.xsel ? ins.fine.expressions[insp.xhover] : null;
    const fragment = document.createDocumentFragment();
    let stretch = -1;
    for (let r = first; r < last; r++) {
      const bytes = el("span", { class: "bytes" }), text = el("span", { class: "text" });
      for (let n = 16 * r; n < Math.min(shown, 16 * r + 16); n++) {
        if (stretch < 0 || !(index.starts[stretch] <= n && n < index.starts[stretch + 1])) stretch = P.stretchAt(index, n);
        let cls = index.fn[stretch] >= 0 ? " in-fn" : "";
        if (sel && n >= sel.from && n < sel.to) cls += " s" + Math.max(0, Math.min(3, index.depth[stretch] - index.nesting[insp.selected]));
        if (hov && n >= hov.from && n < hov.to) cls += " hov";
        if (xs && n >= xs.from && n < xs.to) cls += " xs";
        if (xh && n >= xh.from && n < xh.to) cls += " xh";
        if (n === insp.picked) cls += " picked";
        const v = ins.output[n];
        bytes.append(el("span", { class: "b" + cls + (n % 16 === 8 ? " mid" : ""), "data-at": String(n), text: v.toString(16).padStart(2, "0") }));
        text.append(el("span", { class: "c" + cls, "data-at": String(n), text: v >= 32 && v < 127 ? String.fromCharCode(v) : "." }));
      }
      fragment.append(el("div", { class: "row" }, el("span", { class: "off", text: (16 * r).toString(16).padStart(8, "0") }), bytes, text));
    }
    clear(hexRows);
    hexRows.append(fragment);
    hexPane.dataset.first = String(16 * first);
    hexPane.dataset.last = String(Math.min(shown, 16 * last));
  }
  function revealBytes(from, to) {
    const top = Math.floor(from / 16) * HEX_ROW, bottom = (Math.floor((Math.max(from + 1, to) - 1) / 16) + 1) * HEX_ROW;
    const height = hexPane.clientHeight || 30 * HEX_ROW;
    if (top >= hexPane.scrollTop && bottom <= hexPane.scrollTop + height) return;
    hexPane.scrollTop = Math.max(0, top - (bottom - top < height - 4 * HEX_ROW ? 2 * HEX_ROW : 0));
  }
  function revealForm(form) {
    const box = inspectSource.getBoundingClientRect();
    const rects = form.getClientRects();
    if (!rects.length || !box.height) return;
    const first = rects[0];
    if (first.top < box.top || first.bottom > box.bottom) inspectSource.scrollTop += first.top - box.top - Math.min(60, box.height / 4);
    if (first.left < box.left || first.left > box.right - 40) inspectSource.scrollLeft += first.left - box.left - 40;
  }
  function tabStop(k) {
    for (const form of inspectSource.querySelectorAll(".form[tabindex=\"0\"]")) form.setAttribute("tabindex", "-1");
    if (insp.forms[k]) insp.forms[k].setAttribute("tabindex", "0");
  }
  // Pick entry k (or none, with -1). how: {hex, source: scroll that pane to it; note: a sentence to add}.
  function selectEntry(k, how = {}) {
    const ins = insp.ins;
    if (!ins) return;
    if (insp.selected >= 0 && insp.forms[insp.selected]) { insp.forms[insp.selected].classList.remove("sel"); insp.forms[insp.selected].removeAttribute("aria-current"); }
    for (const row of functionsBody.querySelectorAll("tr.sel")) row.classList.remove("sel");
    insp.selected = k;
    if (how.picked === undefined) insp.picked = -1; else insp.picked = how.picked;
    clear(inspectSelected);
    if (k < 0) {
      delete inspectPanel.dataset.selected; delete inspectPanel.dataset.from; delete inspectPanel.dataset.to;
      inspectSelected.append(how.note || "Nothing is picked.");
      tabStop(0);
    } else {
      const e = ins.entries[k];
      insp.forms[k].classList.add("sel");
      insp.forms[k].setAttribute("aria-current", "true");
      tabStop(k);
      const row = functionsBody.querySelector("tr[data-k=\"" + k + "\"]");
      if (row) row.classList.add("sel");
      inspectPanel.dataset.selected = String(k);
      inspectPanel.dataset.from = String(e.from);
      inspectPanel.dataset.to = String(e.to);
      if (how.note) inspectSelected.append(how.note + " ");
      inspectSelected.append(...describeEntry(e, ins));
      if (e.from >= HEX_CAP) inspectSelected.append(" Its bytes are beyond the part of the output that is shown.");
      if (how.source) revealForm(insp.forms[k]);
      if (how.hex) revealBytes(e.from, e.to);
    }
    unpickExpression();
    drawTree(k);
    drawHex();
  }

  // ---- the expressions (r010): the tree of the picked form, and one picked expression ----------
  function describeExpression(x, ins) {
    const e = ins.fine.expressions[x];
    const own = e.own === e.to - e.from ? "all of it its own code" : e.own === 0 ? "no code of its own (its operand's range)" : plural(e.own, "byte") + " of its own code, the rest its operands'";
    return ["Expression ", el("code", { text: firstLine(e, ins) }), " at " + e.line + ":" + e.column + ", bytes ", el("span", { class: "mono", id: "inspect-xrange", text: hex4(e.from) + ".." + hex4(e.to) }),
      " (" + e.from + ".." + e.to + "), length " + plural(e.to - e.from, "byte") + ": " + own + "."];
  }
  function unpickExpression() {
    if (insp.xsel >= 0 && insp.xforms[insp.xsel]) insp.xforms[insp.xsel].classList.remove("xsel");
    insp.xsel = -1;
    delete inspectPanel.dataset.expression; delete inspectPanel.dataset.xfrom; delete inspectPanel.dataset.xto;
    clear(inspectExpression);
    inspectExpression.hidden = true;
  }
  // Pick expression x (how: {hex, source: scroll that pane to it}). Its statement stays picked.
  function selectExpression(x, how = {}) {
    const ins = insp.ins;
    if (!ins || !ins.fine.expressions[x]) return;
    unpickExpression();
    for (const row of treeBody.querySelectorAll("tr.sel")) row.classList.remove("sel");
    const e = ins.fine.expressions[x];
    insp.xsel = x;
    if (insp.xforms[x]) insp.xforms[x].classList.add("xsel");
    const row = treeBody.querySelector("tr[data-x=\"" + x + "\"]");
    if (row) row.classList.add("sel");
    inspectPanel.dataset.expression = String(x);
    inspectPanel.dataset.xfrom = String(e.from);
    inspectPanel.dataset.xto = String(e.to);
    inspectExpression.hidden = false;
    inspectExpression.append(...describeExpression(x, ins));
    if (how.source && insp.xforms[x]) revealForm(insp.xforms[x]);
    if (how.hex) revealBytes(e.from, e.to);
    drawHex();
  }
  // The rows of the tree under entry k: the entry, its statements and expressions, nested.
  function drawTree(k) {
    const ins = insp.ins;
    clear(treeBody);
    delete inspectPanel.dataset.tree;
    if (!ins || k < 0) { treeNote.textContent = ins && ins.fine.problem ? ins.fine.problem : "pick a form to see its expressions"; return; }
    const rows = P.treeRows(ins, k, TREE_SHOWN);
    for (const row of rows) {
      const isX = row.x !== undefined;
      const e = isX ? ins.fine.expressions[row.x] : ins.entries[row.k];
      const key = isX ? { "data-x": String(row.x) } : { "data-k": String(row.k) };
      const button = el("button", Object.assign({ type: "button", class: "link", style: "margin-left:" + (1.1 * row.depth).toFixed(1) + "em", text: firstLine(e, ins) }, key));
      treeBody.append(el("tr", Object.assign({ class: isX ? "ex" : e.kind === "fn" ? "fn" : "st", "data-depth": String(row.depth) }, key),
        el("td", { class: "left" }, button), el("td", { text: e.line + ":" + e.column }),
        el("td", { class: "mono", text: hex4(e.from) }), el("td", { class: "mono", text: hex4(e.to) }),
        el("td", { text: number(e.to - e.from) }), el("td", { text: isX ? number(e.own) : "" })));
    }
    inspectPanel.dataset.tree = String(rows.length);
    const count = rows.filter((r) => r.x !== undefined).length;
    treeNote.textContent = ins.fine.problem ? ins.fine.problem :
      plural(count, "expression") + " under this " + (ins.entries[k].kind === "fn" ? "function" : "statement") + ", nested as in the source; own code is what is left of a range after its operands" +
      (rows.more ? "; the first " + TREE_SHOWN + " rows of " + number(rows.length + rows.more) + " are listed" : "");
  }
  // The hovered entry and expression; the dump is drawn again once if either changed.
  function setHovers(k, x) {
    if (k === insp.hover && x === insp.xhover) return;
    markHover(k, x);
    drawHex();
  }
  function markHover(k, x) {
    if (insp.hover >= 0 && insp.forms[insp.hover]) insp.forms[insp.hover].classList.remove("hov");
    if (insp.xhover >= 0 && insp.xforms[insp.xhover]) insp.xforms[insp.xhover].classList.remove("xhov");
    for (const row of treeBody.querySelectorAll("tr.hov")) row.classList.remove("hov");
    insp.hover = k;
    insp.xhover = x;
    if (k >= 0 && insp.forms[k]) insp.forms[k].classList.add("hov");
    if (x >= 0 && insp.xforms[x]) insp.xforms[x].classList.add("xhov");
    const row = x >= 0 ? treeBody.querySelector("tr[data-x=\"" + x + "\"]") : k >= 0 ? treeBody.querySelector("tr[data-k=\"" + k + "\"]") : null;
    if (row) row.classList.add("hov");
  }
  function pickByte(n) {
    const ins = insp.ins;
    if (!ins) return;
    const region = P.regionAt(ins.index, ins.entries, n);
    selectEntry(region.entry, { source: true, picked: n, note: "Byte " + hex4(n) + " (" + n + ") is " + region.text + (region.kind === "outside" ? " (the map says no more)." : ".") });
    const x = P.expressionAt(ins, n);
    if (x >= 0) selectExpression(x, { source: true });
  }
  function setHover(k) { setHovers(k, -1); }
  const formOf = (target) => { const form = target && target.closest ? target.closest(".form") : null; return form && inspectSource.contains(form) ? Number(form.dataset.k) : -1; };
  const expressionOf = (target) => { const form = target && target.closest ? target.closest(".xf") : null; return form && inspectSource.contains(form) ? Number(form.dataset.x) : -1; };

  inspectSource.addEventListener("click", (event) => {
    const k = formOf(event.target);
    if (k >= 0) selectEntry(k, { hex: true });
    const x = expressionOf(event.target);
    if (k >= 0 && x >= 0) selectExpression(x, { hex: true });
  });
  inspectSource.addEventListener("mouseover", (event) => setHovers(formOf(event.target), expressionOf(event.target)));
  inspectSource.addEventListener("mouseleave", () => setHover(-1));
  inspectSource.addEventListener("focusin", (event) => { const k = formOf(event.target); if (k >= 0) tabStop(k); setHover(k); });
  inspectSource.addEventListener("focusout", () => setHover(-1));
  inspectSource.addEventListener("keydown", (event) => {
    const k = formOf(event.target);
    if (k < 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    const count = insp.forms.length;
    let to = -1;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") to = Math.min(count - 1, k + 1);
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") to = Math.max(0, k - 1);
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = count - 1;
    else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectEntry(k, { hex: true }); return; }
    else return;
    event.preventDefault();
    if (insp.forms[to]) { insp.forms[to].focus({ preventScroll: true }); revealForm(insp.forms[to]); }
  });
  hexRows.addEventListener("click", (event) => { const cell = event.target.closest ? event.target.closest("[data-at]") : null; if (cell) pickByte(Number(cell.dataset.at)); });
  hexRows.addEventListener("mouseover", (event) => {
    const cell = event.target.closest ? event.target.closest("[data-at]") : null;
    const k = cell && insp.ins ? P.entryAt(insp.ins.index, Number(cell.dataset.at)) : -1;
    const x = cell && insp.ins ? P.expressionAt(insp.ins, Number(cell.dataset.at)) : -1;
    if (k !== insp.hover || x !== insp.xhover) markHover(k, x);   // the rows are not drawn again here: the pointer is on one of them
  });
  hexRows.addEventListener("mouseleave", () => setHover(-1));
  hexPane.addEventListener("scroll", drawHex);
  const treeRowOf = (target) => { const row = target && target.closest ? target.closest("tr[data-x], tr[data-k]") : null; return row && treeBody.contains(row) ? row : null; };
  const treeHover = (event) => { const row = treeRowOf(event.target); setHovers(row && row.dataset.k !== undefined ? Number(row.dataset.k) : -1, row && row.dataset.x !== undefined ? Number(row.dataset.x) : -1); };
  treeBody.addEventListener("click", (event) => {
    const button = event.target.closest ? event.target.closest("button") : null;
    const row = button ? treeRowOf(button) : null;
    if (!row) return;
    if (row.dataset.x !== undefined) selectExpression(Number(row.dataset.x), { hex: true, source: true });
    else selectEntry(Number(row.dataset.k), { hex: true, source: true });
  });
  treeBody.addEventListener("mouseover", treeHover);
  treeBody.addEventListener("focusin", treeHover);
  treeBody.addEventListener("mouseleave", () => setHovers(-1, -1));
  treeBody.addEventListener("focusout", () => setHovers(-1, -1));
  functionsBody.addEventListener("click", (event) => { const button = event.target.closest ? event.target.closest("button[data-k]") : null; if (button) selectEntry(Number(button.dataset.k), { hex: true, source: true }); });
  $("inspect-to-run").addEventListener("click", () => setView("run"));
  for (const radio of document.querySelectorAll("input[name=view]")) radio.addEventListener("change", () => { if (radio.checked) setView(radio.value); });
  for (const radio of document.querySelectorAll("input[name=inspect-target]")) radio.addEventListener("change", () => { if (radio.checked) { state.target = radio.value; writeHash(); showInspect(); } });

  // ---- downloads --------------------------------------------------------------------------------
  function baseName() {
    const e = state.example;
    return e && source.value === e.source ? e.name.replace(/^broken\//, "").replace(/\.[a-z]+$/, "") : "program";
  }
  function download(bytes, name, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const link = el("a", { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  downloadWasm.addEventListener("click", () => { checkNow(false); const t = tessera(); if (t && (t.js.ok || t.wasm.ok)) download(t.js.ok ? t.js.compiled.bytes : t.wasm.bytes, baseName() + ".wasm", "application/wasm"); });
  downloadExe.addEventListener("click", () => { checkNow(false); const t = tessera(); if (t && t.native.ok) download(t.native.bytes, baseName() + ".exe", "application/octet-stream"); });
  downloadHlir.addEventListener("click", () => { checkNow(false); const a = state.analysis; if (a && a.tessera) download(new TextEncoder().encode(a.tessera), baseName() + ".hlir", "text/plain"); });

  // ---- events -----------------------------------------------------------------------------------
  source.addEventListener("input", () => {
    updateGutter();
    if (result.dataset.ran) result.classList.add("stale");
    clearTimeout(state.timer);
    state.timer = setTimeout(() => checkNow(false), 250);
  });
  source.addEventListener("scroll", syncScroll);
  inputFuel.addEventListener("change", () => checkNow(false));
  exampleSelect.addEventListener("change", () => loadExample(exampleSelect.value, true));
  caseSelect.addEventListener("change", () => { applyCase(); runNow(); });
  for (const radio of document.querySelectorAll("input[name=mode]")) radio.addEventListener("change", () => { if (radio.checked) setMode(radio.value); });
  $("run-form").addEventListener("submit", (event) => { event.preventDefault(); clearTimeout(state.timer); runNow(); });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); clearTimeout(state.timer); runNow(); }
  });
  window.addEventListener("resize", () => { syncScroll(); if (state.view === "inspect") drawHex(); });

  // ---- start ------------------------------------------------------------------------------------
  function start() {
    try {
      const compiler = P.realCompiler();
      $("versions").textContent = "JS target " + P.versions.target + ". The compiler (" + P.versions.compilerSource + ", " + number(P.examples.tessera.length + P.examples.calima.length) +
        " examples beside it) was compiled in this page to a wasm module of " + number(compiler.size) + " bytes in " + compiler.bootMs + " ms.";
      // #MODE/EXAMPLE, and /inspect or /inspect/win64 after it (or alone) opens the Inspect view.
      let hash = location.hash || "";
      const inspecting = /(?:^#|\/)inspect(?:\/(wasm|win64))?$/.exec(hash);
      if (inspecting) {
        state.view = "inspect";
        state.target = inspecting[1] || "wasm";
        hash = hash.slice(0, inspecting.index);
      }
      applyView();
      const wanted = /^#(tessera|calima)(?:\/([a-z0-9_\/]+))?$/.exec(hash);
      let mode = "tessera", name = null;
      if (wanted) {
        mode = wanted[1];
        const found = P.examples[mode].find((e) => e.name.replace(/\.[a-z]+$/, "") === wanted[2]);
        name = found ? found.name : null;
      }
      setMode(mode, name);
      document.body.dataset.state = "ready";
    } catch (error) {
      document.body.dataset.state = "failed";
      statusLine.className = "status bad";
      statusLine.textContent = "The playground could not start: " + (error && error.message ? error.message : error) + ". It needs a browser with WebAssembly and BigInt.";
    }
  }
  statusLine.textContent = "Starting: the compiler is compiling itself to WebAssembly in this page.";
  setTimeout(start, 20);
})();
