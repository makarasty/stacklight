# Every state a chat can be in, and its mark

This table is the specification. [`hooks/state.ts`](../hooks/state.ts) is the only place that decides a mark, and
`npm run test:states` fails when a row here has no test of the same id, or a test names a row that is not here.

## One order of priority

The first line that is true gives the mark.

| # | True now | Mark |
|---|---|---|
| 1 | A dialog is open (a question, a plan, a session offer, a permission prompt) | 🔵 |
| 2 | A turn runs, or the app says one is about to | 🟡 |
| 3 | The last turn broke off with an error | 🔴 |
| 4 | A question to the person is open | 🔵 |
| 5 | The last message is being read (a few seconds) | 🟡 |
| 6 | A step only the person can do is open: a named step, a page, a card | 🟣 |
| 7 | The chat goes on by itself: its own work is in flight, or something outside will wake it | 🟡 |
| 8 | It stopped with work left | 🟠 |
| 9 | Nothing of the above | none |

Why 4 and 6 are above 7: he can answer or do the step while agents run. Until 1.1.0 the chat's own work hid a step: 31 times in the recorded
chats, up to two hours at a time. The author chose 🟣 at once on 2026-12-23.

## What is a fact and what is read

A fact comes from an event of the engine or a field of the app. Only what no fact can tell is read by the model from the
last message: whether a finished message still needs the person, whether running shells are work or a server left on, and
whether an earlier question or step is settled. Its answer never overrides a fact:

- live agents, workflows, monitors, polling shells and one-shot wake-ups are 🟡 unless a question or a step waits on the person;
- "it goes on by itself" with nothing in flight is 🟠, unless the message names who outside will wake it;
- when it cannot be read, only the facts count, and the reading is tried again later.

A reading answers two things apart: what the last message says, and whether an earlier question, step or stop is still OPEN or
SETTLED. When it does not say, the earlier matter stands and is judged again at the next turn's end.

The state is one small file per chat (`<config>/stacklight/state/<chat>.json`), written after each change and read when a process or a new
copy of the plugin starts. So both go on from what is known, not from the colour in the title. Only a chat's own process
writes its file.

## A turn

| Id | When | Mark | Signal |
|---|---|---|---|
| T1 | A turn starts, whoever began it | 🟡 | `turn.start` of the main loop |
| T2 | A tool runs, a subagent's turn starts or ends inside it | 🟡 | nothing changes; `agentId` is set on a subagent's events |
| T3 | The person writes into a running turn | 🟡 | `prompt.submit` with a `turnId`; it answers what was open |
| T4 | A turn ends and nothing waits | none | `turn.complete`, read as DONE, or a short final with nothing open |
| T5 | The final message is being read | 🟡 | a few seconds; a reading that fails ends it |
| T6 | A Stop hook sends the chat back | 🟡 | the Stop result carries `block`; the turn goes on |
| T7 | The person interrupts a turn | none | `isAborted`; a page, a card, or a question he did not answer stays |
| T8 | Interrupted while its agents run on | 🟡 | `isAborted`, `$.agent.list()` |
| T9 | An API error, a refusal, a rate limit | 🔴 | `reason` is not `answer` |
| T10 | The turn after an error ends well | by its end | the last turn's end replaces the error |
| T11 | The app closes in the middle of a turn | 🟠 | aborted and `session.end` within 3 s, or a new process finds the turn unfinished |
| T12 | An interrupted turn whose last words were a question | 🔵 | the text ends on a question |

## Something waits on the person

| Id | When | Mark | Signal |
|---|---|---|---|
| Q1 | A question dialog or a plan to approve is open | 🔵 | the call of `AskUserQuestion` / `ExitPlanMode` has not returned |
| Q2 | It is answered or dismissed | 🟡 | the call returned |
| Q3 | A session offer waits for "new session" or "do it here" | 🔵 | `start_session` with `initiation: offer` has not returned |
| Q4 | A permission prompt is open | 🔵 | `PermissionRequest` nobody decided, and the app says `needs_input` |
| Q5 | Auto mode decides the prompt itself | 🟡 | `PermissionRequest`, but the app never says `needs_input` |
| Q6 | The prompt is answered and the long command still runs | 🟡 | the app no longer says `needs_input` |
| Q7 | Two dialogs, one closes | 🔵 | dialogs are kept by call id |
| Q8 | The final ends on a question, in any script (`?`, `？`, `؟`) | 🔵 | last line of the final |
| Q9 | The closing box asks something or says it is blocked | 🔵 | `wrap_up` with `ask` or `blocked` |
| Q10 | The final asks without a question mark | 🔵 | read as ANSWER |
| Q11 | A question is open and a turn he did not begin ends on something else | 🔵 | read again with the question: OPEN |
| Q12 | Same, but the turn settled it | by its end | read again with the question: SETTLED |
| Q13 | Same, but the reading fails | 🔵 | he has not answered, so the fact stands |
| Q14 | He writes | 🟡, then by the turn's end | a prompt of his; the old question and stop are gone |
| Q15 | A question is open while agents run | 🔵 | priority 4 over 7 |
| Q16 | The closing box offers to archive the finished chat | by the turn's end | `wrap_up` whose first button is `archive` |
| P1 | The final names a step he must do now | 🟣 | read as ACTION |
| P2 | A step is open and another turn ends | 🟣 or by its end | read again with the step: OPEN or SETTLED |
| P11 | A step is open and he writes about something else | 🟣 or by the turn's end | read again with the step and his words; a reading that fails drops it |
| P3 | A page was made or sent for him | 🟣 | a file sent, an artifact published, a report page on the Desktop, read as ACTION |
| P4 | His next message is about something else | 🟣 | the page is read again beside his message |
| P5 | He answered from the page, or the final says it is dealt with | by the turn's end | his answers in the prompt, or read as DONE or STUCK |
| P6 | A card is proposed | 🟣 | the result names a `task_` id |
| P7 | The card is started | by what is left | the app's notice, or the started chat itself at its first start |
| P8 | The card is withdrawn, or a week old | by what is left | `dismiss_task`, `proposal_id`; the app drops a card after a week |
| P9 | A step, page or card is open while its own work runs | 🟣 | priority 6 over 7 |
| P12 | A page was made, but the message only says that the work goes on | 🟡 | read as RUNNING or WAITING: the page is not handed over yet |
| P10 | A step only for later, an extra, a look to be sure | none | read as DONE |

## It goes on by itself

| Id | When | Mark | Signal |
|---|---|---|---|
| W1 | Background agents or workflows run | 🟡 | `$.agent.list()`, the Stop hook's `background_tasks` |
| W2 | A monitor or a polling shell runs | 🟡 | `background_tasks`: type, or a loop with a sleep, or `gh run watch` |
| W3 | A shell runs and the message says it goes on after it | 🟡 | `background_tasks`, read as RUNNING |
| W4 | A shell runs and the task is finished (a dev server) | none | `background_tasks`, read as DONE |
| W5 | A one-shot wake-up is set | 🟡 | `session_crons` with `recurring: false` |
| W6 | Only a repeating schedule is set | as without it | `session_crons` with `recurring: true` is no wait for this work |
| W7 | It waits for another chat, a queue or a cloud run that will wake it | 🟡 | read as WAITING |
| W8 | A hand-back or a task notice begins a turn | 🟡 | `turn.start`; not the person's |
| W9 | It says something runs, but nothing does | 🟠 | read as RUNNING, nothing in flight |
| W10 | Work is in flight and the reading fails | 🟡 | live work is a fact |
| S1 | It stopped on a refused push, red CI, missing access or undone steps | 🟠 | read as STUCK |
| S2 | It stopped, and its own poll still runs | 🟡 | W2 over the reading |
| S3 | It stopped, and a short turn he did not begin ends | 🟠 or by its end | read again with the stop: OPEN or SETTLED |

## The process and the chat

| Id | When | Mark | Signal |
|---|---|---|---|
| L1 | The chat is opened again, nothing had changed | as it was | the state file |
| L2 | The process died in a turn, or while its agents ran | 🟠 | a new process and the state file |
| L3 | The same, seen from outside, before the chat is opened | 🟠, or what waited | another chat's start finds a mark that its file, read as of a dead process, does not give |
| L4 | His message starts the process | 🟡 | the app says it runs before the turn begins |
| L5 | That message never becomes a turn (a command) | as before | the app no longer says so |
| L6 | The plugin is reloaded or updated while a turn or its work runs | 🟡 | the same process: nothing is lost; the app is asked whether the turn and the dialog still last, and the copy before writes no more |
| L7 | The plugin is reloaded, or the app restarted, while a reading is under way or failed | by the reading | the state says a reading is due; it is asked again |
| L8 | No state file: an older version, or a fork | by the reading | a marked title: the transcript is read once; no mark stays no mark |
| L9 | The engine compacts by itself | unchanged | trigger `auto` |
| L10 | He compacts an idle chat, or clears it | none | trigger `manual`, source `clear` |
| L15 | He marks the chat read or completed in the sidebar, without opening it | none | its dot goes from unread, needs input or failed to idle, with no activity and no opening since the dot came |
| L16 | The dot goes because he opened the chat, or came back to the window that shows it | as it was | `lastFocusedAt` in the app's record; the window layout |
| L11 | A second process on a chat another one runs | 🟡 | the app says it runs; the one in use corrects the rest at its next event |
| L12 | A late reading arrives after he wrote | ignored | it names the person's act it was asked after |
| L13 | A late reading arrives in a newer turn he did not begin | adds what waits | its question or step is kept, its rest is not |
| L14 | A chat is archived | unchanged | nothing runs there; opening it again is L1 |

## The title

| Id | When | What happens | Signal |
|---|---|---|---|
| N1 | He or the app renames the chat | the mark is put before the new name | the title is read anew before each write |
| N2 | The chat renames itself | the same | its own rename call |
| N3 | A rename fails (the app is busy) | tried again for about 20 minutes | no answer within 20 s, or a temporary error |
| N4 | A rename is refused or declined, Code Mode after Auto included | the chat is left alone | the app's words |
| N5 | The mark is already right | nothing is written | the title read |
| N6 | A chat of the second-opinion plugin | no mark | its role line in the first message |
| N7 | Switched off, a terminal, a headless run, a cloud chat | no mark | the environment; there is no title to write |
| N8 | Windows, macOS, Linux, any language | the same | paths with either slash; the reading takes any language |

## What no signal tells

- **A dismissed card.** The app reports a started card, never one closed with ✕. It stays 🟣 until the card is withdrawn, a week passes, or he marks the chat read (L15).
- **A step done outside the app** (a command in his own terminal). It stays 🟣 until he marks the chat read (L15) or a later message in that chat shows it, also over the chat's own work.
- **A power cut.** Nothing runs to change the title. The first chat opened afterwards corrects the others (L3).
- **An agent that hung.** The engine lists it as running, so the chat stays 🟡 until it ends or is stopped.
- **An interrupt and a closing app look the same to a turn.** Only the end of the process within 3 s tells them apart.
