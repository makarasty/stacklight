# Changelog

## 1.2.2 (2026-12-30)

- **A mark taken off by hand goes in about two to three seconds,** not four to five.
- **Opening the chat right after "Mark as read", to see the mark go,** no longer keeps the mark. Of the owner's first three clicks two were lost that way.

## 1.2.1 (2026-12-30)

- **"Mark as unread", then "Mark as read" works at once** in the chat on screen. After a reload or a start it was ignored for the first ten seconds.
  The log now tells why a mark stayed when its dot went.

## 1.2.0 (2026-12-30)

- **Take a mark off by hand.** Right-click the chat in the sidebar and choose "Mark as read" or "Mark as completed": the mark goes a few seconds
  later, and the question, step or page it stood for no longer counts. A chat that is read already is marked unread first, then read. Opening
  the chat, or coming back to the window that shows it, leaves the mark.

## 1.1.2 (2026-12-30)

- **An offer to archive a finished chat is no question.** The app has a finished chat ask "Archive this chat?", and three of them called you
  with 🔵. The offer no longer counts, in the closing box or as the last line of the message.
- **Stale marks of closed chats are corrected again.** The first chat you open puts right the marks of chats that died, but with about 200 chats
  the engine cut their list and nothing was corrected: a 🟡 stood for six days. A shorter list is asked for now, and the log tells what was seen.
- **A chat whose title may not be changed** no longer keeps a page as waiting long after the work is done: its last message is read when it
  opens next.

## 1.1.1 (2026-12-23)

- **A step for you is 🟣 at once,** also while the chat's own tests or agents still run; 1.1.0 showed 🟡 until they ended. In the recorded chats a
  step waited unseen behind that yellow 31 times, up to two hours. A page the message has not handed over yet stays 🟡.

## 1.1.0 (2026-12-23)

The marks are no longer guessed back from the title and the last message. What a chat does and waits for is one written state, and one
function gives its mark; [the table of all cases](docs/STATES.md) is the specification, and each of its rows has a test.

- **The state outlives the process.** It is kept in a small file per chat, so a restart, a crash or an update of the plugin goes on from what is
  known. The blue that came back after a restart and never went was 71 of 87 wrong marks on the worst day.
- **An earlier question, step or stop is judged apart from the last message.** "Tests still run" no longer takes a question off, and a step you have
  not done keeps its 🟣 when you write about something else.
- **A chat cut off by a crash or a power cut** is corrected by the first chat you open, not only when you open it itself.
- **A card you started** takes its 🟣 off at once: the started chat tells the one that proposed it. The two-minute check for it is gone.
- **Its own work comes before a step for you:** 🟡 while it runs, then 🟣.
- A counted wait loop, a plain timer and a long poll count as the chat's own wait; a wait that ends in starting a server does not.
- Tests now also run on Windows, macOS and Linux in CI.

## 1.0.13 (2026-12-23)

- **An update no longer turns working chats orange.** Open chats load a new version by themselves, and the fresh copy did not know that the
  chat's tests or builds still ran: six chats went 🟠 when 1.0.12 arrived, and one short "waiting for the screenshots" was read as a request
  to you. Whether own work runs is now kept over a reload, or asked of the app when nothing is kept; it is lost with the process, as the work is, so a chat cut off by a closed app
  still turns 🟠.

## 1.0.12 (2026-12-23)

Every colour was checked on 316 real turn ends, labelled blind by readers who did not see the marks.

- **Blue that never went.** A restart after a compaction lost the question's text, and 🔵 then stayed whatever the chat said. The text is
  now kept in a file, and a question is judged at every turn end, with or without it.
- **Purple that never went.** A step stayed 🟣 until your own message, even once it was done. It is judged at every turn end too. Advice,
  optional extras and steps that wait in another chat no longer count as a step.
- **Purple over running work.** A card waiting for your click hid that the chat was still working. It is 🟡 until its work ends.
- **Orange only for a real stop.** A chat that waits for another chat, a queue or a cloud run is 🟡. A chat you paused yourself has no mark.
- **A turn cut off right after a question** is 🔵; it showed no mark.
- **A chat opened with a mark on it** is read once more, so a wrong mark goes without a message from you.
- The label is read by Opus instead of Sonnet, one short call of about a second.

## 1.0.11 (2026-12-23)

- **A question another chat or an event settled** no longer keeps 🔵. A chat asked "may I run the tests?", another chat answered,
  the work was finished and pushed, and the mark stayed, since only your own message took it off. A turn you did not begin now
  has the open question read next to its last message: 🔵 stays while the question still waits on you.

## 1.0.10 (2026-12-22)

Two chats showed 🟣 while they said nothing was needed.

- **A card started as a cloud session** no longer counts as waiting for your click. The app words that notice in its own way, and
  only the local wording was known.
- **An optional look at finished work** ("open it and see that your tabs are there, I have a copy if not") and extras you may
  skip leave no mark. A step something waits for is still 🟣.
- **The label names what stops without you before it picks a mark,** and no longer reads your own message unless a page waits:
  the question "what do you need from me?" alone turned a list of optional things into 🟣.

## 1.0.9 (2026-12-22)

What waits on you stays marked until you act. Every case below lost or hid a mark before; each has a test.

- **Turns you did not begin** (another chat's message, a timer, a background task) no longer take off 🔵, or a 🟣 for a step
  such as "run this command", even when such a turn starts before the label came back or ends on an error or a stop. A 🟠 or 🔴
  goes when such a turn finished the work.
- **A step or question named while agents still run or beside a card** is remembered and shown once those are done. This adds one
  small model call to such turns.
- **The engine's own compaction** no longer clears the mark, only your `/compact` does (3 marks were lost so on 2026-12-21).
  `/clear` clears it too, and a label still on its way then no longer brings the old mark back.
- **A step only for later** ("nothing needed now; restart the app when the build ends") is no longer 🟣.
- **A failed label call or rename** is tried again instead of leaving no mark or an old one.
- **Dialogs:** a permission prompt, a plan to approve and a session offer show 🔵 while they wait, and a call running
  beside an open question or permission prompt no longer hides it, nor does one failed look at the app.
- **After a restart** a leftover 🟡 also looks for a waiting card, question or page, and a chat that waited for agents which
  died with the app is 🟠. A chat woken by another chat at that moment keeps its mark. A card or page hidden under another mark
  is found again, and a 🟣 with neither behind it is a step that your next message answers, no longer taken for an unread page.
- **A message to a chat whose process has to start** turns it 🟡 as soon as the app says it runs, not only when the turn begins
  (up to 45 s later on a busy computer).
- An interrupted turn keeps a page or card that still waits. An error after a sent-back Stop is 🔴, not 🟡. A wake-up the chat
  scheduled for itself counts as its own work; a repeating schedule does not hide a 🟠. A card is looked up for as long as its mark shows, not for one hour.
- **Known limit:** the app refuses to rename a Code Mode chat that has been in Auto, so those chats have no marks. The refusal
  is written to the trace (`"at":"off"`), so a missing mark can be explained.

## 1.0.8 (2026-12-22)

A chat that waits on you keeps its mark when you open it again.

- Every mark was cleared when a chat's process started, so opening a chat the next day took off the sign that it needed you
  (7 traced chats had lost a mark this way). 🔵, 🟣, 🟠 and 🔴 now stay until a turn, a `/compact`
  or a started card changes them, and the open question, page or card behind them is remembered too.
- Only 🟡 is decided again at the load, as its turn may have died with the old process: 🟠 when the turn was cut off, else what
  the last message says; it stays 🟡 while an agent really runs.

## 1.0.7 (2026-12-21)

Ready for a public repository. No behaviour change.

- The README install section no longer says the repository is private.
- Test fixtures that quoted real chats are replaced with made-up texts of the same shape; code comments say the reason in
  plain words instead of quoting a person; links to a private repository and mentions of private tools are gone.
- The comparison table says where each tool shows its status and what it tells you, for eight tools, rechecked
  2026-12-21 with sources in `docs/COMPARE.md`; Claude's own dots get a check mark and a note on when they are wrong.

## 1.0.6 (2026-12-21)

A chat that ended on a session card nobody started shows 🟣.

- A card (`start_session` own_initiative) waits for your click, so the chat is marked 🟣 whatever its last message says;
  before, the label read that message and could show no mark at all. Your click begins no turn in that chat, so while the
  mark is up the sessions it started are looked up every 2 minutes for an hour; the mark goes once the card has started,
  or at the chat's next turn that says so, or when the chat dismisses or starts the card itself.
- A proposed card is no background work of the chat's any more: only a session that really started is.

## 1.0.5 (2026-12-16)

The README picture matches the app. No behaviour change.

- Redrawn after a screenshot of the sidebar on Windows 11: its dark ground, the project name with the chevron, the app's own
  grey dot on a running chat, a typeface with the widths of Segoe UI, and the circles shaded as Windows 11 paints them.

## 1.0.4 (2026-12-16)

A README that shows the marks first. No behaviour change.

- **README:** a picture of the sidebar with every mark explained (light and dark), a comparison with four other ways to see
  which chat waits, then install and the table of marks. The comparison's sources are in `docs/COMPARE.md`.
- **Moved, not cut:** the switches, the exact limits of the model call, the trace file and the development notes are in
  `docs/DETAILS.md`.

## 1.0.3 (2026-12-16)

Renamed to stacklight, the signal tower with coloured lamps on a factory machine, from shingo. No behaviour change.

- **Switches:** `STACKLIGHT=off` and `STACKLIGHT_TRACE=off`. The older `SHINGO*`, `CHATLIGHT*`, `TITLE_STATUS*` and
  `MAKARASTY_TITLE_*` names are still read, so existing settings keep working.
- **Trace folder** is `<config dir>/stacklight/` now; rows already in `<config dir>/shingo/` are left where they are.
- **Files:** `hooks/stacklight.ts`, `hooks/stacklight-label.ts`, `hooks/stacklight.test.ts`.

## 1.0.2 (2026-12-15)

Renamed to shingo (信号, "signal / traffic light"; also Shigeo Shingo of the Toyota production system), from chatlight. No
behaviour change.

- **Switches:** `SHINGO=off` and `SHINGO_TRACE=off`. The older `CHATLIGHT*`, `TITLE_STATUS*` and `MAKARASTY_TITLE_*` names are
  still read, so existing settings keep working.
- **Trace folder** is `<config dir>/shingo/` now; rows already in `<config dir>/chatlight/` are left where they are.
- **Files:** `hooks/shingo.ts`, `hooks/shingo-label.ts`, `hooks/shingo.test.ts`.

## 1.0.1 (2026-12-15)

Fixes from two independent reviews; each has a test that failed before.

- **Title race:** the transcript is read before the title, so no await sits between reading the title and renaming; a title
  the app or another hook set meanwhile is no longer written over with the old one.
- **Other plugins' calls:** only the model's own tool calls (`next.origin` is the engine) count as work. This hook's own title
  calls and another plugin's `get_session` no longer turn an idle chat 🟡. A rename by another plugin still re-applies the mark.
  (The test harness cannot raise a call from a foreign plugin; the own-call path is covered by every title test.)
- **Background work:** when the turn's Stop hook listed `background_tasks`, that list is the truth; the chat's own background
  calls stand in only when it listed none. A Stop that omits the list clears the earlier snapshot. A Stop check that sent the
  chat back is read from the Stop hook's own result (the old check on `turn.complete`'s result could never be set).
- **Waiters:** loops whose sleep is on another line count; `gh run watch` and `gh pr checks --watch` count by the command;
  `while true` and `while :` never do; the description's «Wait…» counts only for a command that sleeps.
- A question the label found (ANSWER, no «?») stays 🔵 over a following task-notification turn.
- Kaguya's own chat is told by the session's first message only; a later prompt quoting her role line changes nothing.
- Page answers clear 🟣 only once the prompt really entered (another hook may drop it).
- A rename error that is no decline («temporarily unavailable») no longer switches the chat off for good; it is tried at the
  next write. A consent decline or a refusal still does.
- `label-eval --runs` must be a whole number, 1 or more, else a usage error (exit 2).

## 1.0.0 (2026-12-15)

chatlight is its own plugin and repository. It moved out of makarasty-tools 1.20.163 (makarasty-claude), where it
was `tools/hooks/title-status.ts`; the marks, the rules that choose them, the label prompt and the tests are unchanged.

- **Switches:** `CHATLIGHT=off` and `CHATLIGHT_TRACE=off`. The older `TITLE_STATUS=off`, `TITLE_STATUS_TRACE=off`,
  `MAKARASTY_TITLE_STATUS=off` and `MAKARASTY_TITLE_TRACE=off` are still read, so existing settings keep working.
- **Trace folder moved** to `<config dir>/chatlight/<session>.<copy>.jsonl` (it was under `makarasty/`).
- **Dropped what only makarasty-tools used:** the exported `chatFacts` (the phone's finish line asked for it) and the state
  behind it (whose chat it is, the recap, the turn length), and the one `get_session` lookup of the parent and pinned
  flags. No mark depends on them: every desktop chat is marked, as before.
- The label eval is `scripts/label-eval.ts` and reads `.cache/label-cases.jsonl`.
