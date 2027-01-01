// What x64 Windows programs do with the results of Windows functions.
//
//   node tests/win64_returns.mjs <compiler.exe>
//   python -B tools/run_window_test_isolated.py node tests/win64_returns.mjs <compiler.exe> --windows
//
// A function that returns BOOL, DWORD or int defines only the low 32 bits of rax, GetStdHandle can
// give 0 or -1, and a pipe can take fewer bytes than it is given. Windows seldom does any of this on
// request, so each case compiles a program and puts a small stub around chosen calls in the PE: it
// sets the upper bits of rax, gives another result, or asks for fewer bytes. Nothing else changes.
// Every case is run and every failure is listed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2), windows = args.includes("--windows");
const compiler = path.resolve(args.find(a => !a.startsWith("--")) || path.join(root, "build/mosaic-compiler.exe"));
if (process.platform !== "win32" || process.arch !== "x64") { console.log("RESULT SKIP Windows x64 only"); process.exit(0); }
if (windows) {
  const own = spawnSync(process.env.MOSAIC_TEST_PYTHON || "python",
    ["-B", path.join(root, "tools/run_window_test_isolated.py"), "--descendant"], {windowsHide: true, timeout: 10000});
  if (own.status !== 0) { console.error("run this through tools/run_window_test_isolated.py"); process.exit(2); }
}
const HIGH = 0xA5A5A5A500000000n;
const le = (value, size) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt.asUintN(64, BigInt(value))); return b.subarray(0, size); };
const align = (n, a) => Math.ceil(n / a) * a;

// The call sites of each imported function: {name: [file offset of the call, ...]} and the slots.
function imports(pe) {
  const opt = 0x98, count = pe.readUInt16LE(0x86), table = opt + 240;
  const sections = Array.from({length: count}, (_, i) => table + 40 * i).map(at => ({
    rva: pe.readUInt32LE(at + 12), size: pe.readUInt32LE(at + 16), raw: pe.readUInt32LE(at + 20)}));
  const raw = rva => { const s = sections.find(x => rva >= x.rva && rva < x.rva + x.size); return s.raw + rva - s.rva; };
  const slots = new Map();
  for (let d = raw(pe.readUInt32LE(opt + 120)); pe.readUInt32LE(d + 12); d += 20) {
    const names = pe.readUInt32LE(d), iat = pe.readUInt32LE(d + 16);
    for (let i = 0; pe.readBigUInt64LE(raw(names) + 8 * i); i++) {
      const at = raw(Number(pe.readBigUInt64LE(raw(names) + 8 * i))) + 2;
      slots.set(iat + 8 * i, pe.toString("latin1", at, pe.indexOf(0, at)));
    }
  }
  const text = sections[1], sites = {}, slot = {};
  for (const [rva, name] of slots) { sites[name] = []; slot[name] = rva; }
  for (let at = pe.indexOf("ff15", text.raw, "hex"); at >= 0; at = pe.indexOf("ff15", at + 1, "hex")) {
    if (at + 6 > pe.length) break;
    const name = slots.get(text.rva + at - text.raw + 6 + pe.readInt32LE(at + 2));
    if (name) sites[name].push(at);
  }
  return {sites, slot, text, opt, table, count};
}

// faults: {function: {high, result, skip, most, arg, site}}. high: set the upper half of rax. result:
// what the function gives. skip: do not call it. most: at most so many bytes (r8d). arg: only when
// ecx is this. site: only its n-th call in the program. message: [number, padding, wParam, lParam] to
// put in the MSG at rcx.
function withFaults(program, faults) {
  const pe = Buffer.from(program), {sites, slot, text, opt, table, count} = imports(pe);
  const rva = align(pe.readUInt32LE(opt + 56), 0x1000), raw = align(pe.length, 0x200), code = [Buffer.alloc(8)];
  let size = 8;
  const put = bytes => { const b = Buffer.from(bytes); code.push(b); size += b.length; };
  const rip = (opcode, target) => { put(opcode); put(le(target - (rva + size + 4), 4)); };
  for (const [name, f] of Object.entries(faults)) {
    if (!sites[name] || !sites[name].length) throw Error("the program does not call " + name);
    const start = size, real = () => rip([0xff, 0x15], slot[name]), back = () => rip([0xff, 0x25], rva);
    rip([0x8f, 0x05], rva);                                     // pop [return address]
    if (f.arg !== undefined) {
      put([0x81, 0xf9]); put(le(f.arg, 4)); put([0x74, 12]);    // cmp ecx, arg; je over the plain call
      real(); back();
    }
    if (f.most) { put([0x41, 0x81, 0xf8]); put(le(f.most, 4)); put([0x76, 6, 0x41, 0xb8]); put(le(f.most, 4)); }
    if (f.message) {
      const [number, padding, w, l] = f.message;
      put([0xc7, 0x41, 8]); put(le(number, 4)); put([0xc7, 0x41, 12]); put(le(padding, 4));  // mov dword [rcx+8], ...
      put([0x48, 0xb8]); put(le(w, 8)); put([0x48, 0x89, 0x41, 16]);                          // mov [rcx+16], rax
      put([0x48, 0xb8]); put(le(l, 8)); put([0x48, 0x89, 0x41, 24]);
    }
    if (!f.skip) real();
    if (f.result !== undefined) { put([0x48, 0xb8]); put(le(f.result, 8)); }
    if (f.high) { put([0x49, 0xbb]); put(le(HIGH, 8)); put([0x4c, 0x09, 0xd8]); }
    back();
    for (const at of f.site === undefined ? sites[name] : [sites[name][f.site]]) {
      pe[at] = 0xe8;                                            // call stub; nop
      pe.writeInt32LE(rva + start - (text.rva + at - text.raw + 5), at + 1);
      pe[at + 5] = 0x90;
    }
  }
  const body = Buffer.concat(code), header = table + 40 * count;
  pe.write(".test\0\0\0", header, "latin1");
  [body.length, rva, align(body.length, 0x200), raw, 0, 0, 0, 0xE0000020].forEach((v, i) => pe.writeUInt32LE(v, header + 8 + 4 * i));
  pe.writeUInt16LE(count + 1, 0x86);
  pe.writeUInt32LE(rva + align(body.length, 0x1000), opt + 56);
  const out = Buffer.alloc(raw + align(body.length, 0x200));
  pe.copy(out); body.copy(out, raw);
  return out;
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-returns-"));
let checks = 0;
const bad = [];
function compiled(source, name) {
  const made = spawnSync(compiler, [], {input: source, windowsHide: true, timeout: 30000, maxBuffer: 1 << 26});
  if (made.status !== 0 || !made.stdout.length) throw Error(`compile ${name}: ${made.status}`);
  return made.stdout;
}
// want: {status, output}. A run that does not end has the status null.
function expect(label, program, faults, want, {input = "", argv = []} = {}) {
  checks++;
  const file = path.join(scratch, "case" + checks + ".exe");
  fs.writeFileSync(file, faults ? withFaults(program, faults) : program);
  const run = spawnSync(file, argv, {input, cwd: scratch, windowsHide: true, timeout: 5000, maxBuffer: 1 << 22});
  const output = run.stdout === null ? "" : run.stdout.toString("latin1");
  if (run.status !== want.status || (want.output !== undefined && output !== want.output))
    bad.push(`${label}: status ${run.status}, ${output.length} bytes ${JSON.stringify(output.slice(0, 24))}; expected ${want.status}` +
      (want.output === undefined ? "" : `, ${want.output.length} bytes ${JSON.stringify(want.output.slice(0, 24))}`));
}
const text = name => fs.readFileSync(path.join(root, "tests", name), "utf8");
function changed(source, from, to) {
  if (source.split(from).length !== 2) throw Error("expected once: " + from);
  return source.replace(from, to);
}

function streams() {
  const echo = compiled(`(module echo (profile sh2) (entry main) (fuel 1000000) (effects bounded_stream) (input 4096) (output 4096)
 (fn main (params) (locals (i u64)) (returns u64)
  (block
   (while 4096 (lt i (len input)) (block
    (put output byte i (get input byte i))
    (assign i (add i (u64 1)))))
   (return i))))`, "echo");
  const long = "0123456789abcdef".repeat(100), all = {status: 0, output: long};
  const run = (label, faults, want, input = long) => expect("stream: " + label, echo, faults, want, {input});
  run("unchanged", null, all);
  run("the stubs alone", {ReadFile: {}, WriteFile: {}, GetLastError: {}, GetStdHandle: {}}, all);
  run("upper bits set by each call", {ReadFile: {high: true}, WriteFile: {high: true}, GetLastError: {high: true}}, all);
  run("the closed pipe's error with upper bits", {GetLastError: {high: true}}, all);
  for (const high of [false, true]) {
    const how = high ? " with upper bits" : "";
    run("a failed read" + how, {ReadFile: {skip: true, result: 0, high}, GetLastError: {skip: true, result: 5, high}}, {status: 80, output: ""});
    run("the end of a pipe" + how, {ReadFile: {skip: true, result: 0, high}, GetLastError: {skip: true, result: 109, high}}, {status: 0, output: ""});
    run("a failed write" + how, {WriteFile: {skip: true, result: 0, high}}, {status: 81, output: ""});
    for (const most of [1, 7, 1599]) {
      run(`reads of at most ${most} bytes` + how, {ReadFile: {most, high}}, all);
      run(`writes of at most ${most} bytes` + how, {WriteFile: {most, high}}, all);
    }
  }
  // ReadFile and WriteFile claim success, so that a handle that gets to them is seen.
  for (const handle of [0, -1]) {
    run(`standard input ${handle}`, {GetStdHandle: {arg: -10, skip: true, result: handle}, ReadFile: {skip: true, result: 1}}, {status: 80, output: ""});
    run(`standard output ${handle}`, {GetStdHandle: {arg: -11, skip: true, result: handle}, WriteFile: {skip: true, result: 1}}, {status: 81, output: ""});
  }
}

function files() {
  const data = "saved by Mosaic\n", done = {status: 0, output: data};
  const save = compiled(text("system_save.hlir"), "system_save");
  const exact = compiled(changed(text("system_args.hlir"), "(require (lt (u64 0) n) 12)", "(require (eq n (u64 5)) 12)"), "system_args");
  const {sites} = imports(save);
  if (sites.ReadFile.length !== 2 || sites.WriteFile.length !== 2) throw Error("expected a console and a file call");
  const run = (label, faults, want) => expect("files: " + label, save, faults, want, {argv: [path.join(scratch, "out.txt")]});
  run("unchanged", null, done);
  run("upper bits set by each call", {ReadFile: {high: true}, WriteFile: {high: true}, WideCharToMultiByte: {high: true}, CloseHandle: {high: true}}, done);
  for (const high of [false, true]) {
    const how = high ? " with upper bits" : "";
    // The bytes are moved and counted, and the call fails.
    run("a failed save" + how, {WriteFile: {site: 1, result: 0, high}}, {status: 13});
    run("a failed file read" + how, {ReadFile: {site: 1, result: 0, high}}, {status: 14});
    run("a failed argument" + how, {WideCharToMultiByte: {result: 0, high}}, {status: 12});
    expect("files: the length of an argument" + how, exact, {WideCharToMultiByte: {high}},
      {status: 0, output: "abcd" + "\0".repeat(60)}, {argv: ["abcd"]});
  }
  run("a file that does not open", {CreateFileA: {skip: true, result: -1}}, {status: 13});
}

function windowCalls() {
  // Opens a hidden window, gives one command (word 0 and the words 1 to 6) and writes its result
  // and the first three words of the event.
  const one = words => compiled(`(module one (profile sh2) (entry main) (fuel 10000) (effects system) (input 1) (output 32)
 (arena incoming 1 (bytes)) (arena outgoing 1 (bytes)) (arena window_command 2608 (bytes)) (arena window_event 48 (bytes))
 (bind console_read (class source) (params) (returns u64) (writes incoming))
 (bind console_write (class source) (params) (returns u64) (reads outgoing))
 (bind window_io (class source) (params) (returns u64) (reads window_command) (writes window_event))
 (fn main (params) (locals (n u64)) (returns u64)
  (block
   (putword window_command byte (u64 0) (u64 100)) (putword window_command byte (u64 8) (u64 320)) (putword window_command byte (u64 16) (u64 240))
   (assign n (host window_io)) (require (eq n (u64 1)) 20)
${words.map((w, i) => `   (putword window_command byte (u64 ${8 * i}) (u64 ${w}))`).join("\n")}
   (assign n (host window_io))
   (putword output byte (u64 0) n)
${[0, 1, 2].map(i => `   (putword output byte (u64 ${8 * i + 8}) (getword window_event byte (u64 ${8 * i})))`).join("\n")}
   (return (u64 32)))))`, "window command " + words[0]);
  const result = (n, event = [0, 0, 0]) => ({status: 0, output: Buffer.concat([n, ...event].map(v => le(v, 8))).toString("latin1")});
  const run = (label, program, faults, n) => expect("window: " + label, program, faults, result(n));
  const poll = one([101, 0, 0]);
  // Each message, with its padding clear and not. A call that gives 0 has no message, whatever is there.
  for (const [name, message, event] of [["key", [0x100, 13, 0], [1, 13, 0]], ["character", [0x102, 65, 0], [1, 0, 65]],
    ["left button", [0x201, 0, 0], [2, 0, 0]], ["right button", [0x205, 0, 0], [3, 0, 0]], ["paint", [15, 0, 0], [4, 0, 0]],
    ["close", [16, 0, 0], [6, 0, 0]], ["other", [0x200, 0, 0], null]])
    for (const padding of [0, 0xA5A5A5A5]) for (const high of [false, true]) {
      const [number, w, l] = message, peek = {skip: true, high, message: [number, padding, w, l]};
      const valid = name === "paint" ? {ValidateRect: {skip: true, result: 1}} : {};
      const how = name + (padding ? ", padding not clear" : "") + (high ? ", with upper bits" : "");
      expect("window: " + how, poll, {PeekMessageW: {...peek, result: 1}, ...valid}, event ? result(48, event) : result(0));
      expect("window: no message but " + how, poll, {PeekMessageW: {...peek, result: 0}, ...valid}, result(0));
    }
  // A hidden window may have nothing to draw on (GetClipBox 1); 2 is an area.
  const area = {skip: true, result: 2, high: true}, fill = one([2, 0, 0, 20, 20, 0, 255]), frame = one([3, 0, 0, 20, 20, 0, 255]);
  const label = one([1, 655370, 0, 0xffffff, 0, 1, 65]), close = one([102, 0, 0]), wait = one([104, 0, 0]);
  for (const high of [false, true]) {
    const how = high ? " with upper bits" : "", fails = {skip: true, result: 0, high}, works = {skip: true, result: 1, high};
    run("close fails" + how, close, {DestroyWindow: fails}, 0);
    run("no message" + how, poll, {PeekMessageW: fails}, 0);
    run("wait fails" + how, wait, {WaitMessage: fails}, 0);
    run("text fails" + how, label, {TextOutA: fails}, 0);
    run("fill fails" + how, fill, {GetClipBox: area, FillRect: fails}, 0);
    run("frame fails" + how, frame, {GetClipBox: area, FrameRect: fails}, 0);
    run("no clip area" + how, fill, {GetClipBox: fails}, 0);
    run("close" + how, close, {DestroyWindow: {high}}, 1);
    run("wait" + how, wait, {WaitMessage: works}, 1);
    run("text" + how, label, {TextOutA: works}, 1);
    run("fill" + how, fill, {GetClipBox: area, FillRect: works}, 1);
    run("frame" + how, frame, {GetClipBox: area, FrameRect: works}, 1);
    // An empty area is done without a brush: a call of FillRect here would give 0.
    run("empty area" + how, fill, {GetClipBox: works, FillRect: {skip: true, result: 0}}, 1);
  }
}

try {
  if (windows) windowCalls(); else { streams(); files(); }
} finally { fs.rmSync(scratch, {recursive: true, force: true, maxRetries: 5}); }
for (const line of bad) console.log("FAIL " + line);
console.log(`RESULT ${bad.length ? "FAIL" : "PASS"} ${checks} checks of ${windows ? "window calls" : "streams, files and arguments"}, ${bad.length} failed`);
process.exit(bad.length ? 1 : 0);
