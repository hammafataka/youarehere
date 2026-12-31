<div align="center">

<img src=".claude-plugin/icon.svg" width="72" alt="">

# You Are Here

**Find your way in your own code. Keep Claude inside the plan you approved.**

[Install](#install) · [Catch up](#catch-up) · [Maps](#maps) · [Plans](#plans-and-the-fence) · [Pull requests](#pull-requests) · [Commands](#commands) · [Limits](#limits)

</div>

![Five months of an SSH library as a short list, then one entry explained with before, now and the changed lines](docs/recap.gif)

When you build with agents, a project grows faster than you can follow. You Are Here is a mod for [Claude Code](https://code.claude.com) that draws maps in your terminal, right beside the chat:

- **What changed?** `/map recap 2 weeks` lists what your app does differently now, and explains each change with before, now and the code.
- **How does it work?** `/map how does login work` draws the parts and how they connect, and checks them against your code.
- **What is Claude about to do?** `/fence <task>` shows the plan as a map. You approve it, and Claude has to ask before it changes anything else.

## Install

You need Claude Code 2.1.358 or later. You Are Here is tested on macOS only.

```text
/plugin install youarehere --marketplace hammafataka/youarehere
```

Then try it in a project you know:

```text
/map recap 2 weeks
/map how does login work
/fence lock an account after five wrong passwords
```

It runs on your computer: no server, no account, no tracking. When you don't use it, it adds about 100 tokens to a request.

## Catch up

`/map recap 2 weeks` reads the commits since then, and lists in plain words what the app does differently now. Other times work too: `yesterday`, `13 december`, `last month`.

Press <kbd>Enter</kbd> on an entry and Claude explains it step by step: how it was **before**, how it is **now**, and the lines of code that made the difference. You can open several, one after another. Each one says `ready` when it is there.

The code, the dates and what counts as changed come from git. The sentences are Claude's. If Claude finds while explaining that the list said something wrong, it corrects the list.

**New to a project?** `/map tour` lists the main things it does instead. Open one to follow a made-up example through the real code.

## Maps

### Ask how something works

`/map how does login work` draws the parts and how they connect. You Are Here looks up every place Claude names: a solid box exists in your code, and a dashed one is a guess. Press `o` to open the code at the right line, or `w` to ask why a box is there.

### Have it explained step by step

`/map board how does login work` builds the map while Claude explains. Walk through it with the arrow keys at your own pace. For each step, the panel below the map says what happens, follows one example, and shows the lines of code that do it.

![Login explained in seven steps with an example and the code, then a look inside one box](docs/board.gif)

### Look inside a box

Press `z` for a map of that part alone, and `b` to go back up. Press `i` to have the insides of all boxes drawn in the background while you keep working.

### See what a test really runs

`/map run npx jest <test file>` runs the test and marks each box: `ran 5×`, `ran` or `not run`. If a box says `not run`, this test can't catch a mistake there. It works with Jest, Vitest, Mocha, Node's test runner, Go and pytest (with pytest-cov). `/map run` alone suggests tests that fit the open map.

### Come back later

`/map list` shows the last 12 maps and lists of this folder. If the code behind a box has changed since, the box says `outdated`, and `r` updates the map.

## Plans and the fence

A small fix can quietly turn into a twelve-file change that you only notice in review. `/fence <task>` asks Claude for a plan first. Boxes that will change are marked `change` or `new`, and each one lists its exact files. Press `a` to approve, or `e` to ask for something different. While Claude works, the boxes show `reading`, `editing` and `done`.

![Claude proposes a plan as a map, it is approved, and a command that would change a file outside the plan is stopped](docs/demo.gif)

| When Claude | You Are Here |
| --- | --- |
| edits a file in the plan | lets it through, with no extra question |
| edits a file outside the plan | stops the edit and asks you |
| runs a command that changes a file outside the plan | on macOS, stops the change and asks you |
| changes something else through a command | finds it afterwards and offers to put it back |

Each time, you see **why Claude says it needs the file**. You can add it to the plan, keep it out, or look at the code first.

- **It stays on.** The fence survives `/clear`, new sessions and branch switches, until you lift it with `/fence done` or `/fence off`.
- **It covers subagents too,** in every permission mode. If nobody answers, the answer is no.
- **It keeps your repo clean.** The plan is stored on your computer, so there is nothing to commit or ignore.

## Pull requests

`/map pr` turns a branch into one map for the reviewer. A box is a part of the system, not a file, so even 78 changed files stay readable. Tests, renames and lockfiles are listed below the map, and no changed file is left out.

![A branch with 78 changed files as a map of ten boxes, copied as text](docs/pr.gif)

`/map pr copy` copies it as text for any pull request. Reviewers don't need You Are Here to read it.

> **Experimental:** `/map pr post` puts the map in the description of a GitHub pull request, after asking you. `/map pr 12` opens the map from pull request 12.

## Commands

| For maps | What it does |
| --- | --- |
| `/map recap [time]` | List what changed since then; without a time, in the last week |
| `/map tour` | List what the project does, for somebody new to it |
| `/map <question>` | Draw a map |
| `/map board <question>` | Explain it step by step |
| `/map run <test command>` | Show what a test runs |
| `/map pr`, `/map pr copy` | Map what the branch changes, copy it as text |
| `/map`, `/map list`, `/map open 2` | Reopen the last map, or an earlier one. With no map yet, `/map` starts the tour |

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
| <kbd>Tab</kbd> <kbd>↑</kbd> <kbd>↓</kbd> | Move between boxes, through the steps of a board, or through a list |
| <kbd>Enter</kbd> | On a list: have this entry explained |
| <kbd>a</kbd> | Approve the plan |
| <kbd>e</kbd> <kbd>w</kbd> <kbd>o</kbd> | Ask for a change, ask why, open the code |
| <kbd>z</kbd> <kbd>b</kbd> <kbd>i</kbd> | Go inside a box, go back up, draw all insides |
| <kbd>r</kbd> | Update an outdated map, or draw a list again |
| <kbd>c</kbd> <kbd>p</kbd> | On a branch map: copy it, put it in the pull request |

**Settings** are in `/config`: the editor that `o` opens, a strict mode that asks before every command that isn't read-only, and a switch for stopping commands on macOS.

## Limits

You Are Here keeps Claude from drifting. **It is not a security boundary.**

- **Linux and Windows:** edits are stopped first, but commands are only checked after they ran.
- **Commands on macOS:** new files, and what git itself writes, are found afterwards.
- **Not noticed:** changes a command makes to files that git ignores, or outside the repo.
- **While a plan waits for your approval:** MCP tools that change files are not stopped.

<details>
<summary>More details</summary>

- `/fence status` says whether commands are stopped first or checked afterwards, and why. They are also only checked afterwards while Claude Code's own sandbox is on.
- A program with its own sandbox, such as Chromium in browser tests or `swift build`, may not start while the fence is on. If so, turn off **Stop commands first** in `/config`.
- A command left running, such as a dev server, keeps the rules it started with. Restart it after the plan changes.
- If you edit a file yourself while a command runs, You Are Here can't tell your change from Claude's.
- Without git nothing can be compared, so You Are Here asks before every command that isn't read-only.
- Each folder has one plan, and a new one replaces it. For two tasks at once, use git worktrees.
- You Are Here checks that a place on a map exists, and with git whether its lines changed. It doesn't check that Claude's words about them are right. Example values are made up by Claude, and marked as examples.
- `/map recap` covers the branch you are on, with your uncommitted changes. Commits by bots are left out, and the others that Claude did not use are named below the list.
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
