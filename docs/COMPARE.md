# Where the comparison comes from

Every cell of the table in the [README](../README.md) was read from the other project's own docs, README or issue
tracker on 2026-12-21. None of them was installed or run for this. If a cell is wrong or out of date, open an issue with
a link and it will be fixed.

| Tool | Where you see it | What it tells you | Windows | Claude desktop app chats | Source |
|---|---|---|---|---|---|
| stacklight | the mark is in the chat's real title | 🟡 working, 🔵 an answer, 🟣 a step only you can do, 🟠 stuck, 🔴 error, none | built and used on Windows | it renames desktop app chats | [the README](../README.md) |
| Claude's own dots | the app's own sidebar | no official legend; users report blinking (running), yellow or amber (needs input), blue (unread), grey (idle) | the app has a Windows download | it is the app | [#59740](https://github.com/anthropics/claude-code/issues/59740), [#68464](https://github.com/anthropics/claude-code/issues/68464), [#71587](https://github.com/anthropics/claude-code/issues/71587), [#72468](https://github.com/anthropics/claude-code/issues/72468), [#73553](https://github.com/anthropics/claude-code/issues/73553), [#74119](https://github.com/anthropics/claude-code/issues/74119) |
| `claude agents` | a full-terminal screen | Working, Needs input, Idle, Completed, Failed, Stopped; `--json` has `waitingFor` | supervisor documented for macOS and Linux | terminal sessions only | [agent view docs](https://code.claude.com/docs/en/agent-view) |
| ClaudeTray | a tray panel above the Windows clock | working, waiting for you, new reply, steps to run; answers questions and permissions | Windows 10 and 11 only | claude.ai chats and Claude Code sessions; desktop app chats experimental | [README](https://github.com/mapmodelers/ClaudeTray) |
| Pinch | menu bar icon, taskbar | done, waiting for approval or a question, working | macOS 14+ and Windows 10/11 | "Claude desktop app (Code tab)" listed | [README](https://github.com/jhk0317/pinch) |
| agent-notifications | notifications of the operating system | separate ones for a question, a plan, an error, done; nothing stays on screen | Windows 10 or newer, needs Git Bash | not addressed | [README and docs](https://github.com/777genius/agent-notifications) |
| Open Island | the macOS notch | questions apart from permissions | macOS 14+ | desktop app sessions listed | [README](https://github.com/Octane0411/open-vibe-island) |
| cmux | a terminal app of its own | a blue ring and an unread badge when an agent waits | a macOS app | its own terminal only | [README](https://github.com/manaflow-ai/cmux) |
