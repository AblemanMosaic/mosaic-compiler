// One Haskell line expands past 16 KiB of Calima at the profile nesting limit.
import P from "../../polyglot/profiles/core.cjs";

const identity = P.parse("function example(x: i32) -> i32:\n    effects none\n    return x", "Calima");
let body = "x";
for (let i = 0; i < 7; i++) body = "(if True then " + body + " else " + body + ")";
for (let i = 0; i < 7; i++) body = "(if True then " + body + " else x)";
body = "(if (x >= (0)) then " + body + " else (mosaic_neg x))";
export const expandedHaskell = P.project(identity, "Haskell").slice(0, -1) + body;
export const unknownHaskell = expandedHaskell.replace(/x\)\)$/, "missing))");

// Keep identifiers beginning with lowercase Boolean spellings distinct
// from the capitalized literals, including inside a Boolean equality.
export const booleanBranch = [
  "function select_min(true_value: i32, false1: i32) -> i32:",
  "    effects none",
  "    if (not false) and ((true_value < false1) == true):",
  "        return true_value",
  "    else:",
  "        return false1",
].join("\n");
export const booleanInputs = [["-2147483648","0"], ["5","-7"], ["2147483647","2147483647"]];
