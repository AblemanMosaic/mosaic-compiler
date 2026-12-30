// Two comparison operands, Boolean equality, then 46 negations. The
// deepest path contains 48 operators. Both branches have defined inputs.
const compare = n => "function compare(x: i32, y: i32) -> i32:\n" +
  "    effects none\n    if " + "not (".repeat(n) + "(x > 0) == (y > 0)" + ")".repeat(n) +
  ":\n        return 1\n    else:\n        return 0\n";
export const booleanEquality = compare(0);
export const deepEquality = compare(46);
