<div align="center">

<img src=".claude-plugin/icon.svg" width="72" alt="">

# Wayfence

**See Claude's plan as a map. Approve it. Know when Claude leaves it.**

[Install](#install) · [Plans](#plans-and-the-fence) · [Maps](#maps) · [Pull requests](#pull-requests) · [Commands](#commands) · [Limits](#limits)

</div>

![Claude proposes a plan as a map, it is approved, and a command that would change a file outside the plan is stopped](docs/demo.gif)

A small fix can quietly turn into a twelve-file change that you only notice in review. Wayfence is a mod for [Claude Code](https://code.claude.com) that makes sure you hear about it first:

1. **Claude draws its plan** as a map in your terminal: which parts of the system change, and in which files.
2. **You approve it,** or say what should be different.
3. **Claude gets to work.** If it needs a file outside the plan, Wayfence asks you.

You can also use the maps on their own, to understand code you don't know or to show a reviewer what changed.

## Install

You need Claude Code 2.1.358 or later. Wayfence is tested on macOS only.

```text
/plugin install wayfence --marketplace hammafataka/wayfence
```

Then try it in a project you know:

```text
/map how does login work
/fence lock an account after five wrong passwords
```

It runs on your computer: no server, no account, no tracking. When you don't use it, it adds about 100 tokens to a request.

## Plans and the fence

`/fence <task>` asks Claude for a plan. Boxes that will change are marked `change` or `new`, and each one lists its exact files. Press `a` to approve, or `e` to ask for something different. While Claude works, the boxes show `reading`, `editing` and `done`.

| When Claude | Wayfence |
| --- | --- |
| edits a file in the plan | lets it through, with no extra question |
| edits a file outside the plan | stops the edit and asks you |
| runs a command that changes a file outside the plan | on macOS, stops the change and asks you |
| changes something else through a command | finds it afterwards and offers to put it back |

Each time, you see **why Claude says it needs the file**. You can add it to the plan, keep it out, or look at the code first.

- **It stays on.** The fence survives `/clear`, new sessions and branch switches, until you lift it with `/fence done` or `/fence off`.
- **It covers subagents too,** in every permission mode. If nobody answers, the answer is no.
- **It keeps your repo clean.** The plan is stored on your computer, so there is nothing to commit or ignore.

## Maps

### Ask how something works

`/map how does login work` draws the parts and how they connect. Wayfence looks up every place Claude names: a solid box exists in your code, and a dashed one is a guess. Press `o` to open the code at the right line, or `w` to ask why a box is there.

### Have it explained step by step

`/map board how does login work` builds the map while Claude explains. Afterwards, walk through it with the arrow keys. The current step stands out, and the panel below it says what happens there.

![Login explained in six steps on a board that grows, then a look inside one box](docs/board.gif)

### Look inside a box

Press `z` for a map of that part alone, and `b` to go back up. Press `i` to have the insides of all boxes drawn in the background while you keep working.

### See what a test really runs

`/map run npx jest <test file>` runs the test and marks each box: `ran 5×`, `ran` or `not run`. If a box says `not run`, this test can't catch a mistake there. It works with Jest, Vitest, Mocha, Node's test runner, Go and pytest (with pytest-cov). `/map run` alone suggests tests that fit the open map.

### Come back later

`/map list` shows the last 12 maps of this folder. If the code behind a box has changed since, the box says `outdated`, and `r` updates the map.

## Pull requests

`/map pr` turns a branch into one map for the reviewer. A box is a part of the system, not a file, so even 78 changed files stay readable. Tests, renames and lockfiles are listed below the map, and no changed file is left out.

![A branch with 78 changed files as a map of ten boxes, copied as text](docs/pr.gif)

`/map pr copy` copies it as text for any pull request. Reviewers don't need Wayfence to read it.

> **Experimental:** `/map pr post` puts the map in the description of a GitHub pull request, after asking you. `/map pr 12` opens the map from pull request 12.

## Commands

| For maps | What it does |
| --- | --- |
| `/map <question>` | Draw a map |
| `/map board <question>` | Explain it step by step |
| `/map run <test command>` | Show what a test runs |
| `/map pr`, `/map pr copy` | Map what the branch changes, copy it as text |
| `/map`, `/map list`, `/map open 2` | Reopen the last map, or an earlier one |

| For plans | What it does |
| --- | --- |
| `/fence <task>` | Ask Claude for a plan |
| `/fence` | Reopen the plan |
| `/fence status` | See what is allowed, and what changed outside it |
| `/fence off`, `/fence on` | Lift the fence, put it back |
| `/fence done` | Finish the task and lift the fence |

**Keys.** Press <kbd>Ctrl</kbd>+<kbd>X</kbd>, then <kbd>Tab</kbd> to move into the map, and <kbd>Esc</kbd> to go back to the chat.

| Key | What it does |
| --- | --- |
| <kbd>Tab</kbd> <kbd>↑</kbd> <kbd>↓</kbd> | Move between boxes, or through the steps of a board |
| <kbd>a</kbd> | Approve the plan |
| <kbd>e</kbd> <kbd>w</kbd> <kbd>o</kbd> | Ask for a change, ask why, open the code |
| <kbd>z</kbd> <kbd>b</kbd> <kbd>i</kbd> | Go inside a box, go back up, draw all insides |
| <kbd>r</kbd> | Update an outdated map |
| <kbd>c</kbd> <kbd>p</kbd> | On a branch map: copy it, put it in the pull request |

**Settings** are in `/config`: the editor that `o` opens, a strict mode that asks before every command that isn't read-only, and a switch for stopping commands on macOS.

## Limits

Wayfence keeps Claude from drifting. **It is not a security boundary.**

- **Linux and Windows:** edits are stopped first, but commands are only checked after they ran.
- **Commands on macOS:** new files, and what git itself writes, are found afterwards.
- **Not noticed:** changes a command makes to files that git ignores, or outside the repo.
- **While a plan waits for your approval:** MCP tools that change files are not stopped.

<details>
<summary>More details</summary>

- `/fence status` says whether commands are stopped first or checked afterwards, and why. They are also only checked afterwards while Claude Code's own sandbox is on.
- A program with its own sandbox, such as Chromium in browser tests or `swift build`, may not start while the fence is on. If so, turn off **Stop commands first** in `/config`.
- A command left running, such as a dev server, keeps the rules it started with. Restart it after the plan changes.
- If you edit a file yourself while a command runs, Wayfence can't tell your change from Claude's.
- Without git nothing can be compared, so Wayfence asks before every command that isn't read-only.
- Each folder has one plan, and a new one replaces it. For two tasks at once, use git worktrees.
- Wayfence checks that a place on a map exists, not that Claude's description of it is right.
- `/map pr` covers commits only, and tells you how many uncommitted files it left out.

</details>

## Develop

There is no build step.

```sh
claude --plugin-dir .
claude plugin test .
claude plugin validate --strict .
```

Released under the [MIT licence](LICENSE).
