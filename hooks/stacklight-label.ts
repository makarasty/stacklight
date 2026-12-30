// The status label of stacklight.ts: the prompt one short model call reads a turn's final message with. Its own file so
// scripts/label-eval.ts can run the same text through `claude -p` without loading the hooks module.

import type { Label } from './state.ts'

// The final message is read by one model label, in any language: words alone cannot tell "pushed" from "the commits
// wait locally for the last chat to push them" (the 2026-12-09 chat he showed kept no mark).
export const STATUS_SYSTEM = `You read the last message a coding assistant wrote to a person at the end of its turn. The message can be
in any language or a mix (Russian, Ukrainian, English, voice dictation). He runs many such chats and opens one only when its
mark calls him: decide what this chat needs from him now. Calling him for nothing is the worst mistake; the second worst is
missing a chat whose work he holds up. Judge what the message does, not which words it uses. Answer in one line: first what
work of this chat stays undone until he does something (at most 12 words, or "nothing"), then " | " and exactly one label.

DONE     Nothing is needed from him now: the task is finished, or this is only an answer, an explanation, a status or a note.
         Also DONE:
         - extras he may take or skip ("if you want", "optional", "not urgent"), a side decision that holds no work of this chat;
         - a look only to be sure ("open it and check that all is in place"), what was not checked, items recorded for later;
         - a step only for later or only in some case ("when the build ends, restart the app", "if a mark is wrong again, send a
           screenshot"), and how things behave ("it goes away after your next message there", "in other chats run X too");
         - finished work of this chat whose commits another chat will push, work handed to another chat that now owns it;
         - a relay that passed the word on, or a summary of other chats: a question, a pause or a click that waits in another chat
           is that chat's own, however it is worded ("three chats wait for your «go on»");
         - a text, prompt or command he asked for, delivered for his own use;
         - an offer to archive or close this chat, whose work is finished;
         - a chat paused because he asked (for the night, to switch the computer off, a mode where it only collects notes until his
           codeword): "write «go on» when you are back" calls him to nothing.
ANSWER   Work of this chat is held until he answers, chooses or approves something here, asked now with or without a question
         mark ("say which one", "жду твоего слова", "нужно ваше «да»"), or the message ends on an offer whose next step
         is the rest of the task he gave and waits for his word.
ACTION   Something real stays blocked or undone until he does a step himself outside this chat, and he can do it now: run a
         command, sign in, change a setting, open a page or links made for his choice or approval and answer on them, press something in
         another app, send a text it wrote for him, tell someone something. True also when the rest of the work is finished.
WAITING  Its own task is not finished, he is not needed, and something outside will wake it: another chat, a coordinator, a queue
         or a cloud run that reports back, the end of a pause that another chat announces ("жду исправленный коммит от чата X").
RUNNING  It says its own background work (agents, tests, a build, a poll) still runs and it goes on by itself when that ends.
STUCK    Its own task is not finished, nothing is asked, and nothing will wake it: it stopped on a refused command, a failing
         test or CI, missing access, or left planned steps undone. Also when another chat must finish first but nothing says that it waits,
         was promised word or will go on by itself then: nobody will wake it.

A question or a needed step inside a longer report still counts, wherever it stands. "Nothing is needed from you" in the message
settles it, unless the same message also asks for something its work is held by.
Notes before the message may tell of a page made for him, a card he has not clicked, an earlier question or step, or background work.`
// 2026-12-23, 137 real turn ends labelled blind beforehand: opus called the person for nothing 0 times, sonnet 9, at the same effort.
export const STATUS_MODEL = 'opus'
// Naming what stops first makes the label judge the need, not the wording: a bare label read an optional look as a needed step.
export const STATUS_TOKENS = 150
const LABELS: readonly Label[] = ['DONE', 'ANSWER', 'ACTION', 'STUCK', 'WAITING', 'RUNNING']
/** The label a reply ends on; the words before it may hold a label's name too. */
export const labelIn = (reply: string): Label | undefined => {
  const last = reply.toUpperCase().match(/\b(?:DONE|ANSWER|ACTION|STUCK|WAITING|RUNNING)\b/gu)?.at(-1)
  return LABELS.find((l) => l === last)
}
// A page the person was shown stays 🟣 only while the final says it still waits: on 2026-12-14 five finished chats kept
// 🟣 because only pasted page answers took it off («письмо мы уже отправили, задача закрыта»; a report with no questions).
const PAGE_NOTE = `Note: in this turn or an earlier one the assistant made a page or file, and no answers from it have come back. Answer ACTION if
it was handed to him and still waits for his answers or approval, even when the last message is about something else. A page not
handed over yet (its own agents or checks still work on it), one that only shows finished work, or one he has dealt with does not count.
`
// Short finals with work in flight ("Жду результата пуша.") went unlabelled and showed no mark (11 of 102 turn ends,
// 2026-12-11..14); the note tells the label that something of the chat's own still runs.
const RUNNING_NOTE = `Note: something this chat started in the background is still running. RUNNING fits when the last message says the chat goes on
after it; a dev server or a watcher left running is no such work, and a finished task stays DONE.
`
// 2026-12-22: a chat asked «можно запускать тесты?», another chat answered it, and the finished work kept 🔵, since only the
// person's own message took a question off. A question he alone can answer still has to outlive an unrelated turn.
// 2026-12-23: a restart after a compaction lost the question's text, and 🔵 then stayed whatever the chat said: 122 of 143 blue
// turn ends in 14 hours. The purple of a step had the same fault. Both are now judged at every turn end, with or without the text.
// 2026-12-23: one label could not say "the question still waits" and "tests run" at once, and a progress line took the question off.
// So the label is judged from the last message alone, and what was open before it gets a word of its own.
export type Told = { kind: 'question' | 'step' | 'stop'; text: string; seen: boolean }
const EARLIER = {
  question: `asked the person a question. OPEN while it still waits on him, also when the last message is a progress line about something else:
other work going on, or tests running, does not settle it, and one that asks how he likes or whether he accepts a result is OPEN until he has
said so. SETTLED when another chat or an event answered it, the chat went ahead with the very thing it had asked about, it was only an
offer or an optional look, or the last message tells him that nothing is needed from him`,
  step: `told the person to do a step himself. OPEN while that step is still needed and nothing shows that he did it, turned it down or
may skip it, also when the last message is about something else. SETTLED when it is done, was only an offer or an optional look, or the
last message tells him that nothing is needed from him`,
  stop: `stopped with its own work unfinished. OPEN while that work is still undone and nobody else has taken it over, also when the last
message is a short line about something else. SETTLED when it is done, goes on again, or was given away`,
}
const earlierNote = ({ kind, text, seen }: Told, began: string): string => `Note: earlier this chat ${EARLIER[kind]}.
Judge the label from the last message alone, as if this note were not there, then add " | OPEN" or " | SETTLED" for the earlier matter:
"tests still run | RUNNING | OPEN".
The earlier message:
${text.slice(-700)}

${seen ? 'What he has written since' : "What began the turn that ends now (not the person's words)"}:
${began.slice(0, 600)}
`
/** Whether the earlier matter still stands, undefined when the reply does not say. */
export const stillOpen = (reply: string): boolean | undefined => {
  const last = reply.toUpperCase().match(/\b(?:OPEN|SETTLED)\b/gu)?.at(-1)
  return last === undefined ? undefined : last === 'OPEN'
}
// A card is a click he may make at any time and the hook counts it by itself: read as a step it outlived the click.
const CARD_NOTE = 'Note: a card that starts another chat waits for his click. It is counted elsewhere: label the rest as if it were not there.\n'
export const statusPrompt = (asked: string, final: string, page = false, running = false, open?: Told, card = false): string => {
  const body = final.length > 3000 ? `${final.slice(0, 1200)}\n…\n${final.slice(-1800)}` : final
  const notes = `${page ? PAGE_NOTE : ''}${running ? RUNNING_NOTE : ''}${card ? CARD_NOTE : ''}${open === undefined ? '' : earlierNote(open, asked)}`
  // His own message is shown only beside a page, where it can close it. Elsewhere «что от меня надо?» alone turned a list of
  // optional things into a needed step: 3 of 3 runs, and none of 3 with another question before the same answer (2026-12-22).
  const his = page && open === undefined ? `The person's last message:\n${asked.slice(0, 600)}\n\n` : ''
  return `${notes === '' ? '' : `${notes}\n`}${his}The assistant's last message:\n${body}`
}
// The five marks stacklight.ts puts before a title, for a script that reads titles without loading the hooks module.
export const STATUS_MARKS: RegExp = /^(?:(?:🟡|🔵|🟣|🟠|🔴)\s*)+/u
