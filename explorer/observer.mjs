// Named call sites in main are the integration contract. No line-number patches.
export const phases = [
  ["scan", "Scan", "Read tokens and build the tree of Tessera forms."],
  ["declarefn", "Declare", "Record a function name, parameter types and result type."],
  ["runtime", "Runtime", "Lay out storage and write the entry and stream routines."],
  ["lowerfn", "Lower", "Check the body and emit its instructions."],
  ["resource_check", "Resources", "Validate stack and call budgets across functions."],
  ["resolve_relocs", "Relocate", "Fill in the addresses of calls and data."],
  ["pe_header", "Package", "Finish the Windows executable and align its sections."]
];

export function instrument(source, fragment) {
  const index = source.indexOf("\n (fn main ");
  if (index < 0) throw Error("missing compiler entry");
  let main = source.slice(index);
  function once(key, value) {
    if (main.split(key).length !== 2) throw Error("observer contract changed at " + key);
    main = main.replace(key, () => value);
  }
  once("(locals ", "(locals (tick u64) (wanted u64) ");
  once("  (block\n  (assign discard (call scan))", "  (block\n  (assign tick (u64 0))\n  (assign wanted (call requested_step))\n  (assign discard (call scan))");
  const nodes = ["(u64 1)", "q", "rootnode", "p", "rootnode", "rootnode", "rootnode"];
  phases.forEach(([name], k) => {
    const arg = [1, 3].includes(k) ? " " + nodes[k] : "";
    const last = k === phases.length - 1;
    const call = "(assign discard (call " + name + arg + "))";
    const size = last ? "discard" : "(get st pos (u64 0))";
    const stop = "(return (call observe (u64 " + (k+1) + ") " + nodes[k] + " tick " + size + "))";
    once(last ? "(return (call pe_header))" : call, call + "\n  (assign tick (add tick (u64 1)))\n  " +
      (last ? "(require (eq tick wanted) 13)\n  " + stop : "(if (eq tick wanted) (block " + stop + ") (block))"));
  });
  return source.slice(0, index) + "\n" + fragment + main;
}
export function request(source, step) {
  if (!Number.isInteger(step) || step < 1 || step > 9999 || !/^\s*(?:;[^\n]*\n\s*)*\(module\s/.test(source))
    throw Error("Expected a plain Tessera module and a step from 1 to 9999.");
  return new TextEncoder().encode(";" + String(step).padStart(4, "0") + "\n" + source);
}
export function eventOf(bytes, step, source) {
  if (bytes.length !== 36) throw Error("Invalid observation length");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [version, tick, phase, offset, nodes, functions, cells, relocations, size] =
    Array.from({length:9}, (_,i) => view.getUint32(i*4, true));
  const data = new TextEncoder().encode(source);
  if (version !== 1 || tick !== step || !phases[phase-1] || offset >= data.length)
    throw Error("Invalid observation record");
  const prefix = new TextDecoder().decode(data.slice(0, offset));
  return {schema:"mosaic.compiler.step.v1", target:"win64", step, phase:phases[phase-1][0],
    offset, line:prefix.split("\n").length, column:prefix.length-prefix.lastIndexOf("\n"),
    nodes, functions, cells, relocations, size};
}
