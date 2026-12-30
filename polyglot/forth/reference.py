"""Independent Python evaluator for the admitted modular-u64 Forth words."""
import sys

MASK = (1 << 64) - 1


def evaluate(source: bytes) -> int:
    stack = []
    for token in source.decode("ascii").split():
        word = token.upper()
        if token.isdigit():
            stack.append(int(token) & MASK)
        elif word == "DUP":
            stack.append(stack[-1])
        elif word == "SWAP":
            stack[-2], stack[-1] = stack[-1], stack[-2]
        elif word == "OVER":
            stack.append(stack[-2])
        elif word == "ROT":
            stack[-3], stack[-2], stack[-1] = stack[-2], stack[-1], stack[-3]
        elif word in {"+", "-", "*"}:
            right, left = stack.pop(), stack.pop()
            stack.append({"+": left + right, "-": left - right, "*": left * right}[word] & MASK)
        else:
            raise ValueError("unsupported word: " + token)
    if len(stack) != 1:
        raise ValueError("one final value required")
    return stack[0]


if __name__ == "__main__":
    print(evaluate(sys.stdin.buffer.read()))
