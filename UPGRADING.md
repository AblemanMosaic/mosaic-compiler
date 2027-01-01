# Pinning a revision and upgrading

For projects that build with this compiler: what a new revision may change, how to stay on one, and how
to see what an upgrade does to your own programs before you take it.

## What stays and what may change

| | Between revisions |
|---|---|
| What an accepted Tessera program does: output bytes, halt code, limits | stays. A change is a bug, or the fix of one, and the changelog names it |
| The bytes of a compiled program | stay, unless the changelog names the target and the reason. Since r005 that has happened in r039 and r041, for x64 Windows |
| A source that is accepted | stays accepted. The one planned exception is a newly reserved word, which the changelog lists |
| A source that is refused | may be accepted later; the category and position of a refusal may become more exact |
| New targets, commands, options and language forms | may come in any revision |
| `mxw2` and anything else called an experiment | may change or go in any revision |
| The compiler's own files: sources, tools, the hash of the compiler | change in most revisions |

The promise about bytes is tested on a fixed set of programs (`tests/r005_compat.mjs`, and the pins in
other tests), which are x64 and WebAssembly. Your programs are not in that set, so check them yourself (below).
For r043 the examples were also compared with r033 and r038 on every target that those had: outside x64 Windows
no byte differs.

## Pin

Write down three things, and check the last one in your build:

1. the tag, for example `r041`;
2. the commit that the tag points to: `git rev-parse r041^{commit}`;
3. the sha256 of the compiler that you build from it. A build from the same commit gives the same file, on
   Windows and on Linux.

```
git clone https://github.com/AblemanMosaic/mosaic-compiler
git -C mosaic-compiler checkout r041
node mosaic-compiler/tools/build-native.mjs
```

A tag is not moved once it is published. Do not build from `main`: it moves.

## Is an upgrade needed?

Read the changelog from your revision to the new one. Take it soon if an entry that begins with "Fix" is about your
target; otherwise when you need something new. A revision marked "Documents only" needs no upgrade.

There is one line of revisions. A fix comes in the next one, and older ones are not changed. Programs that are
already built stay as they are: compile them again to get a fix.

## Check your programs

```
git worktree add --detach ../mosaic-old r038
node tools/upgrade-check.mjs --old ../mosaic-old --target win64 --target esp32 PROJECT/src
```

Both revisions compile every `.hlir` and `.calima` file there, for each target, and the tool lists what is not the same:

| Answer | Meaning | Exit status |
|---|---|---|
| `same` | the same bytes, or the same refusal | 0 |
| `changed` | other bytes. Look for the reason in the changelog | 3 |
| `other refusal`, `accepted now` | it was refused before | 3 |
| `refused now` | it was accepted before | 1 |
| `behaves differently` | run on an `--input FILE`, it gave another output or exit code | 1 |

The exit status is that of the worst answer; 2 means the tool was used wrongly.

- `--input FILE`, once or more, also runs each changed stream program in both versions, on the targets that this
  computer runs, and compares what they do. Programs with other effects are compiled and not run.
- `--json` gives the whole list for a script.
- Give the front-end languages other than Calima as files: `PROJECT/src/scale.go`.
- The tool runs code of both folders. Use checkouts you trust.
- It compares bytes and the runs you ask for. `same` needs no more testing; after `changed`, run your own tests.

When something is `refused now` or `behaves differently` and the changelog does not say why, stay on your
revision and open an issue with the smallest source that shows it.

## On a device

Firmware and programs for another computer cannot be run by the tool. After `changed`, test them on the
device as you did the first time. [TARGETS.md](TARGETS.md) says what has been tested for each target.
