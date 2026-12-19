# Wayfence

**One map, shared by you and the agent.** Claude draws its plan as a map in your terminal. You change it by talking, then approve it. If Claude then tries to change a file outside the plan, Wayfence stops it and asks you.

![Claude proposes a plan as a map. A yes in the chat brings up the approval, the boxes turn to done, and a command that would change a file outside the plan is stopped](docs/demo.gif)

Wayfence is a mod for [Claude Code](https://code.claude.com). It runs on your machine: no server, no account, no tracking. It adds about 100 tokens to a request when you are not using it.

## Install

You need Claude Code 2.1.358 or later. Tested on macOS only. At its prompt:

```text
/plugin install wayfence --marketplace hammafataka/wayfence
```

Or run it from a copy of this repo: `claude --plugin-dir ./wayfence`

## Use it

**Ask for a map.** `/map how does login work`

Claude reads the code and draws boxes and arrows. Wayfence looks up every place Claude names. Solid means the place exists; dashed means it is a guess. That proves the place is there, not that Claude's description of it is right.

In JavaScript, TypeScript, Python, Java, Go, Rust, C, C++ and PHP it reads the code's structure: a word in a comment or a sentence does not count, nor does a method of the same name in another class. In other languages it looks for the name.

**Have it explained step by step.** `/map board how does login work`

Claude explains in short steps, and the map grows with each one. The boxes stand in the order of the steps, from left to right and then down, so some arrows point up.

One step at a time stands out, marked `●` with its arrows, and the rest is dimmed. The panel below says what that step is about. Up and Down walk through the steps, and moving to a box goes to the step it came with. The line above the panel shows how far you are. A mouse click does the same in Claude Code's fullscreen display; in the normal one only the keys work. If you look back while Claude still explains, you stay where you are; go to the last step to follow along again.

![Login explained in six steps on a board that grows, then a look inside one box](docs/board.gif)

**Come back to a map.** `/map`, `/map list`, `/map open 2`

Wayfence keeps the last 12 maps of each folder on your computer, not in the repo. When the code a box stands on has changed since, the box says `outdated`, and `gone` when its place no longer exists. Code that only moved is not marked. Press `r` to have Claude update the map.

If you leave a session for Claude Code's list of sessions (the left arrow) and come back, the map you had open is there again. So is a plan you had not approved yet. A map you closed stays closed.

**Look inside a box.** Press `z`

Claude draws a map of that part alone, and `b` takes you back up. The top line shows where you are: `Shop > Payments > charge()`. A part you have seen before opens at once.

To explore a whole map without waiting, press `i`: an agent draws the insides of all boxes in the background while you go on working. Press it again to stop. Boxes that open at once say `ready`. Nothing is drawn ahead unless you ask, because it uses your plan: in tests about 1,000 to 1,300 output tokens for each box, plus reading the code.

**See what a test really runs.** `/map run npx jest src/auth.test.ts`

With a map open, Wayfence runs that command once and marks the boxes: `ran 5×`, `ran` or `not run`. For the selected box it also says which arrows were taken. It works with Jest, Vitest, Node's own test runner, Mocha, Go and pytest (with pytest-cov). A box without a mark could not be recorded. The report goes to a temporary folder, not into your repo.

Not sure which test? `/map run` alone names up to three that mention code on the open map, written the way your project runs them. A tool your project does not have is not downloaded. When a run fails before it reaches the code, nothing is marked and the map says why.

**Show what a branch changes.** `/map pr`

One map of the branch for whoever reviews it. Git says which files changed, and Claude groups them: a box is a part of the system, so 70 files still make a small map. Tests, renames and lockfiles go below it, and a file that Claude left out is named as "Not on the map".

`/map pr copy` copies it as text for any pull request. Nobody needs Wayfence to read it.

![A branch with 78 changed files as a map of ten boxes, copied as text](docs/pr.gif)

Experimental: `/map pr post` puts it in the description of the pull request on GitHub, after asking you, and `/map pr 12` opens the map from pull request 12. Both were only tested with a stand-in for GitHub.

**Ask for a plan.** `/fence make login faster`

The same map, with each box that will change marked `change` or `new` and its exact files listed. Nothing can be edited outside those files once you approve.

Approve with `a` in the map. If you say "go ahead" in the chat instead, Wayfence asks you to confirm at Claude's first change, because the chat reaches Claude and not Wayfence. There you can approve, keep waiting, or go on without the plan.

| Command | What it does |
| --- | --- |
| `/map [question]` | Draw a map, or reopen the last one |
| `/map board <question>` | Explain it step by step |
| `/map run <test command>` | Show which boxes a test run went through |
| `/map run` | Name the tests that fit the open map |
| `/map list`, `/map open 2` | The maps kept for this folder |
| `/map pr` | Map what this branch changes |
| `/map pr copy` | Copy that map as text |
| `/map pr post` | Put it in the pull request (experimental) |
| `/map pr 12` | Open the map in the description of pull request 12 (experimental) |
| `/fence <task>` | Ask Claude for a plan |
| `/fence` | Reopen the plan |
| `/fence status` | What is allowed, and what changed outside it |
| `/fence off`, `/fence on` | Lift the fence, put it back. `off` also drops a plan you have not approved |
| `/fence done` | The task is finished: mark the plan done and lift the fence |

If another command already has the name, use `/wayfence-map` and `/wayfence-fence`.

These keys work while the map has the keyboard. `/map`, `/map open` and `/fence` give it to the map when you type them. Otherwise press Ctrl+X, then Tab. The dim words beside the keys say where it is now:

| Key | Action |
| --- | --- |
| Tab, Up, Down | Move between boxes. On a board, Up and Down walk through the steps |
| `w` | Ask why this is here |
| `e` | Tell Claude what to change about this box |
| `o` | Open the file at that line |
| `a` | Approve the plan |
| `z`, `b` | Go inside a box, go back up |
| `i` | Draw the insides of all boxes ahead, or stop that |
| `r` | On an outdated map: have Claude update it |
| `c`, `p` | On the map of a branch: copy it, put it in the pull request |
| Esc | Back to the prompt |

## What the fence does

| Claude | Wayfence |
| --- | --- |
| edits a file in the plan | lets it through to Claude Code's usual permission check |
| edits a file outside it | stops the edit before it happens, and asks you |
| runs a command that changes or removes a file outside it | on a Mac, stops the write before it happens, and asks you |
| runs any command | compares the repo before and after, and asks you about anything else that changed outside the plan |

The question carries Claude's own reason for needing the file. Wayfence gets it with one short extra request to Claude, only when it is about to ask you. It is Claude's claim, not something Wayfence has checked.

This holds in every permission mode, `bypassPermissions` included, and for subagents. If nobody answers, the answer is no. If Wayfence itself breaks, the edit is refused.

**Commands on a Mac** run under rules that macOS enforces, for everything the command starts too. The command you see and approve is unchanged. A blocked command fails with "not permitted" and may have done part of its work by then. If you add the file to the plan, Claude runs it again.

Some changes are still found only afterwards: new files that git does not ignore, whatever git itself writes (a checkout stopped half-way would leave a mess), and programs that were already running, such as Docker. You can add those files to the plan, keep them, or have them put back. Nothing is put back without your yes, and never over work you had not committed.

## Where the plan is kept

Wayfence puts nothing in your repo, so there is nothing to commit or ignore. It keeps the approved plan itself, in Claude Code's plugin storage on your computer.

- Each working folder has one plan. Approving a new one replaces it for good. Use git worktrees for two tasks at once.
- The fence stays on after `/clear`, in new sessions, and when you switch branches or undo the work. `/fence off` or `/fence done` lifts it. Claude is told that this is not a yes to what you kept out before; ask for that change if you want it after all.

## When commands are only checked afterwards

`/fence status` says which it is, and why. The block is left out:

- on Linux and Windows
- while Claude Code's own sandbox is on, because one cannot run inside the other
- if you set `CLAUDE_CODE_SHELL_PREFIX` yourself, because the block uses that variable while a command starts
- if the plan is spread over so many folders that the rules would slow every command down

A program that brings its own sandbox, such as Chromium in browser tests or `swift build`, may refuse to start inside the block. Turn off **Stop commands first** if you hit that.

## Pull request maps

- It shows a reviewer where to look first. The groups and the sentences are Claude's: Wayfence checks that every changed file is named, not that Claude judged it well. The line counts beside each group help you to spot a large change under "routine".
- A recorded run shows what ran and how often, not in which order. Python gives no counts. For a script such as `npm test`, Wayfence reads `package.json` to find the test tool. If it is hidden behind another one, such as Nx, name the tool itself: `/map run npx jest`. A run is stopped after ten minutes. Code that a test starts in a separate program, such as a server, can be missed and is then shown as `not run`.
- Only commits count. `/map pr` tells you how many uncommitted files are left out.
- Posting uses GitHub's `gh` with the account that is active there, and changes only the part between Wayfence's two marks. On other hosts, use `/map pr copy`.
- A map from somebody else's pull request is their text. Wayfence checks its places against the commit it was drawn for, when you have that commit, and never passes its words to Claude as yours.

## Known gaps

Wayfence keeps an agent from drifting. **It is not a security boundary.**

- While a plan still waits for your yes, a tool of an MCP server that changes files is not stopped.
- Commands can change files that git ignores, or files outside the repo (Wayfence's own saved plan included), without being noticed.
- If you edit a file while a command runs, or while one is left running in the background, Wayfence cannot tell your change from Claude's.
- On a Mac, a command left running keeps the rules it started with, even after you add a file to the plan or lift the fence. Restart it, for example a dev server.
- On a Mac, in a folder with nothing planned, a command can make a new file but cannot change or remove it again, unless git ignores it.
- A command left running can write after the last check of a turn. It is caught at the next command or the end of the next turn.
- In a folder without git nothing can be compared, so every command that is not read-only asks you first.
- Claude Code can unload all installed mods if they crash repeatedly. The fence is then gone until you restart it or run `/reload-plugins`.

## Settings

In `/config`:

- **Stop commands first** (on): stop a command before it changes a file outside the plan. macOS only.
- **Strict mode** (off): while the fence is on, ask before every command that is not read-only.
- **Editor**: what `o` opens files with, such as `code` or `nvim`. Empty means `VISUAL`, then `EDITOR`, then VS Code.

## Develop

```sh
claude plugin validate --strict .
claude plugin test .
claude --plugin-dir .
```

There is no build step. `hooks/vendor/dagre.js` is [dagre](https://github.com/dagrejs/dagre) bundled once; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). How it all should behave is in [SPEC.md](SPEC.md).

MIT licence.
