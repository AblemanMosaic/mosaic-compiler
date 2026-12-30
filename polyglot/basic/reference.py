"""Independent evaluator for the admitted numbered, modular-u64 BASIC value slice."""
import ast
import re
import sys

MASK = (1 << 64) - 1


def value(expression: str, names: dict[str, int]) -> int:
    def evaluate(node: ast.AST) -> int:
        if isinstance(node, ast.Constant) and type(node.value) is int:
            return node.value & MASK
        if isinstance(node, ast.Name):
            return names[node.id.lower()]
        if isinstance(node, ast.BinOp):
            left, right = evaluate(node.left), evaluate(node.right)
            if isinstance(node.op, ast.Add):
                return (left + right) & MASK
            if isinstance(node.op, ast.Sub):
                return (left - right) & MASK
            if isinstance(node.op, ast.Mult):
                return (left * right) & MASK
        raise ValueError("outside the BASIC value slice")

    return evaluate(ast.parse(expression, mode="eval").body)


def run(source: bytes) -> int:
    names: dict[str, int] = {}
    previous = -1
    result = None
    for raw in source.decode("ascii").splitlines():
        if not raw.strip():
            continue
        line = re.fullmatch(r"\s*(\d+)\s+(.+?)\s*", raw)
        if line is None or int(line[1]) <= previous:
            raise ValueError("invalid line number")
        previous = int(line[1])
        body = line[2]
        if re.match(r"REM(?:\s|$)", body, flags=re.I):
            continue
        if result is not None:
            raise ValueError("statement after RESULT")
        binding = re.fullmatch(r"LET\s+([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+)", body, flags=re.I)
        if binding:
            name = binding[1].lower()
            if name in names:
                raise ValueError("duplicate binding")
            names[name] = value(binding[2], names)
            continue
        final = re.fullmatch(r"RESULT\s+(.+)", body, flags=re.I)
        if final:
            result = value(final[1], names)
            continue
        raise ValueError("unsupported statement")
    if result is None:
        raise ValueError("missing RESULT")
    return result


if __name__ == "__main__":
    print(run(sys.stdin.buffer.read()))
