// Bounded source frontends shared by the CLI and the source-location tool.
import path from "node:path";
import * as Calima from "../calima/calima.mjs";
import {readC} from "../polyglot/cread.mjs";
import {lowerWithLocations} from "../polyglot/lower.mjs";
import {compileProfile} from "../polyglot/profiles/compile.mjs";
import {compileScheme} from "../polyglot/scheme/compile.mjs";
import {compileBasic} from "../polyglot/basic/compile.mjs";
import {compileForth} from "../polyglot/forth/compile.mjs";
import {compileCobol} from "../polyglot/cobol/compile.mjs";

export const EXTENSIONS = Object.freeze({
  ".hlir": "Tessera", ".calima": "Calima", ".c": "C", ".go": "Go",
  ".py": "Python", ".rs": "Rust", ".hs": "Haskell", ".scm": "Scheme",
  ".bas": "BASIC", ".forth": "Forth", ".cob": "COBOL",
});
export const LANGUAGES = Object.freeze(["Tessera", "Calima", "C", "Go", "Python", "Rust", "Haskell", "Scheme", "BASIC", "Forth", "COBOL"]);

export function languageFor(file, explicit) {
  if (explicit) {
    const language = LANGUAGES.find(name => name.toLowerCase() === explicit.toLowerCase());
    if (!language) throw new RangeError("unknown language " + explicit);
    return language;
  }
  const language = EXTENSIONS[path.extname(file).toLowerCase()];
  if (!language) throw new RangeError("unknown source extension; pass --language " + LANGUAGES.join("|"));
  return language;
}

export function compileFrontend(source, language) {
  if (language === "Tessera") return {tessera: source, lineMap: [], spans: []};
  if (language === "Calima") {
    const ast = Calima.parse(source);
    return {ast, ...Calima.toTesseraWithMap(ast), spans: []};
  }
  if (language === "C") {
    const mcir = readC(source);
    return {mcir, ...lowerWithLocations(mcir), lineMap: []};
  }
  if (["Go", "Python", "Rust", "Haskell"].includes(language))
    return {...compileProfile(source, language), spans: []};
  if (language === "Scheme") return {...compileScheme(source), spans: []};
  if (language === "BASIC") return {...compileBasic(source), spans: []};
  if (language === "Forth") return {...compileForth(source), spans: []};
  if (language === "COBOL") return {...compileCobol(source), spans: []};
  throw new RangeError("unknown language " + language);
}

// The Tessera offset of a map2 form or refusal back to a source-language unit.
export function originAt(compiled, offset) {
  if (compiled.spans.length) {
    return compiled.spans.filter(s => s.start <= offset && offset < s.end)
      .reduce((best, s) => !best || s.end - s.start < best.end - best.start ? s : best, null);
  }
  const line = compiled.tessera.slice(0, offset).split("\n").length;
  const anchor = compiled.lineMap.find(a => a.generatedLine === line);
  return anchor ? {...anchor, precision: "semantic-unit"} : null;
}
