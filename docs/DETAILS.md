# stacklight in detail

## Switches

Set them in the environment Claude Code starts with (for example the `env` block of `settings.json`).

| Variable | Effect |
|---|---|
| `STACKLIGHT=off` | No marks at all; titles are left as they are. |
| `STACKLIGHT_TRACE=off` | No trace file (see below). |

The earlier names `SHINGO=off`, `SHINGO_TRACE=off`, `CHATLIGHT=off`, `CHATLIGHT_TRACE=off`, `TITLE_STATUS=off`, `TITLE_STATUS_TRACE=off`, `MAKARASTY_TITLE_STATUS=off` and `MAKARASTY_TITLE_TRACE=off`
still work.

## What leaves the machine

What a chat needs from you is told from facts wherever there is one: a running turn, an open dialog, a closing question, an error, agents and
shells in flight, a card you have not clicked. Only what no fact can tell is read by a model: **one short Opus call** after a turn ends (through
your own Claude Code session, the same account that runs the chat). It reads the chat's last message (up to 3000 characters; a longer one is cut to its
first 1200 and last 1800) and, only when an earlier question, step or stop still stands, that text (up to 700) and what began the turn (up to
600); your last prompt (up to 600) while a page waits on you. Nothing else is sent, and the plugin talks to no other service.

No call is made when the answer is already clear: a turn that ended on a question, was interrupted or ended with an error, or a short final (under 60
characters, such as «Done.») with nothing running and nothing open. A call that fails leaves what the facts say and is tried again up to five times.

**Trace.** To explain a wrong mark afterwards, the plugin keeps its last 300 decisions in
`<Claude config dir>/stacklight/<session>.<copy>.jsonl` (`CLAUDE_CONFIG_DIR`, else `~/.claude`). A row says which mark
was chosen and why, and the label rows hold the last 160 characters of the final message. The files stay on your
machine; delete them any time, or turn them off with `STACKLIGHT_TRACE=off`.

**State.** What each chat is doing and waits for is kept in `state/<chat>.json` in the same folder, with the text of an open question or
step. The marks rest on it, so `STACKLIGHT_TRACE=off` does not turn it off; `STACKLIGHT=off` does. Deleting a file only makes the
plugin read that chat's transcript once.

**How well it does.** Measured on 2026-12-23 by replaying recorded turn ends of real chats through the new code, against a reader who labelled each one
without seeing any mark. On 221 rests of the day used for tuning, wrong marks fell from 101 to 10. On 222 older rests, from 52 to 29. Both count a step that
waits behind the chat's own work as 🟣, the order since 1.1.1. Under the order of 1.1.0 the older set went from 39 to 24, and a second
blind reader took the disputed ones: 16 of 27 right as shown, 7 a matter of opinion, 4 wrong (two missing marks, two 🟣 too many).
Limits: the texts and the timing are real, but which shells still ran was partly reconstructed, and all chats are one person's.

## Details worth knowing

- A chat started by Kaguya, a second-opinion plugin the author uses alongside, is left unmarked on purpose: it holds an
  answer and waits on nobody. The rule only matters if you run a plugin that opens its chats with the same role line.
- [`STATES.md`](STATES.md) lists every case with its mark, the order of priority and what no signal can tell.
- A page counts as "made for you" when the chat sent a file or published an artifact, or ran a node script named `report.mts` or `shots.mts`
  and it wrote a `.html` page on the Desktop. Other page makers are not recognised by their command; their
  final message is still read by the label.
- A chat that waits for another chat, a queue or a cloud run that reports back is 🟡; until 1.0.12 it was 🟠 (8 of 14 orange marks checked).
- Once per start, a chat looks at the others (one call to the app, no model): a 🟡 title whose process is gone is corrected, and a chat started
  from a card takes that card's 🟣 off its parent. A title you chose yourself is left alone, as the app would ask you first.
- "Mark as read" is noticed by looking: about once a second a marked chat at rest asks the app for its own sidebar dot, and one chat per app
  window asks for those of the marked chats that have no process (it holds a small file in `lead/` for that; the 50 to 100 newest chats
  are covered). No model is involved. The dot also goes when you open a chat, so the app's own record of the chat is read for the time it was
  opened; where that record cannot be found, the mark stays.
- A chat that says it is waiting on something while its own poll (`until … sleep`, `gh run watch`, a monitor) is running
  stays 🟡 instead of 🟠, because the poll will wake it.

## Develop

```
npm install
npm run check        # typecheck (strict, isolatedDeclarations), typed lint, all tests
npm run test:states  # the table's cases and 60 000 random sequences against the pure core, in seconds
npm test             # that and the hook tests: claude plugin test .
npm run label-eval   # runs the label prompt on real turn-end messages through `claude -p` (needs your own cases)
```

The hook types come from `.claude-plugin/types/` (the engine's type definitions), which is git-ignored. If it is missing,
copy that folder from another plugin checkout that has it. CI (Windows, macOS, Linux) runs everything that needs no such types.

The label eval reads `.cache/label-cases.jsonl` (git-ignored, because real chat text must not enter the repository).
One case per line: `{"id": "...", "asked": "<the prompt that began the turn>", "final": "<the last message>", "want":
"DONE|ANSWER|ACTION|STUCK|RUNNING"}`, with optional `"page": true` and `"running": true`.

Layout: [`hooks/state.ts`](../hooks/state.ts) decides every mark: one pure function from a state and an event to the next state, and one from a state
to its mark. A new event or label that is not handled fails the typecheck. [`hooks/stacklight.ts`](../hooks/stacklight.ts) turns the engine's events into these and writes the
title; [`hooks/facts.ts`](../hooks/facts.ts) reads facts out of tool results and lists; [`hooks/app.ts`](../hooks/app.ts) talks to the app and the
files; [`hooks/stacklight-label.ts`](../hooks/stacklight-label.ts) is the label prompt. Tests: `tests/states.spec.ts` (the table), `hooks/stacklight.test.ts`
(the hook against a fake app), `scripts/label-eval.ts` (the prompt on real messages). Changes are in [`CHANGELOG.md`](../CHANGELOG.md).

**Why TypeScript inside the engine and not a separate program:** the app's title tools exist only inside the engine, and a program started for each event
costs a process start: on a busy Windows machine the median of 15 starts was 0.5 s for `git --version` and for a small system tool, 0.7 s for `node -e 0`.
