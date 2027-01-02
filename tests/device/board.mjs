// Repeats on a connected ESP32 or Pico 2 what the same programs did on x86-64, and writes result.txt.
//   node board.mjs --port COM5|/dev/ttyUSB0 [--esptool COMMAND] [--only NAME,NAME] [--seconds N]
// Made by tools/device-kit.mjs of the Mosaic Compiler; DEVICE-CHECK.md there explains it. Every image lies in
// the chip's RAM; nothing here writes flash memory. ESP32: with --esptool, for example --esptool esptool,
// this loads each image itself (COMMAND --chip esp32 --port PORT --no-stub load-ram IMAGE); otherwise, and on
// the Pico 2, it says what to load and waits for Enter. Exit status 0: every answer was the same.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline/promises";
import {spawn, spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {request, answer} from "./esp32-serial.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2), opt = {}, windows = process.platform === "win32";
for (let i = 0; i < args.length; i += 2) opt[args[i]] = args[i + 1];
const port = opt["--port"], seconds = Number(opt["--seconds"] ?? 30), sha = b => crypto.createHash("sha256").update(b).digest("hex");
if (!port || args.length % 2 || Object.keys(opt).some(k => !["--port", "--esptool", "--only", "--seconds"].includes(k)) || !(seconds > 0) || !(windows ? /^COM\d{1,3}$/i : /^\/dev\/[\w./-]+$/).test(port)) {
  console.error("usage: node board.mjs --port COM5|/dev/ttyUSB0 [--esptool COMMAND] [--only NAME,NAME] [--seconds N]"); process.exit(2);
}
const sums = fs.readFileSync(path.join(here, "SHA256SUMS"), "utf8");
for (const l of sums.trimEnd().split("\n")) { const [want, f] = l.split("  "); if (!fs.existsSync(path.join(here, f)) || sha(fs.readFileSync(path.join(here, f))) !== want) { console.error(`the kit is not complete here (${f}): copy it again`); process.exit(2); } }
const {target, images} = JSON.parse(fs.readFileSync(path.join(here, "cases.json"), "utf8")), only = opt["--only"]?.split(",");
if (only?.some(n => !images.some(i => i.name === n))) { console.error("the images are: " + images.map(i => i.name).join(" ")); process.exit(2); }
if (opt["--esptool"] && target !== "esp32") { console.error("--esptool is for the esp32 target"); process.exit(2); }
const record = path.join(here, "result.txt"); fs.writeFileSync(record, "");
const say = m => { console.log(m); fs.appendFileSync(record, m + "\n"); };

// the port at 115200 baud, without moving the lines that reset a board
function open() {
  let got = Buffer.alloc(0), wake = () => {}, broken = null, closed = false;
  const take = b => { got = Buffer.concat([got, b]); wake(); }, fail = m => { if (!closed) { broken ??= m; wake(); } };
  let send, close;
  if (windows) {
    // .NET's serial port, in PowerShell: requests come as lines of base64, the bytes received go out as hex
    const script = `$ErrorActionPreference = 'Stop'
$p = New-Object System.IO.Ports.SerialPort '${port}',115200,'None',8,'One'
$p.DtrEnable = $false; $p.RtsEnable = $false; $p.ReadBufferSize = 1048576; $p.Open()
$r = New-Object System.IO.StreamReader ([Console]::OpenStandardInput()); $next = $r.ReadLineAsync()
while ($true) {
if ($next.IsCompleted) { if ($null -eq $next.Result) { break }; $b = [Convert]::FromBase64String($next.Result); $p.Write($b, 0, $b.Length); $next = $r.ReadLineAsync() }
$n = $p.BytesToRead; if ($n -gt 0) { $a = New-Object byte[] $n; $n = $p.Read($a, 0, $n)
[Console]::Out.WriteLine([BitConverter]::ToString($a, 0, $n).Replace('-', '')); [Console]::Out.Flush() } else { Start-Sleep -Milliseconds 2 } }
$p.Close()`;
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {windowsHide: true}); let rest = "", errors = "";
    child.stdout.on("data", d => { const lines = (rest + d).split(/\r?\n/); rest = lines.pop(); for (const l of lines) if (l) take(Buffer.from(l, "hex")); });
    child.stderr.on("data", d => { errors += d; }); child.stdin.on("error", () => {}); child.on("exit", () => fail(`cannot use ${port}: ${errors.trim().split("\n")[0]}`));
    send = b => child.stdin.write(b.toString("base64") + "\n"); close = () => child.exitCode !== null ? null : new Promise(done => { child.on("exit", done); child.stdin.end(); });
  } else {
    const set = spawnSync("stty", ["-F", port, "115200", "raw", "-echo", "-hupcl", "clocal"], {encoding: "utf8"});
    if (set.status !== 0) throw new Error((set.stderr || "stty failed").trim());
    const fd = fs.openSync(port, fs.constants.O_RDWR | fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK), buffer = Buffer.alloc(65536);
    const more = () => { if (closed) return; let n = 0; try { n = fs.readSync(fd, buffer, 0, buffer.length, null); } catch (e) { if (e.code !== "EAGAIN") return fail(e.message); } if (n) take(Buffer.from(buffer.subarray(0, n))); setTimeout(more, n ? 0 : 2); };
    send = async b => { for (let at = 0; at < b.length;) { try { at += fs.writeSync(fd, b, at); } catch (e) { if (e.code !== "EAGAIN") throw e; await new Promise(r => setTimeout(r, 2)); } } }; close = async () => fs.closeSync(fd); more();
  }
  // one request and its answer; what comes before the answer is the board's start message or noise
  const ask = async frame => {
    got = Buffer.alloc(0); await send(frame); const end = Date.now() + 1000 * seconds;
    for (;;) {
      if (broken) throw new Error(broken);
      const a = answer(got); if (a) return a;
      const left = end - Date.now(); if (left <= 0) throw new Error(`no answer in ${seconds} s (${got.length} bytes came)`);
      await new Promise(done => { const t = setTimeout(done, left); wake = () => { clearTimeout(t); done(); }; });
    }
  };
  return {ask, close: async () => { closed = true; await close(); }};
}

say("MOSAIC DEVICE CHECK 1"); say("kit " + sha(sums)); for (const l of fs.readFileSync(path.join(here, "KIT"), "utf8").trimEnd().split("\n")) say(l);
say(`device ${target === "esp32" ? "an ESP32" : "a Raspberry Pi Pico 2"} on a serial port, from ${process.platform} ${process.arch}`);
let runs = 0, bad = 0, done = 0; const fail = m => { if (++bad <= 20) say("FAIL " + m); }, none = Buffer.alloc(0);
const keys = opt["--esptool"] ? null : readline.createInterface({input: process.stdin, output: process.stdout}), lines = keys?.[Symbol.asyncIterator]();
for (const image of images) {
  if (only && !only.includes(image.name)) continue;
  done++; const file = path.join(here, image.file);
  if (opt["--esptool"]) {
    const command = opt["--esptool"].split(" "), r = spawnSync(command[0], [...command.slice(1), "--chip", "esp32", "--port", port, "--no-stub", "load-ram", file], {encoding: "utf8", windowsHide: true});
    if (r.status !== 0) { fail(`${image.name}: esptool: ${(r.error?.message ?? r.stderr + r.stdout).trim().split("\n").pop()}`); continue; }
  } else {
    console.log(target === "esp32" ? `\nLoad ${file} into RAM: esptool --chip esp32 --port ${port} --no-stub load-ram ${file}` : `\nHold BOOTSEL while you connect the board's USB cable, then copy ${file} to its drive.`);
    console.log("Press Enter when it is loaded."); if ((await lines.next()).done) { fail(`${image.name}: not loaded`); break; }
  }
  let board;
  try {
    board = open();
    const damaged = request(Buffer.from([1, 2, 3])); damaged[13] ^= 4; let at = 0;
    const list = [...image.runs.map(([i, status, o]) => [request(Buffer.from(i, "base64")), status, Buffer.from(o, "base64")])];
    list.splice(1, 0, [damaged, 1, none], [request(Buffer.alloc(image.input + 1, 7)), 2, none]); list.push(list[0]);
    for (const [frame, status, want] of list) { const a = await board.ask(frame); runs++; if (a.status !== status || !a.out.equals(want)) fail(`${image.name}, request ${at}: status ${a.status} and ${a.out.length} bytes, not ${status} and ${want.length}, or other bytes`); at++; }
    say(`${image.name}: ${at} requests`);
  } catch (e) { fail(`${image.name}: ${e.message}`); }
  await board?.close();
}
keys?.close();
say(`images ${done} of ${images.length}`);
say(bad ? `RESULT FAIL ${bad} failures in ${runs} requests` : done === images.length ? `RESULT PASS ${runs} requests` : `RESULT PARTIAL ${runs} requests`);
console.log("The record is in " + record); process.exit(bad || !done ? 1 : 0);
