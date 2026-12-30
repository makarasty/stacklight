# stacklight

See which Claude chat needs you.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/hero.dark.svg">
  <img alt="A Claude desktop sidebar: a yellow circle means the chat is working, blue asks you something, purple needs you to act, orange stopped halfway, red hit an error, no circle is done" src="docs/readme/hero.light.svg" width="838">
</picture>
</p>

**stacklight shows whether a chat needs an answer, needs you to do a step, or stopped with work left, right in Claude's sidebar.**

| Tool | Where you see it | What it tells you | Windows | Claude desktop app chats |
|---|---|---|:---:|:---:|
| **stacklight** | Claude's sidebar | working, question, a step only you can do, stopped with work left, error, nothing waits | ✅ | ✅ |
| Claude's own dots | Claude's sidebar | ✅ needs input, running, unread, idle¹ | ✅ | ✅ |
| `claude agents` | a terminal screen | working, needs input, idle, completed, failed, stopped² | see ² | ❌ |
| ClaudeTray | Windows tray panel | questions, permissions, steps to run, failures | ✅ only | partly |
| Pinch | menu bar, taskbar | working, waiting, done | ✅ | ✅ |
| agent-notifications | pop-up notifications | question, plan, error, done; nothing stays on screen | ✅ with Git Bash | not documented |
| Open Island | the Mac notch | questions apart from permissions | ❌ | ✅ |
| cmux | its own terminal | a ring and an unread badge | ❌ | ❌ |

<sub>¹ Their states are not documented; these are what users report. An ended chat can still show "waiting for
approval" ([#74119](https://github.com/anthropics/claude-code/issues/74119)), "running" can stay after background work
ended ([#73553](https://github.com/anthropics/claude-code/issues/73553)), a chat waiting on its subagents can look idle
([#71587](https://github.com/anthropics/claude-code/issues/71587)).
² `--json` also tells a permission, a question, a sandbox prompt and a dialog apart; its supervisor is documented for
macOS and Linux. Checked 2026-12-21, [sources](docs/COMPARE.md).</sub>

stacklight decides from hook events and at most one small model call when a turn ends, so it can label a chat wrong too.

## Install

```
claude plugin marketplace add makarasty/stacklight
claude plugin install stacklight@stacklight
```

From a local checkout (the plugin is then read from that folder, so an edit there is live in every new chat):

```
claude plugin marketplace add C:\path\to\stacklight
claude plugin install stacklight@stacklight
```

**Desktop app only.** In a terminal it does nothing. `STACKLIGHT=off` in the environment turns it off.

## When each mark appears

| Mark | Meaning | When it appears |
|---|---|---|
| 🟡 | Working | A turn is running, the chat has its own background work in flight (an agent, a shell, a CI watch), or it waits for another chat or a queue that will wake it. |
| 🔵 | Waits for your answer in the chat | The last message ends on a question, a dialog is open, or work is held until you answer, choose or approve. An earlier question stays 🔵 until you write, or until the chat shows it is settled. |
| 🟣 | Waits for a step only you can do | Open a page or file it made for you, start a session card it proposed, run a command, sign in, send a text. Stays until you do it or the chat shows it is no longer needed. It shows at once, also while the chat's own work still runs. Optional extras, a look "to be sure" and steps only for later do not count. |
| 🟠 | Stopped with work left, asked nothing | A push or a command was refused, CI is red, planned steps are undone, it waits for work of its own that is not running, or the app was closed in the middle of its work. |
| 🔴 | Broke off with an error | The turn ended with an error; it needs a «continue». |
| none | Nothing waits on you | The task is finished or the message was only an answer. An interrupted turn also clears the mark, unless a page or a card still waits or it was cut off right after a question. |

**Take a mark off yourself:** right-click the chat in the sidebar and choose "Mark as read" or "Mark as completed", without opening it. The
mark goes two or three seconds later. If the chat is read already, choose "Mark as unread" first, wait a second or two, then "Mark as read". Just
opening the chat leaves the mark, so a question you have not answered does not get lost.

The mark is written into the chat's real title, so it shows in the sidebar. If the app's
auto-titler renames the chat, the mark is put back. The first rename may ask for your consent in the app; if you decline,
the plugin leaves that chat alone for the rest of the session.

**No marks in Code Mode chats that have been in Auto.** The app refuses to rename such a chat ("This has to be done by hand in
the app"), and the plugin respects that: it stops after the first refusal and notes it in its trace.

When two marks could apply, one written order decides: an open dialog, a running turn, an error, a question, a step for you, its own work,
a stop. [Every case, its mark and the signal behind it](docs/STATES.md) is a table, and each row has a test.

**It survives restarts.** What a chat waits for is kept in a small file on your machine, so opening a chat, restarting the app or updating the
plugin goes on from what is known. If your message is what starts the chat, it turns 🟡 as soon as the app says it runs. After a crash or a
power cut, the first chat you open also corrects the 🟡 of the chats that were cut off.

## What leaves your machine

At most one short model call when a turn ends, through your own Claude Code session: the chat's final message (and your last prompt while a page waits on you, or the question or step the chat still has open),
both cut short. Nothing goes anywhere else. [The exact limits, the trace file, the switches and how to work on
the code](docs/DETAILS.md).

## License

MIT
