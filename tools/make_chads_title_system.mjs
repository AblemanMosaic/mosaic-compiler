// Turn the user-supplied Chads title module into a standalone, headless Tessera program.
// The original source stays in its game workspace. Drawing calls become fixed-size records
// on stdout; the module's 352-byte state packet follows them at process exit. --loop makes
// the Tessera process own menu state and accept 48-byte key/pointer event packets until EOF.
// Usage: node tools/make_chads_title_system.mjs TITLE.hlir OUTPUT.hlir [--loop|--window]
import fs from "node:fs";
import path from "node:path";

const [input, output, mode] = process.argv.slice(2);
if (!input || !output || (mode && !["--loop", "--window"].includes(mode)))
  throw Error("usage: node tools/make_chads_title_system.mjs TITLE.hlir OUTPUT.hlir [--loop|--window]");
const windowed = mode === "--window";
const loop = mode === "--loop" || windowed;
let source = fs.readFileSync(input, "utf8").replace(/\r\n/g, "\n");
const once = (oldText, newText) => {
  if (source.split(oldText).length !== 2) throw Error(`expected one ${oldText}`);
  source = source.replace(oldText, newText);
};
once("(entry main)", "(entry app_main)");
once("(fuel 600000)", loop ? "(fuel 150000000)" : "(fuel 5000000)");
once("(effects platform)", "(effects system)");
once("(input 2832)", "(input 1)");
once(" (fn main (params)", " (fn title_main (params)");
source = source.replaceAll("(getword input byte", "(getword incoming byte")
  .replaceAll("(get input byte", "(get incoming byte")
  .replaceAll("(len input)", "(cap incoming)");

const firstBind = source.indexOf(" (bind label ");
if (firstBind < 0) throw Error("title bindings not found");
source = source.slice(0, firstBind) + ` (arena incoming 2832 (bytes))
 (arena draw_record 2608 (bytes))
${loop ? ` (arena title_event 48 (bytes))
 (arena title_persist 44 (record (v u64)))
 (arena title_settings 13 (record (v u64)))
` : ""} (bind console_read (class source) (params) (returns u64) (writes ${loop ? "title_event" : "incoming"}))
 (bind console_write (class source) (params) (returns u64) (reads draw_record))
${windowed ? ` (bind window_io (class source) (params) (returns u64) (reads draw_record) (writes title_event))` : ""}
` + source.slice(firstBind);
for (const name of ["label", "fill", "frame", "setting", "ask"]) {
  const pattern = new RegExp(`^ \\(bind ${name} .*\\n`, "gm");
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw Error(`expected one ${name} binding`);
  source = source.replace(pattern, "");
}
// A call is an expression in Tessera, so sink replacements assign their result locally.
source = source.replaceAll("(locals", "(locals (title_sink_result u64)");
for (const name of ["label", "fill", "frame", "setting"]) {
  const needle = `(host ${name} `;
  let cursor = 0, count = 0;
  while ((cursor = source.indexOf(needle, cursor)) >= 0) {
    let depth = 0, end = cursor;
    for (; end < source.length; end++) {
      if (source[end] === "(") depth++;
      if (source[end] === ")" && --depth === 0) break;
    }
    if (end >= source.length) throw Error(`unclosed ${name} call`);
    const args = source.slice(cursor + needle.length, end);
    const replacement = `(assign title_sink_result (call title_emit_${name} ${args}))`;
    source = source.slice(0, cursor) + replacement + source.slice(end + 1);
    cursor += replacement.length;
    count++;
  }
  if (!count) throw Error(`no ${name} calls`);
}
if (!source.includes("(host ask ")) throw Error("no ask calls");
source = source.replaceAll("(host ask ", "(call title_emit_ask ");
if (source.includes("(host ")) throw Error("unconverted host call");

const main = loop ? `
 (fn title_prepare (params) (locals (i u64) (n u64)) (returns u64)
  (block
   (assign i (u64 0))
   (while 2832 (lt i (u64 2832)) (block
    (put incoming byte i (u8 0))
    (assign i (add i (u64 1)))))
   (assign i (u64 0))
   (while 12 (lt i (u64 12)) (block
    (putword incoming byte (mul (add i (u64 5)) (u64 8)) (get title_settings v i))
    (assign i (add i (u64 1)))))
   (putword incoming byte (u64 88) (add (get title_settings v (u64 6)) (u64 1)))
   (putword incoming byte (u64 136) (get title_persist v (u64 2)))
   (putword incoming byte (u64 160) (get title_persist v (u64 22)))
   (putword incoming byte (u64 168) (get title_persist v (u64 25)))
   (putword incoming byte (u64 176) (add (u64 3) (mul (urem (get title_persist v (u64 23)) (u64 5)) (u64 4))))
   (putword incoming byte (u64 184) (get title_persist v (u64 24)))
   (putword incoming byte (u64 192) (get title_persist v (u64 26)))
   (putword incoming byte (u64 200) (get title_persist v (u64 20)))
   (putword incoming byte (u64 208) (get title_persist v (u64 21)))
   (if (eq (get title_persist v (u64 0)) (u64 9)) (block
    (assign n (get title_persist v (u64 28)))
    (putword incoming byte (u64 216) n)
    (assign i (u64 0))
    (while 15 (lt i n) (block
     (put incoming byte (add (u64 240) i) (cast u8 (get title_persist v (add (u64 29) i))))
     (assign i (add i (u64 1)))))) (block
    (assign n (get title_persist v (u64 4)))
    (putword incoming byte (u64 216) n)
    (assign i (u64 0))
    (while 3 (lt i n) (block
     (put incoming byte (add (u64 240) i) (cast u8 (get title_persist v (add (u64 5) i))))
     (assign i (add i (u64 1)))))))
   (putword incoming byte (u64 1776) (getword title_event byte (u64 0)))
   (putword incoming byte (u64 1784) ${windowed ? "(call title_win_key (getword title_event byte (u64 8)))" : "(getword title_event byte (u64 8))"})
   (putword incoming byte (u64 1800) (getword title_event byte (u64 16)))
   (putword incoming byte (u64 1808) (get title_persist v (u64 0)))
   (putword incoming byte (u64 1816) (get title_persist v (u64 1)))
   (putword incoming byte (u64 1824) (get title_persist v (u64 3)))
   (putword incoming byte (u64 1840) ${windowed ? "(cast u64 (utof (getword title_event byte (u64 24))))" : "(getword title_event byte (u64 24))"})
   (putword incoming byte (u64 1848) ${windowed ? "(cast u64 (utof (getword title_event byte (u64 32))))" : "(getword title_event byte (u64 32))"})
   (assign i (u64 0))
   (while 7 (lt i (u64 7)) (block
    (putword incoming byte (mul (add i (u64 232)) (u64 8)) (get title_persist v (add i (u64 20))))
    (assign i (add i (u64 1)))))
   (putword incoming byte (u64 1928) (u64 1))
   (return (u64 0))))
 ${windowed ? ` (fn title_win_key (params (key u64)) (locals) (returns u64)
  (block
   (if (eq key (u64 13)) (block (return (u64 1))) (block))
   (if (eq key (u64 27)) (block (return (u64 2))) (block))
   (if (eq key (u64 8)) (block (return (u64 3))) (block))
   (if (or (eq key (u64 38)) (eq key (u64 87))) (block (return (u64 5))) (block))
   (if (or (eq key (u64 40)) (eq key (u64 83))) (block (return (u64 6))) (block))
   (if (eq key (u64 32)) (block (return (u64 7))) (block))
   (if (eq key (u64 37)) (block (return (u64 9))) (block))
   (if (eq key (u64 39)) (block (return (u64 10))) (block))
   (return (u64 0))))
 (fn title_step (params) (locals (r u64) (i u64)) (returns u64)
  (block
   (assign r (call title_prepare))
   (assign r (call title_main))
   (require (eq r (u64 352)) 21)
   (assign i (u64 0))
   (while 44 (lt i (u64 44)) (block
    (put title_persist v i (getword output byte (mul i (u64 8))))
    (assign i (add i (u64 1)))))
   (return (u64 0))))
 (fn app_main (params) (locals (n u64) (done u64) (r u64)) (returns u64)
  (block
   (put title_persist v (u64 21) (u64 1))
   (put title_persist v (u64 23) (u64 4))
   (put title_persist v (u64 24) (u64 1))
   (put title_persist v (u64 25) (u64 1))
   (putword draw_record byte (u64 0) (u64 100))
   (putword draw_record byte (u64 8) (u64 1200))
   (putword draw_record byte (u64 16) (u64 675))
   (putword draw_record byte (u64 24) (u64 1))
   (assign n (host window_io))
   (require (eq n (u64 1)) 24)
   (putword title_event byte (u64 0) (u64 4))
   (assign r (call title_step))
   (assign done (u64 0))
   (while 4096 (eq done (u64 0)) (block
    (putword draw_record byte (u64 0) (u64 104))
    (assign n (host window_io))
    (require (eq n (u64 1)) 25)
    (putword draw_record byte (u64 0) (u64 101))
    (assign n (host window_io))
    (if (eq n (u64 48)) (block
     (if (eq (getword title_event byte (u64 0)) (u64 6))
      (block (assign done (u64 1)))
      (block
       (assign r (call title_step))
       (if (eq (getword title_event byte (u64 0)) (u64 4)) (block)
        (block
         (putword title_event byte (u64 0) (u64 4))
         (assign r (call title_step))))))) (block))))
   (putword draw_record byte (u64 0) (u64 102))
   (assign n (host window_io))
   (require (eq n (u64 1)) 26)
   (return (u64 352))))` : ` (fn app_main (params) (locals (n u64) (i u64) (r u64)) (returns u64)
  (block
   (put title_persist v (u64 21) (u64 1))
   (put title_persist v (u64 23) (u64 4))
   (put title_persist v (u64 24) (u64 1))
   (put title_persist v (u64 25) (u64 1))
   (assign n (host console_read))
   (while 128 (eq n (u64 48)) (block
    (assign r (call title_prepare))
    (assign r (call title_main))
    (require (eq r (u64 352)) 21)
    (assign i (u64 0))
    (while 44 (lt i (u64 44)) (block
     (put title_persist v i (getword output byte (mul i (u64 8))))
     (assign i (add i (u64 1)))))
    (assign n (host console_read))))
   (require (eq n (u64 0)) 21)
   (return (u64 352))))`}
` : `
 (fn app_main (params) (locals (n u64)) (returns u64)
  (block
   (assign n (host console_read))
   (require (eq n (u64 2832)) 21)
   (return (call title_main))))
`;
const support = `
 ; Record words: operation, four arguments, text length, then up to 2560 text bytes.
 (fn title_record (params (op u64) (a u64) (b u64) (c u64) (d u64) (n u64)) (locals (sent u64)) (returns u64)
  (block
   (putword draw_record byte (u64 0) op)
   (putword draw_record byte (u64 8) a)
   (putword draw_record byte (u64 16) b)
   (putword draw_record byte (u64 24) c)
   (putword draw_record byte (u64 32) d)
   (putword draw_record byte (u64 40) n)
${windowed ? `   (if (lt op (u64 4)) (block
    (assign sent (host window_io))
    (require (eq sent (u64 1)) 31)) (block))` : `   (assign sent (host console_write))
   (require (eq sent (u64 2608)) 31)`}
   (return (u64 0))))
 (fn title_emit_label (params (corner u64) (far u64) (ink u64) (kind u64)) (locals (i u64) (n u64) (r u64)) (returns u64)
  (block
   (assign n (udiv kind (u64 4)))
   (require (not (lt (u64 2560) n)) 22)
   (assign i (u64 0))
   (while 2560 (lt i n) (block
    (put draw_record byte (add (u64 48) i) (get tx_buf byte i))
    (assign i (add i (u64 1)))))
   (assign r (call title_record (u64 1) corner far ink kind n))
   (return r)))
 (fn title_emit_fill (params (x u64) (y u64) (right u64) (low u64) (paint u64)) (locals (r u64)) (returns u64)
  (block
   (putword draw_record byte (u64 48) paint)
   (assign r (call title_record (u64 2) x y right low (u64 0)))
   (return r)))
 (fn title_emit_frame (params (x u64) (y u64) (wide u64) (high u64) (colour u64)) (locals (r u64)) (returns u64)
  (block
   (putword draw_record byte (u64 48) colour)
${windowed ? `   (assign r (call title_record (u64 2) x y (add x wide) (add y (u64 2)) (u64 0)))
   (assign r (call title_record (u64 2) x (sub (add y high) (u64 2)) (add x wide) (add y high) (u64 0)))
   (assign r (call title_record (u64 2) x y (add x (u64 2)) (add y high) (u64 0)))
   (assign r (call title_record (u64 2) (sub (add x wide) (u64 2)) y (add x wide) (add y high) (u64 0)))` : `   (assign r (call title_record (u64 3) x y wide high (u64 0)))`}
   (return r)))
 (fn title_emit_setting (params (which u64) (value u64)) (locals (r u64)) (returns u64)
  (block
${loop ? "   (put title_settings v which value)\n" : ""}
   (assign r (call title_record (u64 4) which value (u64 0) (u64 0) (u64 0)))
   (return r)))
 (fn title_emit_ask (params (what u64) (value u64)) (locals (r u64)) (returns u64)
  (block
   (assign r (call title_record (u64 5) what value (u64 0) (u64 0) (u64 0)))
   (return (u64 0))))
${main}
`;
if (!source.endsWith(")\n")) throw Error("module ending changed");
source = source.slice(0, -2) + support + ")\n";
fs.mkdirSync(path.dirname(output), {recursive: true});
fs.writeFileSync(output, source);
console.log(`wrote ${output}: ${Buffer.byteLength(source)} bytes`);
