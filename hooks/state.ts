// What a chat is doing and which mark that is. Pure: no engine, no clock, no title. Every case is a row of docs/STATES.md, and
// each row has a test of the same id (tests/states.spec.ts).

import { isRecord } from './narrow.ts'

export const WORK = '🟡' // goes on by itself
export const ANSWER = '🔵' // waits for an answer in the chat
export const ACTION = '🟣' // waits for a step only the person can do
export const STUCK = '🟠' // stopped with work left and asked nothing
export const ERROR = '🔴' // the turn broke off with an error
export type Mark = typeof WORK | typeof ANSWER | typeof ACTION | typeof STUCK | typeof ERROR | ''

/** What the model read in a turn's last message (see stacklight-label.ts). */
export type Label = 'DONE' | 'ANSWER' | 'ACTION' | 'WAITING' | 'RUNNING' | 'STUCK'

/** Words that still stand, the turn that said them, and whether the person has written since. */
export type Open = { text: string; turn: number; seen: boolean }
export const KINDS = ['question', 'step', 'stop'] as const
export type Kind = (typeof KINDS)[number]
/** The open words a reading is told of. */
export type About = { kind: Kind; turn: number }

/** A session card the chat proposed: nothing runs until the person clicks it. */
export type Card = { id: string; title: string; at: number }
/**
 * What of the chat's own is in flight: `sure` wakes the chat when it ends (agents, workflows, monitors, polling shells, a one-shot
 * wake-up); `shells` may be a test run or a dev server, which only the last message can tell.
 */
export type Work = 'none' | 'shells' | 'sure'
/** How the last turn left the chat. `runs`: its own shells go on. `waits`: something outside will wake it. */
export type Rest = 'done' | 'reading' | 'runs' | 'waits' | 'error' | 'interrupted'

export type State = {
  readonly turn: number
  /** `expected`: the app says a turn runs, and its start has not reached the hooks yet. */
  readonly run: 'no' | 'expected' | 'yes'
  /** How often the person acted here: a reading asked before the last time tells nothing about now. */
  readonly acts: number
  /** The newest turn whose reading was taken: an older one that comes later is dropped. */
  readonly readTurn: number
  readonly dialogs: readonly string[]
  readonly question: Open | null // asked of the person
  readonly step: Open | null // only he can do
  readonly stop: Open | null // the chat's own work stopped here, with nothing that wakes it
  readonly page: boolean
  readonly cards: readonly Card[]
  readonly work: Work
  readonly rest: Rest
  /** The last message is still to be read, also after a call for it failed: the next process or copy of the module asks again. */
  readonly due: boolean
  /** When the last turn ended, in ms. */
  readonly endedAt: number
}

export const START: State = { turn: 0, run: 'no', acts: 0, readTurn: 0, dialogs: [], question: null, step: null, stop: null, page: false, cards: [], work: 'none', rest: 'done', due: false, endedAt: 0 }

export type Event =
  | { type: 'turn-start'; by: 'person' | 'other' }
  | { type: 'wrote' } // the person, into a running turn
  | { type: 'goes-on' } // no new turn, but the loop works: a Stop hook sent it back, or a tool call says so
  | { type: 'asked'; text: string }
  | { type: 'dialog-open'; id: string }
  | { type: 'dialog-close'; id: string }
  | { type: 'page' }
  | { type: 'page-answered' }
  | { type: 'card'; card: Card }
  | { type: 'card-gone'; ids: readonly string[] }
  | { type: 'turn-end'; how: 'answer' | 'interrupted' | 'error'; question: string; work: Work; read: boolean; at: number }
  | { type: 'read'; label: Label; turn: number; acts: number; settled: About | null; final: string }
  | { type: 'unread'; turn: number; acts: number }
  | { type: 'load'; newProcess: boolean; appRuns: boolean; agents: boolean; at: number }
  | { type: 'not-running' } // the turn the app announced never came
  | { type: 'exit'; at: number }
  | { type: 'compacted' } // by the person, in an idle chat
  | { type: 'dismissed' } // by the person, with the sidebar's «Mark as read» or «Mark as completed»
  | { type: 'cleared' }

/** The permission prompt's dialog: it alone may belong to a background agent and so outlive a turn. */
export const PROMPT = 'permission prompt'
// The app drops an unclicked card after a week.
const CARD_LIFE_MS = 7 * 24 * 3600_000
// Closing the app aborts the turn and then ends the process; a person who pressed Esc keeps the process.
const CLOSING_MS = 3000

// The reading said the work goes on, so it did not find the page waiting for him: it may still be in the making.
const isPageDue = (s: State): boolean => s.page && s.rest !== 'runs' && s.rest !== 'waits'

export function markOf(s: State): Mark {
  if (s.dialogs.length > 0) return ANSWER
  if (s.run !== 'no') return WORK
  if (s.rest === 'error') return ERROR
  if (s.question !== null) return ANSWER
  if (s.rest === 'reading') return WORK
  // Over its own work: hidden behind yellow, a step waited up to two hours unseen (owner, 2026-12-23).
  if (s.step !== null || s.cards.length > 0 || isPageDue(s)) return ACTION
  if (s.work === 'sure' || s.rest === 'runs' || s.rest === 'waits') return WORK
  return s.stop === null ? '' : STUCK
}

/** What a reading of the last message must judge first: the words the mark rests on. */
export function aboutOf(s: State): (About & Open) | null {
  for (const kind of KINDS) {
    const open = s[kind]
    if (open !== null) return { kind, ...open }
  }
  return null
}
/** Something stands that the last message may have settled, however short it is. */
export const mustRead = (s: State): boolean => aboutOf(s) !== null || s.page || s.cards.length > 0

const seen = (o: Open | null): Open | null => (o === null ? null : { ...o, seen: true })
// He answered the question by writing here. A step he may still have before him, so the next reading judges it beside his words.
const acted = (s: State): State => ({ ...s, acts: s.acts + 1, question: null, step: seen(s.step), stop: null, due: false })
const withoutDialogs = (s: State): readonly string[] => s.dialogs.filter((d) => d === PROMPT)

// The process that ran the turn or the work is gone, so nothing will wake the chat for it.
function died(s: State, at: number): State {
  const closing = s.rest === 'interrupted' && at - s.endedAt < CLOSING_MS
  const lost = s.run === 'yes' || s.work === 'sure' || s.rest === 'runs' || closing
  const stop = lost ? { text: 'The app closed before this turn or its background work was done.', turn: s.turn, seen: false } : s.stop
  return { ...s, run: 'no', dialogs: [], work: 'none', stop, rest: lost ? 'done' : s.rest }
}

/** The mark of a chat whose process is gone, for the title another chat puts right. Nobody reads its last message until it is opened. */
export function markOfDead(s: State, at: number): Mark {
  const d = died(s, at)
  return d.rest === 'reading' && markOf(d) === WORK ? STUCK : markOf(d)
}

function read(s: State, e: Extract<Event, { type: 'read' }>): State {
  if (e.acts !== s.acts || e.turn < s.readTurn) return s
  const said: Open = { text: e.final, turn: e.turn, seen: false }
  // Only the words the reading was told of: a newer turn may have left others.
  const kept = (kind: Kind): Open | null => (e.settled?.kind === kind && s[kind]?.turn === e.settled.turn ? null : s[kind])
  const [question, step, stop] = [kept('question'), kept('step'), kept('stop')]
  const open: State = {
    ...s,
    readTurn: e.turn,
    due: s.due && e.turn !== s.turn,
    question: e.label === 'ANSWER' ? (question ?? said) : question,
    step: e.label === 'ACTION' && !s.page ? (step ?? said) : step,
    stop,
  }
  // A newer turn has its own end: this reading only adds what still waits.
  if (e.turn !== s.turn || s.run === 'yes') return e.label === 'STUCK' ? { ...open, stop: open.stop ?? said } : open
  const page = s.page && e.label !== 'DONE' && e.label !== 'STUCK'
  switch (e.label) {
    case 'DONE': case 'ANSWER': case 'ACTION': return { ...open, page, rest: 'done' }
    // Kept as a stop too: once a short turn has replaced `waits`, the next reading still learns what the chat waited for.
    case 'WAITING': return { ...open, page, rest: 'waits', stop: open.stop ?? said }
    // Nothing of its own is in flight, whatever it says: nobody will wake it.
    case 'RUNNING': return s.work === 'none' ? { ...open, page, rest: 'done', stop: said } : { ...open, page, rest: 'runs' }
    case 'STUCK': return { ...open, page, rest: 'done', stop: open.stop ?? said }
    default: return e.label satisfies never
  }
}

const isOpen = (v: unknown): v is Open | null => v === null || (isRecord(v) && typeof v['text'] === 'string' && typeof v['turn'] === 'number' && typeof v['seen'] === 'boolean')
const isCard = (v: unknown): v is Card => isRecord(v) && typeof v['id'] === 'string' && typeof v['title'] === 'string' && typeof v['at'] === 'number'
const isOneOf = <T extends string>(all: readonly T[], v: unknown): v is T => all.some((x) => x === v)
/** A saved state, or undefined when the file holds anything else (half written, or from another version). */
export function savedState(v: unknown): State | undefined {
  if (!isRecord(v)) return undefined
  const { turn, run, acts, readTurn, dialogs, question, step, stop, page, cards, work, rest, due, endedAt } = v
  if (typeof turn !== 'number' || typeof acts !== 'number' || typeof readTurn !== 'number' || typeof endedAt !== 'number' || typeof page !== 'boolean' || typeof due !== 'boolean') return undefined
  if (!isOneOf(['no', 'expected', 'yes'], run) || !isOneOf(['none', 'shells', 'sure'], work) || !isOneOf(['done', 'reading', 'runs', 'waits', 'error', 'interrupted'], rest)) return undefined
  if (!isOpen(question) || !isOpen(step) || !isOpen(stop) || !Array.isArray(cards) || !cards.every(isCard) || !Array.isArray(dialogs) || !dialogs.every((d) => typeof d === 'string')) return undefined
  return { turn, run, acts, readTurn, dialogs, question, step, stop, page, cards, work, rest, due, endedAt }
}

export function next(s: State, e: Event): State {
  switch (e.type) {
    case 'turn-start': return { ...(e.by === 'person' ? acted(s) : s), turn: s.turn + 1, run: 'yes', work: 'none', rest: 'done', due: false, dialogs: withoutDialogs(s) }
    case 'wrote': return acted(s)
    // From rest it is a turn of its own, though the engine tells of none: a late reading of the message before it is an older one.
    case 'goes-on': return s.run === 'yes' ? s : { ...s, run: 'yes', stop: null, due: false, turn: s.run === 'no' ? s.turn + 1 : s.turn }
    case 'asked': return { ...s, question: { text: e.text, turn: s.turn, seen: false } }
    case 'dialog-open': return { ...s, dialogs: [...s.dialogs.filter((d) => d !== e.id), e.id] }
    case 'dialog-close': return { ...s, dialogs: s.dialogs.filter((d) => d !== e.id) }
    case 'page': return { ...s, page: true }
    case 'page-answered': return { ...s, page: false }
    case 'card': return { ...s, cards: [...s.cards.filter((c) => c.id !== e.card.id), e.card] }
    case 'card-gone': return { ...s, cards: s.cards.filter((c) => !e.ids.includes(c.id)) }
    case 'turn-end': {
      const question = e.question === '' ? s.question : { text: e.question, turn: s.turn, seen: false }
      const rest: Rest = e.how === 'answer' ? (e.read ? 'reading' : 'done') : e.how
      return { ...s, run: 'no', question, work: e.work, rest, due: rest === 'reading', endedAt: e.at, dialogs: withoutDialogs(s) }
    }
    case 'read': return read(s, e)
    // Only facts count then: live work is one, and a step he has written after is not known to stand.
    case 'unread':
      return e.acts !== s.acts || e.turn !== s.turn || s.rest !== 'reading' ? s : { ...s, rest: s.work === 'none' ? 'done' : 'runs', step: s.step?.seen === true ? null : s.step }
    case 'load': {
      const cards = s.cards.filter((c) => e.at - c.at < CARD_LIFE_MS)
      if (e.newProcess) return { ...died(s, e.at), cards, work: e.agents ? 'sure' : 'none', run: e.appRuns ? 'expected' : 'no' }
      // The turn's end or a dialog's answer may have gone to the copy before this one, so both are asked of the app: `not-running`
      // then leaves the last message to be read.
      const cut = s.run === 'yes'
      const dialogs = s.dialogs.length === 0 ? s.dialogs : [PROMPT]
      return { ...s, cards, dialogs, run: cut || e.appRuns ? 'expected' : s.run, ...(cut ? { rest: 'reading' as const, due: true } : {}) }
    }
    case 'not-running': return s.run === 'expected' ? { ...s, run: 'no' } : s
    case 'exit': return died(s, e.at)
    // He dealt with the chat; what it still does by itself goes on.
    case 'compacted': return { ...s, acts: s.acts + 1, question: null, step: null, stop: null, page: false, cards: [], rest: s.rest === 'reading' || s.rest === 'error' ? 'done' : s.rest, due: false }
    // He took the mark off himself, so what it stood for is over, a wait for another chat too.
    case 'dismissed': return { ...s, acts: s.acts + 1, question: null, step: null, stop: null, page: false, cards: [], rest: 'done', due: false }
    case 'cleared': return { ...START, turn: s.turn, acts: s.acts + 1, readTurn: s.turn, run: s.run }
    default: return e satisfies never
  }
}
