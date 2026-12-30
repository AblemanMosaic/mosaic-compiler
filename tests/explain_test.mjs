// explain_test: checks tools/explain.mjs against a compiler.
//
//   node tests/explain_test.mjs [COMPILER.exe] [WORK_DIR]
//
// Writes small broken sources (one or more for each refusal category) and one good program to
// WORK_DIR, runs the tool on each with --json, and checks the category, the line and the column.
// In a case text the character ~ marks the place the compiler must report; it is taken out
// before the source is written, and the expected line and column are counted from it here, not
// by the tool. Without COMPILER the tool's own default is used (build/mosaic-compiler.exe, else
// the compiler inside Node). WORK_DIR defaults to ../_work/explain/test-tmp when ../_work/explain exists, else
// a folder under the system temp directory. Files are overwritten, never deleted.
// Prints RESULT PASS n checks and exits 0, or RESULT FAIL and exits 1.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TOOL = path.join(ROOT, "tools", "explain.mjs");
const compiler = process.argv[2] ? (process.argv[2] === "node" ? "node" : path.resolve(process.argv[2])) : null;
const scratch = path.join(path.dirname(ROOT), "_work", "explain");
const work = process.argv[3] ? path.resolve(process.argv[3])
  : fs.existsSync(scratch) ? path.join(scratch, "test-tmp") : path.join(os.tmpdir(), "mosaic-explain-test");
fs.mkdirSync(work, { recursive: true });

const HEAD = "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8)\n";
const main = (body, locals = "(x u64)") => ` (fn main (params) (locals ${locals}) (returns u64)\n  (block\n${body}\n   (return (u64 0)))))\n`;
const plain = main("   (assign x (u64 1))");
// r009: two arenas, a data form, and a function f that takes a region
const REGIONS = HEAD + " (arena ba 8 (bytes))\n (arena ra 4 (record (x u64) (k u8)))\n (data da (hex 0001020304050607))\n";
// r009: record arenas with an array field, two of one shape and one of another
const RECORDS = HEAD + " (arena ba 8 (bytes))\n (arena ra 4 (record (x u64) (m i64 3)))\n (arena rb 4 (record (x u64) (m i64 3)))\n (arena rc 4 (record (x u64) (m i64 4)))\n (data da (hex 0001020304050607))\n";
const taker = (params, statement, result = "v") => ` (fn f (params ${params}) (locals (v u64)) (returns u64)\n  (block\n   ${statement}\n   (return ${result})))\n`;

// r009: a platform module with arenas a b c e f, a data form d, and one bind written by the case
const BINDS = (bind) => "(module t (profile sh2) (entry main)\n (fuel 1000) (effects platform) (input 8) (output 8)\n " + bind +
  "\n (data d (bytes \"x\"))\n (arena a 8 (bytes))\n (arena b 8 (bytes))\n (arena c 2 (record (v u64)))\n (arena e 8 (bytes))\n (arena f 8 (bytes))\n" + plain;

// name, category, source with ~ at the expected offset, a text one of the hints must contain
const CASES = [
  ["c10_second_form", 10, HEAD + plain + "~(module u)\n", "after the module"],
  ["c10_len_of_arena", 10, HEAD + " (arena a 4 (record (v u64)))\n" + main("   (assign x ~(len a))"), "(cap a)"],
  ["c10_empty_record", 10, HEAD + " (arena a 4 ~(record))\n" + plain, "at least one"],
  ["c12_extra_close", 12, HEAD + plain + "~)\n", "one ) too many"],
  ["c12_upper_case", 12, HEAD + main("   (assign x (u64 1))\n   (assign ~Xy (u64 2))"), "\"X\""],
  ["c12_dash_in_word", 12, HEAD + main("   (assign x (add x ~my-var))"), "\"-\""],
  ["c12_not_ascii", 12, HEAD + main("   (assign x (u64 1)) ; caf~\xe9"), "0xe9"],
  ["c12_unclosed", 12, HEAD + " (fn main (params) (locals (x u64)) (returns u64)\n  (block\n   (return (u64 0)))~\n", "2 closing"],
  ["c12_quote", 12, HEAD + main("   (assign x ~\"a\")"), "quote"],
  ["c13_reserved_local", 13, HEAD + main("   (assign x (u64 1))", "(x u64) (~while u64)"), "reserved word"],
  ["c13_reserved_fn", 13, HEAD + " (fn ~add (params) (locals) (returns u64)\n  (block (return (u64 0))))\n" + plain, "reserved word"],
  ["c13_reserved_i32", 13, HEAD + main("   (assign x (u64 1))", "(x u64) (~i32 u64)"), "reserved word"],
  ["c13_number_as_name", 13, HEAD + " (arena ~9 4 (record (v u64)))\n" + plain, "does not start with a letter"],
  ["c14_variable", 14, HEAD + main("   (assign x (add ~y (u64 1)))"), "variables x"],
  ["c14_arena", 14, HEAD + main("   (assign x (cast u64 (get ~nowhere byte (u64 0))))"), "is not an arena"],
  ["c14_field", 14, HEAD + " (arena a 4 (record (v u64)))\n" + main("   (assign x (get a ~w (u64 0)))"), "Its fields: v"],
  ["c14_function", 14, HEAD + main("   (assign x (call ~helper))"), "is not a function"],
  ["c14_entry", 14, "(module t (profile sh2) (entry ~main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8)\n (fn other (params) (locals) (returns u64)\n  (block (return (u64 0)))))\n", "Functions defined: other"],
  ["c14_crlf", 14, (HEAD + main("   (assign x (add ~y (u64 1)))")).replace(/\n/g, "\r\n"), "variables x"],
  ["c15_mixed_operands", 15, HEAD + main("   (assign x ~(add (u64 1) (f64 1.5)))"), "differ in type"],
  ["c15_assign_float", 15, HEAD + main("   (assign x (f64 ~1.5))"), "which is u64"],
  ["c15_condition", 15, HEAD + main("   (if (u64 ~1) (block) (block))"), "bool"],
  ["c15_unknown_type", 15, HEAD + main("   (assign x (u64 1))", "(x u64) (~y u16)"), "\"u16\" is not a type"],
  ["c15_unsigned_sdiv", 15, HEAD + main("   (assign x ~(sdiv x x))"), "of a type sdiv does not take"],
  ["c15_put_input", 15, HEAD + main("   ~(put input byte (u64 0) (u8 1))"), "input cannot be written"],
  ["c16_assign_parts", 16, HEAD + main("   ~(assign x (u64 1) (u64 2))"), "takes 3 parts"],
  ["c16_if_without_else", 16, HEAD + main("   ~(if (eq x (u64 1)) (block))"), "takes 4 parts"],
  ["c16_operator_parts", 16, HEAD + main("   (assign x ~(add (u64 1)))"), "this one has 2"],
  ["c16_call_arguments", 16, HEAD + " (fn helper (params (a u64)) (locals) (returns u64)\n  (block (return a)))\n" + main("   (assign x ~(call helper))"), "1 parameter(s)"],
  ["c16_missing_fuel", 16, "(module t (profile sh2) (entry main)\n ~(effects bounded_stream) (input 8) (output 8)\n" + plain, "(fuel ...) was expected"],
  ["c16_effects_word", 16, "(module t (profile sh2) (entry main)\n (fuel 1000) ~(effects other) (input 8) (output 8)\n" + plain, "bounded_stream or platform"],
  ["c16_bare_statement", 16, HEAD + main("   ~x"), "bare word"],
  ["c16_arena_after_fn", 16, HEAD + plain.replace(/\)\n$/, "\n ~(arena a 4 (record (v u64))))\n"), "above the first"],
  ["c17_leading_zero", 17, HEAD + main("   (assign x (u64 ~007))"), "leading zero"],
  ["c17_above_u8", 17, HEAD + main("   (assign x (cast u64 (u8 ~256)))"), "maximum of u8"],
  ["c17_float_shape", 17, HEAD + main("   (assign x (ftoi (f64 ~1.2.3)))"), "not an f64 literal"],
  ["c17_signed", 17, HEAD + main("   (assign x (u64 ~-1))"), "no sign"],
  ["c17_i32_range", 17, HEAD + main("   (assign y (i32 ~-2147483649))", "(x u64) (y i32)"), "below the minimum of i32"],
  ["c17_i32_above", 17, HEAD + main("   (assign y (i32 ~2147483648))", "(x u64) (y i32)"), "maximum of i32"],
  ["c17_require_code", 17, HEAD + main("   (require (eq x (u64 0)) ~5)"), "12..31"],
  ["c17_digit_first_name", 17, HEAD + " (arena ~9a 4 (record (v u64)))\n" + plain, "read as a number"],
  ["c17_arena_size", 17, HEAD + " (arena a ~3600001 (record (v u64)))\n" + plain, "3,600,000"],
  ["c18_fuel_base_profile", 18, "(module t (entry main)\n (fuel ~6000000) (effects bounded_stream) (input 8) (output 8)\n" + plain, "(profile sh2)"],
  ["c18_thirteen_params", 18, HEAD + " (fn helper ~(params (a u64) (b u64) (c u64) (d u64) (e u64) (f u64) (g u64) (h u64) (i u64) (j u64) (k u64) (l u64) (m u64)) (locals) (returns u64)\n  (block (return a)))\n" + plain, "the limit is 12"],
  ["c18_zero_input", 18, "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input ~0) (output 8)\n" + plain, "size of 0"],
  ["c19_local_twice", 19, HEAD + main("   (assign x (u64 1))", "(x u64) (~x u64)"), "line 3, column 29"],
  ["c19_define_twice", 19, HEAD + " (define k (u64 1))\n (define ~k (u64 2))\n" + main("   (assign x k)"), "line 3, column 10"],
  ["c19_arena_twice", 19, HEAD + " (arena a 4 (record (v u64)))\n (arena a ~4 (record (v u64)))\n" + plain, "\"a\" is declared twice"],
  ["c20_unknown_operator", 20, HEAD + main("   (assign x ~(fsinh (f64 1.0)))"), "\"fsin\""],
  ["c20_unknown_statement", 20, HEAD + main("   ~(launch x)"), "is not a statement"],
  ["c20_bare_block", 20, HEAD + main("   ~(block (assign x (u64 1)))"), "cannot stand alone"],
  ["c20_host_sealed", 20, HEAD + main("   ~(host emit x)"), "(effects platform)"],
  ["c21_no_return", 21, HEAD + " (fn main (params) (locals (x u64)) (returns u64)\n  ~(block\n   (assign x (u64 1)))))\n", "not (return ...)"],
  ["c21_empty_body", 21, HEAD + " (fn main (params) (locals) (returns u64)\n  ~(block)))\n", "is empty"],
  ["c21_wasm_base_profile", 21, "(target wasm)\n~(module t (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8)\n" + plain, "needs (profile sh2)"],
  ["c18_bind_five_reads", 18, BINDS("(bind x (class sink) (params) ~(reads a b c e f))"), "at most 4"],
  ["c18_bind_five_writes", 18, BINDS("(bind x (class source) (params) (returns u64) ~(writes a b c e f))"), "names 5 regions"],
  ["c19_bind_region_twice", 19, BINDS("(bind x (class sink) (params) (reads a b ~a))"), "stands twice in (reads ...)"],
  ["c15_bind_writes_data", 15, BINDS("(bind x (class source) (params) (returns u64) (writes a ~d))"), "read-only"],
  ["c15_bind_reads_input", 15, BINDS("(bind x (class sink) (params) (reads a ~input))"), "cannot name input"],
  ["c15_bind_sink_writes", 15, BINDS("~(bind x (class sink) (params) (writes a b))"), "A sink takes values"],
  ["c15_bind_writes_f64", 15, BINDS("~(bind x (class source) (params) (returns f64) (writes a b))"), "returns u64"],
  ["c14_bind_unknown_region", 14, BINDS("(bind x (class sink) (params) (reads a ~zz))"), "not a region a bind can name"],
  ["c16_bind_empty_reads", 16, BINDS("~(bind x (class sink) (params) (reads))"), "names no region"],
  ["c16_bind_parts_order", 16, BINDS("~(bind x (class source) (params) (returns u64) (writes a b) (reads c e))"), "in this order"],
  ["c16_bind_form_in_reads", 16, BINDS("(bind x (class sink) (params) (reads a ~(b)))"), "region names"],
  ["c21_platform_no_bind", 21, "~(module t (profile sh2) (entry main)\n (fuel 1000) (effects platform) (input 8) (output 8)\n" + plain, "(bind ...)"],
  // r008: the counted loop, require codes by name, the f64 spelling
  ["c10_for_variable_form", 10, HEAD + main("   ~(for 8 (u64 0) (u64 0) x (block))"), "must be a plain name"],
  ["c12_point_first", 12, HEAD + main("   (assign y (f64 ~.5))", "(x u64) (y f64)"), "starts with a point"],
  ["c13_reserved_for", 13, HEAD + main("   (assign x (u64 1))", "(x u64) (~for u64)"), "reserved word"],
  ["c13_reserved_for_fn", 13, HEAD + " (fn ~for (params) (locals) (returns u64)\n  (block (return (u64 0))))\n" + plain, "reserved word"],
  ["c14_for_variable", 14, HEAD + main("   (for 8 ~q (u64 0) x (block))"), "declare it, (locals (q u64))"],
  ["c14_for_define_variable", 14, HEAD + " (define top (u64 7))\n" + main("   (for 8 ~top (u64 0) x (block))"), "\"top\" is a define"],
  ["c14_require_name_unknown", 14, HEAD + " (define too_long (u64 12))\n" + main("   (require (eq x (u64 0)) ~too_lng)"), "No define has this name"],
  ["c14_require_name_misspelt", 14, HEAD + " (define too_long (u64 12))\n" + main("   (require (eq x (u64 0)) ~too_lng)"), "misspelling of \"too_long\""],
  ["c14_require_name_local", 14, HEAD + main("   (require (eq x (u64 0)) ~x)"), "only defines are looked up"],
  ["c15_for_variable_type", 15, HEAD + main("   ~(for 8 y false true (block))", "(x u64) (y bool)"), "loop variable y of this (for ...) is bool"],
  ["c15_for_variable_f64", 15, HEAD + main("   ~(for 8 y (f64 0) (f64 3) (block))", "(x u64) (y f64)"), "loop variable y of this (for ...) is f64"],
  ["c15_for_from_type_i32", 15, HEAD + main("   (for 8 y (u64 ~0) (i32 3) (block))", "(x u64) (y i32)"), "FROM is not of type i32"],
  ["c15_for_to_type_u8", 15, HEAD + main("   (for 8 y (u8 0) (u64 ~3) (block))", "(x u64) (y u8)"), "TO is not of type u8"],
  ["c17_depth_zero", 17, "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8) (depth ~0)\n" + plain, "(depth 0) is refused"],
  ["c17_depth_large", 17, "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8) (depth ~501)\n" + plain, "N is at most 500"],
  ["c17_depth_name", 17, "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8) (depth ~deep)\n" + plain, "a define cannot be the bound"],
  ["c17_depth_signed", 17, "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8) (depth ~-1)\n" + plain, "with no sign"],
  ["c17_depth_fraction", 17, "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8) (depth ~1.5)\n" + plain, "not a plain decimal integer"],
  ["c17_depth_form", 17, "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8) ~(depth (u64 5))\n" + plain, "not a form: write (depth 100)"],
  ["c16_depth_parts", 16, "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8) ~(depth 5 6)\n" + plain, "takes 2 parts"],
  ["c16_depth_twice", 16, "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) (output 8) (depth 5) ~(depth 5)\n" + plain, "This is a second one"],
  ["c16_depth_after_arena", 16, HEAD + " (arena a 4 (record (v u64)))\n ~(depth 5)\n" + plain, "Move this one there"],
  ["c16_depth_before_output", 16, "(module t (profile sh2) (entry main)\n (fuel 1000) (effects bounded_stream) (input 8) ~(depth 5) (output 8)\n" + plain, "it cannot come earlier in the header"],
  ["c16_depth_after_fn", 16, HEAD + plain.replace(/\)\n$/, "\n ~(depth 5))\n"), "directly after (output N)"],
  ["c20_depth_statement", 20, HEAD + main("   ~(depth 5)"), "cannot stand inside a function"],
  // r009: region parameters
  ["c15_region_write_read", 15, REGIONS + taker("(p (bytes read))", "(put ~p byte (u64 0) (u8 1))") + main("   (assign x (call f ba))"), "nothing is written through it"],
  ["c15_region_read_only_passed", 15, REGIONS + taker("(p (bytes))", "(put p byte (u64 0) (u8 1))") + main("   (assign x (call f ~input))"), "what is only read cannot be passed"],
  ["c15_region_data_passed", 15, REGIONS + taker("(p (bytes))", "(put p byte (u64 0) (u8 1))") + main("   (assign x (call f ~da))"), "a data form, which is only read"],
  ["c15_region_field_order", 15, REGIONS + taker("(t (record (k u8) (x u64)))", "(put t x (u64 0) (u64 1))") + main("   (assign x (call f ~ra))"), "in the same order"],
  ["c15_region_record_as_bytes", 15, REGIONS + taker("(p (bytes read))", "(assign v (getword p byte (u64 0)))") + main("   (assign x (call f ~ra))"), "is not a byte region"],
  ["c15_region_bytes_as_record", 15, REGIONS + taker("(t (record (x u64) (k u8)))", "(put t x (u64 0) (u64 1))") + main("   (assign x (call f ~ba))"), "a record shape takes a record arena"],
  ["c15_region_returned", 15, REGIONS + taker("(p (bytes))", "(assign v (u64 1))", "~p") + main("   (assign x (call f ba))"), "not a value"],
  ["c15_region_assigned", 15, REGIONS + taker("(p (bytes))", "(assign v ~p)") + main("   (assign x (call f ba))"), "It cannot be assigned"],
  ["c15_region_len", 15, REGIONS + taker("(p (bytes read))", "(assign v (len ~p))") + main("   (assign x (call f input))"), "Pass the count as a u64 parameter"],
  ["c15_region_cap_read", 15, REGIONS + taker("(p (bytes read))", "(assign v (cap ~p))") + main("   (assign x (call f ba))"), "(len input) and not its cap"],
  ["c15_region_local_shape", 15, REGIONS + " (fn f (params) (locals (~p (bytes))) (returns u64)\n  (block (return (u64 0))))\n" + plain, "stands only as the type of a parameter"],
  ["c14_region_unknown", 14, REGIONS + taker("(p (bytes read))", "(assign v (getword p byte (u64 0)))") + main("   (assign x (call f ~nowhere))"), "must be the name of a region"],
  ["c14_region_field", 14, REGIONS + taker("(t (record (x u64) (k u8)))", "(assign v (get t ~y (u64 0)))") + main("   (assign x (call f ra))"), "Its fields: x, k"],
  ["c16_region_shape", 16, REGIONS + taker("(p ~(bytes write))", "(assign v (u64 1))") + main("   (assign x (call f ba))"), "(bytes write) here is none of them"],
  // r009: array fields, geta, puta and copy
  ["c13_reserved_copy", 13, HEAD + main("   (assign x (u64 1))", "(x u64) (~copy u64)"), "reserved word"],
  ["c13_reserved_geta", 13, HEAD + " (fn ~geta (params) (locals) (returns u64)\n  (block (return (u64 0))))\n" + plain, "reserved word"],
  ["c15_get_array_field", 15, RECORDS + main("   (assign y (get ra ~m (u64 0)))", "(x u64) (y i64)"), "read one cell with (geta ra m INDEX SUB)"],
  ["c15_put_array_field", 15, RECORDS + main("   (put ra ~m (u64 0) (i64 1))"), "write one cell with (puta ra m INDEX SUB VALUE)"],
  ["c15_geta_plain_field", 15, RECORDS + main("   (assign x (geta ra ~x (u64 0) (u64 0)))"), "x is a plain field of ra"],
  ["c15_puta_bytes", 15, RECORDS + main("   (puta ba ~byte (u64 0) (u64 0) (u8 1))"), "ba is a byte region"],
  ["c15_geta_sub_type", 15, RECORDS + main("   (assign y ~(geta ra m (u64 0) (u8 0)))", "(x u64) (y i64)"), "INDEX and SUB are u64"],
  ["c15_copy_shapes", 15, RECORDS + main("   (copy ra (u64 0) ~rc (u64 0))"), "the same names, types and counts"],
  ["c15_copy_record_bytes", 15, RECORDS + main("   (copy ra (u64 0) ~ba (u64 0))"), "copies one whole record"],
  ["c15_copy_bytes_record", 15, RECORDS + main("   (copy ba (u64 0) ~ra (u64 0) (u64 1))"), "A whole record is copied without a count"],
  ["c15_copy_into_data", 15, RECORDS + main("   (copy ~da (u64 0) ba (u64 0) (u64 1))"), "da is only read"],
  ["c15_copy_into_read_parameter", 15, RECORDS + taker("(p (bytes read))", "(copy ~p (u64 0) ba (u64 0) (u64 1))") + main("   (assign x (call f ba))"), "p is only read"],
  ["c15_copy_count_type", 15, RECORDS + main("   (copy ba (u64 0) ba (u64 0) (u8 ~1))"), "the indexes and the count are u64"],
  ["c15_copy_region_form", 15, RECORDS + main("   (copy ~(cap ra) (u64 0) rb (u64 0))"), "names of regions, not forms"],
  ["c15_region_shape_count", 15, RECORDS + taker("(t (record (x u64) (m i64 2)))", "(assign v (get t x (u64 0)))") + main("   (assign x (call f ~ra))"), "in the same order"],
  ["c14_copy_unknown", 14, RECORDS + main("   (copy ra (u64 0) ~nowhere (u64 0))"), "is not an arena"],
  ["c14_geta_field", 14, RECORDS + main("   (assign y (geta ra ~w (u64 0) (u64 0)))", "(x u64) (y i64)"), "Its fields: x, m"],
  ["c16_copy_parts", 16, RECORDS + main("   ~(copy ra (u64 0) rb)"), "takes 5 to 6 parts"],
  ["c16_geta_parts", 16, RECORDS + main("   (assign y ~(geta ra m (u64 0)))", "(x u64) (y i64)"), "takes 5 parts"],
  ["c16_puta_parts", 16, RECORDS + main("   ~(puta ra m (u64 0) (i64 1))"), "takes 6 parts"],
  ["c16_field_parts", 16, HEAD + " (arena a 4 ~(record (m u64 3 3)))\n" + plain, "one here has more parts"],
  ["c17_array_count_zero", 17, HEAD + " (arena a 4 (record (m u64 ~0)))\n" + plain, "an array has at least one cell"],
  ["c17_array_count_large", 17, HEAD + " (arena a 4 (record (m u64 ~65537)))\n" + plain, "65536 is the most"],
  ["c17_array_count_name", 17, HEAD + " (define three (u64 3))\n (arena a 4 (record (m u64 ~three)))\n" + plain, "not a name and not a form"],
  ["c17_field_two_types", 17, HEAD + " (arena a 4 (record (m u64 ~u64)))\n" + plain, "A field has one type"],
  ["c17_shape_count", 17, RECORDS + taker("(t (record (m i64 ~0)))", "(assign v (u64 1))") + plain, "an array has at least one cell"],
  ["c20_geta_statement", 20, RECORDS + main("   ~(geta ra m (u64 0) (u64 0))"), "is an expression"],
  ["c20_copy_value", 20, RECORDS + main("   (assign x ~(copy ra (u64 0) rb (u64 0)))"), "is a statement and cannot be used as a value"],
  ["c12_nesting", 12, HEAD + main("   (assign x " + "(bnot ".repeat(4091) + "~(u64 1)" + ")".repeat(4091) + ")"), "the limit is 4095"],
  ["c12_nesting_wasm", 12, "(target wasm)\n" + HEAD + main("   (assign x " + "(bnot ".repeat(4091) + "~(u64 1)" + ")".repeat(4091) + ")"), "opens level 4096"],
  ["c15_for_from_type", 15, HEAD + main("   (for 8 x (u8 ~0) (u64 3) (block))"), "FROM is not of type u64"],
  ["c15_for_to_type", 15, HEAD + main("   (for 8 x (u64 0) (u32 ~3) (block))"), "TO is not of type u64"],
  ["c15_require_name_type", 15, HEAD + " (define small (u8 12))\n" + main("   (require (eq x (u64 0)) ~small)"), "its define holds (u8 12)"],
  ["c15_require_name_expression", 15, HEAD + " (data d (bytes \"twelve bytes\"))\n (define dl (len d))\n" + main("   (require (eq x (u64 0)) ~dl)"), "its define holds (len d)"],
  ["c16_for_parts", 16, HEAD + main("   ~(for 8 x (u64 0) (block))"), "takes 6 parts"],
  ["c16_for_body", 16, HEAD + main("   (for 8 x (u64 0) (u64 3) ~(assign x x))"), "The body of (for ...) must be a (block ...)"],
  ["c17_for_limit_zero", 17, HEAD + main("   (for ~0 x (u64 0) (u64 3) (block))"), "(for 0 ...) is refused"],
  ["c17_for_limit_large", 17, HEAD + main("   (for ~150000001 x (u64 0) (u64 3) (block))"), "at most 150,000,000"],
  ["c17_for_limit_name", 17, HEAD + " (define top (u64 7))\n" + main("   (for ~top x (u64 0) (u64 3) (block))"), "cannot be the limit"],
  ["c17_while_limit_name", 17, HEAD + " (define top (u64 7))\n" + main("   (while ~top (lt x (u64 3)) (block (assign x (add x (u64 1)))))"), "cannot be the limit"],
  ["c17_require_name_low", 17, HEAD + " (define low (u64 11))\n" + main("   (require (eq x (u64 0)) ~low)"), "its define holds (u64 11)"],
  ["c17_require_name_high", 17, HEAD + " (define high (u64 32))\n" + main("   (require (eq x (u64 0)) ~high)"), "must be 12..31"],
  ["c17_require_code_form", 17, HEAD + main("   (require ~(eq x (u64 0)) (u64 12))"), "not a form: write 12, not (u64 12)"],
  ["c17_require_code_signed", 17, HEAD + main("   (require (eq x (u64 0)) ~-1)"), "with no sign"],
  ["c17_require_code_word", 17, HEAD + main("   (require (eq x (u64 0)) ~true)"), "is a word of the language, not a define"],
  ["c17_float_digits", 17, HEAD + main("   (assign y (f64 ~" + "1".repeat(41) + "))", "(x u64) (y f64)"), "at most 40 digits"],
  ["c17_float_no_digit", 17, HEAD + main("   (assign y (f64 ~-.))", "(x u64) (y f64)"), "at least one digit"],
  ["c20_for_as_value", 20, HEAD + main("   (assign x ~(for 8 x (u64 0) (u64 3) (block)))"), "(for ...) is a statement and cannot be used as a value"],
  ["c21_return_in_for", 21, HEAD + " (fn main (params) (locals (x u64)) (returns u64)\n  ~(block\n   (for 8 x (u64 0) (u64 3) (block (return x))))))\n", "inside an if, while or for does not count"],
  ["c14_far_offset", 14, HEAD + ("; " + "x".repeat(61) + "\n").repeat(32768) + main("   (assign x (add ~y (u64 1)))"), "variables x"],
];

let checks = 0;
const failures = [];
function check(ok, label, detail) {
  checks++;
  if (!ok) failures.push(`${label}: ${detail}`);
}

function tool(args) {
  const all = [TOOL, ...(compiler ? ["--compiler", compiler] : []), ...args];
  const done = spawnSync(process.execPath, all, { encoding: "utf8", maxBuffer: 1 << 26 });
  return { status: done.status, out: done.stdout || "", err: done.stderr || "" };
}

function json(args, label) {
  const ran = tool(["--json", ...args]);
  try { return { ...ran, value: JSON.parse(ran.out) }; } catch {
    failures.push(`${label}: no JSON (exit ${ran.status}): ${(ran.out + ran.err).slice(0, 200)}`);
    return { ...ran, value: null };
  }
}

const seen = new Set();
let firstBad = null;
for (const [name, category, marked, needle] of CASES) {
  if (compiler === "node" && name === "c14_far_offset") continue;   // 2 MB of source: more than the compiler inside Node takes
  const offset = marked.indexOf("~");
  if (offset < 0 || marked.indexOf("~", offset + 1) >= 0) throw new Error(`case ${name}: one ~ marker is needed`);
  const text = marked.slice(0, offset) + marked.slice(offset + 1);
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  const column = offset - (before.lastIndexOf("\n") + 1) + 1;
  const file = path.join(work, `${name}.hlir`);
  fs.writeFileSync(file, Buffer.from(text, "latin1"));
  if (firstBad === null) firstBad = { file, name, category, offset, line, column };
  const ran = json([file], name);
  const v = ran.value;
  if (!v) { checks++; continue; }
  seen.add(category);
  check(ran.status === 1, name, `tool exit ${ran.status}, wanted 1`);
  check(v.ok === false && v.exit === category + 256 * offset, name, `exit ${v.exit}, wanted ${category + 256 * offset} (category ${category}, offset ${offset}); got category ${v.category} offset ${v.offset}`);
  check(v.category === category, name, `category ${v.category}, wanted ${category}`);
  check(v.offset === offset, name, `offset ${v.offset}, wanted ${offset}`);
  check(v.line === line && v.column === column, name, `line ${v.line} column ${v.column}, wanted ${line}:${column}`);
  check(typeof v.message === "string" && v.message.includes(`Category ${category}`), name, `message ${JSON.stringify(v.message)}`);
  check(Array.isArray(v.hints) && v.hints.length > 0 && v.hints.some((h) => h.includes(needle)), name, `no hint holds ${JSON.stringify(needle)}: ${JSON.stringify(v.hints)}`);
}
for (const category of [10, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]) check(seen.has(category), "coverage", `no case gave category ${category}`);

// A good program, natively and with (target wasm).
// r006: bnot and cap compile with (target wasm) too, a function may have seven parameters (up
// to 12), and i32 is a type.
const r006 = " (fn helper (params (a u64) (b u64) (c u64) (d u64) (e u64) (f u64) (g i32)) (locals) (returns u64)\n  (block (return a)))\n" + main("   (assign x (bnot (cap output)))");
// r008: a counted loop, a require code by name, and f64 literals with a bare point compile
// natively and with (target wasm).
const r008 = " (define too_long (u64 12))\n" + main("   (for 8 x (u64 0) (len input) (block (require (lt x (u64 4)) too_long)))\n   (assign y (add (f64 1.) (f64 -.5)))", "(x u64) (y f64)");
for (const [name, text] of [["good_native", HEAD + plain], ["good_wasm", "(target wasm)\n" + HEAD + plain],
  ["good_r006_native", HEAD + r006], ["good_r006_wasm", "(target wasm)\n" + HEAD + r006],
  ["good_r008_native", HEAD + r008], ["good_r008_wasm", "(target wasm)\n" + HEAD + r008]]) {
  const file = path.join(work, `${name}.hlir`);
  fs.writeFileSync(file, text);
  const ran = json([file], name);
  if (!ran.value) { checks++; continue; }
  check(ran.status === 0 && ran.value.ok === true && ran.value.exit === 0, name, `status ${ran.status}, ${ran.out.slice(0, 200)}`);
  check(ran.value.category === null && ran.value.output_bytes > 0, name, `category ${ran.value.category}, output ${ran.value.output_bytes}`);
  const text2 = tool([file]);
  check(text2.status === 0 && text2.out.startsWith("ok"), name, `text output ${JSON.stringify(text2.out.slice(0, 80))}`);
}

// The text form: the source line and a caret under the column.
{
  const c = firstBad;
  const ran = tool([c.file]);
  const lines = ran.out.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith(`  ${c.line}:${c.column} | `));
  check(at >= 0, "text", `no source line in ${JSON.stringify(ran.out.slice(0, 300))}`);
  if (at >= 0) {
    const label = `  ${c.line}:${c.column} | `;
    check(lines[at + 1] === " ".repeat(label.length + c.column - 1) + "^", "text", `caret line ${JSON.stringify(lines[at + 1])}`);
    check(lines[at].slice(label.length) === "(module u)", "text", `source line ${JSON.stringify(lines[at])}`);
  }
  check(lines[0].includes(`category ${c.category}`) && lines[0].includes(`line ${c.line}, column ${c.column}`), "text", `first line ${JSON.stringify(lines[0])}`);
  check(ran.out.includes("form: (module u)"), "text", "no form line");
}

// --code: an exit code obtained elsewhere, without running the compiler.
{
  const c = firstBad;
  const viaCode = spawnSync(process.execPath, [TOOL, "--json", "--compiler", path.join(work, "no-such-compiler.exe"), "--code", String(c.category + 256 * c.offset), c.file], { encoding: "utf8" });
  let v = null;
  try { v = JSON.parse(viaCode.stdout); } catch { v = null; }
  check(v !== null && v.category === c.category && v.line === c.line && v.column === c.column, "code", `${viaCode.stdout.slice(0, 200)} ${viaCode.stderr.slice(0, 200)}`);
  // hex, and an offset near 16 MB that is outside this file: decoded, no line
  const big = spawnSync(process.execPath, [TOOL, "--json", "--code", "0x" + (14 + 256 * 16777215).toString(16), c.file], { encoding: "utf8" });
  try { v = JSON.parse(big.stdout); } catch { v = null; }
  check(v !== null && v.exit === 4294967054 && v.category === 14 && v.offset === 16777215 && v.line === null, "code", `16 MB offset: ${big.stdout.slice(0, 200)}`);
  const zero = spawnSync(process.execPath, [TOOL, "--json", "--code", "0", c.file], { encoding: "utf8" });
  try { v = JSON.parse(zero.stdout); } catch { v = null; }
  check(zero.status === 0 && v !== null && v.ok === true, "code", `code 0: ${zero.stdout.slice(0, 200)}`);
  // a halt of the compiler program (8: out of fuel) is not called a refusal category
  const halt = spawnSync(process.execPath, [TOOL, "--json", "--code", String(8 + 256 * 20), c.file], { encoding: "utf8" });
  try { v = JSON.parse(halt.stdout); } catch { v = null; }
  check(v !== null && v.ok === false && v.kind === "compiler_halt" && v.category === 8 && v.offset === 20, "code", `halt: ${halt.stdout.slice(0, 200)}`);
  const crash = spawnSync(process.execPath, [TOOL, "--json", "--code", "0xC0000005", c.file], { encoding: "utf8" });
  try { v = JSON.parse(crash.stdout); } catch { v = null; }
  check(v !== null && v.kind === "unknown" && v.line === null, "code", `crash status: ${crash.stdout.slice(0, 200)}`);
  const usage = spawnSync(process.execPath, [TOOL, "--json"], { encoding: "utf8" });
  check(usage.status === 2, "usage", `exit ${usage.status} without FILE`);
}

if (failures.length) {
  for (const f of failures) console.log(`FAIL ${f}`);
  console.log(`RESULT FAIL ${failures.length} of ${checks} checks`);
  process.exit(1);
}
console.log(`RESULT PASS ${checks} checks`);
