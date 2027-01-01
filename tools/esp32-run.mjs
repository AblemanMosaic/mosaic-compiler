// Give input to an esp32 or pico2 program that runs on a connected board, and take its answer.
//   node tools/esp32-run.mjs --port COM5|/dev/ttyUSB0 [--input FILE] [--seconds N]
// The program must be running on the board already (ESP32-TARGET.md and PICO2-TARGET.md say how to load
// it into RAM).
// This opens the port at 115200 baud without moving the lines that reset the board. The output bytes
// go to standard output; the exit status is the halt code, or 2 when no answer comes.
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { request, answer } from "./esp32-serial.mjs";

const args = process.argv.slice(2), opt = {};
for (let i = 0; i < args.length; i += 2) opt[args[i]] = args[i + 1];
const port = opt["--port"], seconds = Number(opt["--seconds"] ?? 60);
const windows = process.platform === "win32";
if (!port || args.length % 2 || Object.keys(opt).some(k => !["--port", "--input", "--seconds"].includes(k)) || !(seconds > 0) ||
    !(windows ? /^COM\d{1,3}$/i : /^\/dev\/[\w./-]+$/).test(port)) {
  console.error("usage: node tools/esp32-run.mjs --port COM5|/dev/ttyUSB0 [--input FILE] [--seconds N]");
  process.exit(2);
}
const frame = request(opt["--input"] ? fs.readFileSync(opt["--input"]) : Buffer.alloc(0));
let got = Buffer.alloc(0), stop = () => {};
const end = (status, message) => { if (message) console.error("esp32-run: " + message); process.exitCode = status; clearTimeout(timer); stop(); };
const take = chunk => {
  got = Buffer.concat([got, chunk]);
  let a;
  try { a = answer(got); } catch (e) { return end(2, e.message); }
  if (!a) return;
  process.stdout.write(a.out);
  end(a.status, a.status ? `the program ended with status ${a.status}` : "");
};
const timer = setTimeout(() => end(2, `no answer on ${port} in ${seconds} s (${got.length} bytes came)`), seconds * 1000);

if (windows) {
  // .NET's serial port, in PowerShell: the request comes as base64, the bytes received go out as hex
  const script = `$ErrorActionPreference = 'Stop'
$p = New-Object System.IO.Ports.SerialPort '${port}',115200,'None',8,'One'
$p.DtrEnable = $false; $p.RtsEnable = $false; $p.ReadBufferSize = 1048576; $p.Open()
$b = [Convert]::FromBase64String([Console]::In.ReadLine()); $p.Write($b, 0, $b.Length)
while ($true) { $n = $p.BytesToRead; if ($n -gt 0) { $r = New-Object byte[] $n; $n = $p.Read($r, 0, $n)
[Console]::Out.WriteLine([BitConverter]::ToString($r, 0, $n).Replace('-', '')); [Console]::Out.Flush() } else { Start-Sleep -Milliseconds 5 } }`;
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
  let rest = "", finished = false;
  child.stdout.on("data", d => { const lines = (rest + d).split(/\r?\n/); rest = lines.pop(); for (const l of lines) if (l && !finished) take(Buffer.from(l, "hex")); });
  child.stderr.on("data", d => process.stderr.write(d));
  child.on("exit", () => { if (!finished) end(2, `cannot use ${port}`); });
  stop = () => { finished = true; child.kill(); };
  child.stdin.end(frame.toString("base64") + "\n");
} else {
  const set = spawnSync("stty", ["-F", port, "115200", "raw", "-echo", "-hupcl", "clocal"], { encoding: "utf8" });
  if (set.status !== 0) end(2, (set.stderr || "stty failed").trim());
  else {
    const fd = fs.openSync(port, fs.constants.O_RDWR | fs.constants.O_NOCTTY), buffer = Buffer.alloc(65536);
    let finished = false;
    const more = () => fs.read(fd, buffer, 0, buffer.length, null, (e, n) => {
      if (finished) return;
      if (e) return end(2, e.message);
      if (n) take(Buffer.from(buffer.subarray(0, n)));
      if (!finished) setTimeout(more, n ? 0 : 5);
    });
    stop = () => { finished = true; process.exit(process.exitCode); };
    fs.writeSync(fd, frame);
    more();
  }
}
