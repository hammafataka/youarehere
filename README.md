# Wayfence

**Claude draws its plan as a map in your terminal. You approve it, and Wayfence asks you before Claude goes outside it.**

![Claude proposes a plan as a map, it is approved, and a command that would change a file outside the plan is stopped](docs/demo.gif)

A mod for [Claude Code](https://code.claude.com). It runs on your computer and puts nothing in your repo.

## Install

You need Claude Code 2.1.358 or later. Tested on macOS only.

```text
/plugin install wayfence --marketplace hammafataka/wayfence
```

## Maps

| Command | What it does |
| --- | --- |
| `/map how does login work` | Draw a map of the code. Dashed boxes are guesses |
| `/map board how does login work` | Explain it step by step |
| `/map run npx jest <test file>` | Show which boxes a test really ran |
| `/map pr` | Map what your branch changes. `/map pr copy` copies it as text |
| `/map`, `/map list`, `/map open 2` | Go back to the last map, or an earlier one |

Experimental: `/map pr post` puts the map in a GitHub pull request, and `/map pr 12` opens it from there.

<details>
<summary>See a board and a pull request map</summary>

![Login explained in six steps, then a look inside one box](docs/board.gif)

![A branch with 78 changed files as a map of ten boxes](docs/pr.gif)

</details>

## Plans

| Command | What it does |
| --- | --- |
| `/fence make login faster` | Ask Claude for a plan. Press `a` to approve it |
| `/fence status` | What is allowed, and what changed outside it |
| `/fence off`, `/fence on` | Lift the fence, put it back |
| `/fence done` | Finish the task and lift the fence |

When Claude needs a file outside the plan, Wayfence asks you and shows Claude's reason. You add the file to the plan or keep it out.

## Keys

Ctrl+X, then Tab moves you into the map. Esc takes you back to the chat. The keys are listed below the map: `o` opens the code, `w` asks why, `e` asks for a change, `z` goes inside a box.

## Limits

Wayfence keeps Claude from drifting. **It is not a security boundary.**

- Edits are stopped before they happen. Commands are too on macOS, except for new files and what git itself writes. Those, and all commands on Linux and Windows, are checked afterwards.
- Commands can change files that git ignores, or files outside the repo, without being noticed.
- While a plan waits for your approval, MCP tools that change files are not stopped.
- Browser tests or `swift build` may not start while the fence is on. If so, turn off **Stop commands first** in `/config`.

## Develop

```sh
claude plugin validate --strict .
claude plugin test .
claude --plugin-dir .
```

MIT licence.
