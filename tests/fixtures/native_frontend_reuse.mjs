// Compare every request on one long-lived Mosaic-built WebAssembly frontend
// with the same request in a fresh Native process, including after a halt.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {calimaStage} from "../../tools/calima-native-web.mjs";

export function compareFrontend(name, executable) {
  const web = calimaStage(name);
  function run(input) {
    const native = spawnSync(executable, [], {input, windowsHide: true});
    if (native.error) throw native.error;
    const actual = web.run(Buffer.from(input));
    const label = name + " request " + ++run.requests;
    assert.equal(actual.halt, native.status, label);
    assert.deepEqual(Buffer.from(actual.output), native.stdout, label);
    return native;
  }
  run.requests = 0;
  return run;
}
