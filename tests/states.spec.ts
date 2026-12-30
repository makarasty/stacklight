// One case per row of docs/STATES.md, then random sequences against what must never happen. Pure and quick: `npm run test:states`.
// The rows about the title and the app's own tools are in hooks/stacklight.test.ts; the last test here counts both.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { aboutOf, ACTION, ANSWER, ERROR, type Event, type Label, type Mark, markOf, markOfDead, mustRead, next, PROMPT, savedState, START, type State, STUCK, type Work, WORK } from '../hooks/state.ts'

const HOUR = 3600_000
const from = (s: State, ...events: readonly Event[]): State => events.reduce(next, s)
const run = (...events: readonly Event[]): State => from(START, ...events)
const mine: Event = { type: 'turn-start', by: 'person' }
const theirs: Event = { type: 'turn-start', by: 'other' }
const end = (o: Partial<Extract<Event, { type: 'turn-end' }>> = {}): Event => ({ type: 'turn-end', how: 'answer', question: '', work: 'none', read: true, at: 1000, ...o })
/** The reading of the last turn. It is told of the first thing that stands, and says whether that is still `open`. */
const reads = (s: State, label: Label, open = false): State => {
  const about = aboutOf(s)
  return next(s, { type: 'read', label, turn: s.turn, acts: s.acts, settled: about === null || open ? null : { kind: about.kind, turn: about.turn }, final: 'the last message' })
}
/** A turn that ends and is read. */
const turn = (s: State, begins: Event, label: Label, o: Partial<Extract<Event, { type: 'turn-end' }>> = {}, open = false): State => reads(from(s, begins, end(o)), label, open)
const load = (o: Partial<Extract<Event, { type: 'load' }>> = {}): Event => ({ type: 'load', newProcess: true, appRuns: false, agents: false, at: 2000, ...o })
const card = (at = 0): Event => ({ type: 'card', card: { id: 'task_1', title: 'Fix it', at } })
const shows = (s: State, mark: Mark): void => { assert.equal(markOf(s), mark) }

// A turn
test('T1 a turn that runs is yellow, whoever began it', () => { shows(run(mine), WORK); shows(run(theirs), WORK) })
test('T3 his message into a running turn answers what was open', () => {
  const s = from(run(mine, { type: 'asked', text: 'which?' }, end()), theirs, { type: 'wrote' }, end({ read: false }))
  shows(s, '')
})
test('T4 a finished turn leaves no mark', () => { shows(turn(START, mine, 'DONE'), ''); shows(run(mine, end({ read: false })), '') })
test('T5 the few seconds of a reading are yellow, and a failed one ends them', () => {
  const s = run(mine, end())
  shows(s, WORK)
  shows(next(s, { type: 'unread', turn: 1, acts: 1 }), '')
})
test('T6 a turn a Stop hook sent back goes on', () => { shows(run(mine, { type: 'goes-on' }), WORK); shows(run(mine, end({ read: false }), { type: 'goes-on' }), WORK) })
test('T7 an interrupted turn leaves no mark, but what still waits stays', () => {
  shows(run(mine, end({ how: 'interrupted' })), '')
  shows(run(mine, { type: 'page' }, end({ how: 'interrupted' })), ACTION)
  shows(from(turn(START, mine, 'ANSWER'), theirs, end({ how: 'interrupted' })), ANSWER)
})
test('T8 an interrupted turn whose agents run on is yellow', () => { shows(run(mine, end({ how: 'interrupted', work: 'sure' })), WORK) })
test('T9 an error is red, over a question and over agents', () => {
  shows(run(mine, end({ how: 'error' })), ERROR)
  shows(from(turn(START, mine, 'ANSWER'), theirs, end({ how: 'error', work: 'sure' })), ERROR)
})
test('T10 a turn that ends well takes the error off', () => { shows(turn(run(mine, end({ how: 'error' })), theirs, 'DONE'), '') })
test('T11 closing the app in a turn is a stop, pressing Esc is not', () => {
  const s = run(mine, end({ how: 'interrupted', at: 1000 }))
  shows(next(s, { type: 'exit', at: 1500 }), STUCK)
  shows(next(s, { type: 'exit', at: 9000 }), '')
  shows(run(mine, { type: 'exit', at: 1 }), STUCK)
})
test('T12 an interrupted turn that had asked is blue', () => { shows(run(mine, end({ how: 'interrupted', question: 'Which one?' })), ANSWER) })

// Something waits on the person
test('Q1 an open dialog is blue over the running turn', () => { shows(run(mine, { type: 'dialog-open', id: 'a' }), ANSWER) })
test('Q2 an answered dialog gives the yellow back', () => { shows(run(mine, { type: 'dialog-open', id: 'a' }, { type: 'dialog-close', id: 'a' }), WORK) })
test('Q7 two dialogs, one closes: still blue; none outlives its turn but a permission prompt', () => {
  const s = run(mine, { type: 'dialog-open', id: 'a' }, { type: 'dialog-open', id: 'b' }, { type: 'dialog-close', id: 'a' })
  shows(s, ANSWER)
  shows(from(s, end({ read: false })), '')
  shows(run(mine, { type: 'dialog-open', id: PROMPT }, end({ read: false, work: 'sure' })), ANSWER)
})
test('Q8 a final that ends on a question is blue without a reading', () => { shows(run(mine, end({ question: 'Push?', read: false })), ANSWER) })
test('Q9 a question in the closing box is blue', () => { shows(run(mine, { type: 'asked', text: 'Push?' }, end({ read: false })), ANSWER) })
test('Q16 an offer to archive a finished chat is no event of its own: the turn ends by its reading', () => { shows(turn(START, mine, 'DONE'), '') })
test('Q10 a question without a question mark is blue', () => { shows(turn(START, mine, 'ANSWER'), ANSWER) })
test('Q11 an open question outlives a turn he did not begin, with its own words', () => {
  for (const label of ['DONE', 'RUNNING', 'WAITING', 'ANSWER'] as const) {
    const s = turn(run(mine, end({ question: 'Push?', read: false })), theirs, label, { work: 'sure' }, true)
    shows(s, ANSWER)
    assert.equal(s.question?.text, 'Push?')
  }
})
test('Q12 a question another chat or an event settled lets go', () => {
  const asked = run(mine, end({ question: 'Push?', read: false }))
  shows(turn(asked, theirs, 'DONE'), '')
  shows(turn(asked, theirs, 'RUNNING', { work: 'shells' }), WORK)
  shows(turn(asked, theirs, 'WAITING'), WORK)
})
test('Q13 a question stands when the reading fails', () => {
  const s = from(run(mine, end({ question: 'Push?', read: false })), theirs, end())
  shows(next(s, { type: 'unread', turn: 2, acts: 1 }), ANSWER)
})
test('Q14 his message takes the old question and stop off', () => {
  for (const label of ['ANSWER', 'STUCK'] as const) {
    const s = next(turn(START, mine, label), mine)
    shows(s, WORK)
    shows(next(s, end({ read: false })), '')
  }
})
test('Q15 a question is blue over running agents', () => { shows(run(mine, end({ question: 'Push?', read: false, work: 'sure' })), ANSWER) })
test('P1 a named step is purple', () => { shows(turn(START, mine, 'ACTION'), ACTION) })
test('P2 a step outlives a turn he did not begin until it is settled', () => {
  const s = turn(START, mine, 'ACTION')
  shows(turn(s, theirs, 'DONE', {}, true), ACTION)
  shows(turn(s, theirs, 'DONE'), '')
  const tests = turn(s, theirs, 'RUNNING', { work: 'shells' }, true)
  shows(tests, ACTION)
  shows(turn(tests, theirs, 'DONE', {}, true), ACTION)
})
test('P11 a step he has written after is judged beside his words, and only facts keep it otherwise', () => {
  const s = from(turn(START, mine, 'ACTION'), mine, end())
  assert.equal(s.step?.seen, true)
  shows(reads(s, 'DONE', true), ACTION)
  shows(reads(s, 'DONE'), '')
  shows(next(s, { type: 'unread', turn: 2, acts: 2 }), '')
})
test('P3 a page that waits is purple', () => { shows(reads(run(mine, { type: 'page' }, end()), 'ACTION'), ACTION) })
test('P4 a page outlives his message about something else', () => { shows(turn(reads(run(mine, { type: 'page' }, end()), 'ACTION'), mine, 'ACTION'), ACTION) })
test('P5 a page answered, dealt with, or overtaken by a stop lets go', () => {
  const s = reads(run(mine, { type: 'page' }, end()), 'ACTION')
  shows(from(s, mine, { type: 'page-answered' }, end({ read: false })), '')
  shows(turn(s, mine, 'DONE'), '')
  shows(turn(s, theirs, 'STUCK'), STUCK)
})
test('P10 a step only for later or an optional look, read as DONE, leaves no mark', () => { shows(turn(START, mine, 'DONE'), '') })
test('P6 a proposed card is purple, whatever the message says', () => { shows(turn(run(mine, card()), theirs, 'DONE'), ACTION) })
test('P7 a started card leaves what is left', () => {
  const s = turn(run(mine, card()), theirs, 'DONE')
  shows(next(s, { type: 'card-gone', ids: ['task_1'] }), '')
  shows(next(s, { type: 'card-gone', ids: ['task_2'] }), ACTION)
})
test('P8 a card ends when it is withdrawn or a week old', () => {
  const s = turn(run(mine, card(0)), theirs, 'DONE')
  shows(next(s, load({ at: 6 * 24 * HOUR })), ACTION)
  shows(next(s, load({ at: 8 * 24 * HOUR })), '')
})
test('P9 a step, a page or a card is purple over its own work, once the message is read', () => {
  shows(turn(START, mine, 'ACTION', { work: 'sure' }), ACTION)
  shows(turn(run(mine, card()), theirs, 'RUNNING', { work: 'shells' }), ACTION)
  shows(turn(run(mine, card()), theirs, 'WAITING'), ACTION)
  shows(reads(run(mine, { type: 'page' }, end({ work: 'sure' })), 'ACTION'), ACTION)
  shows(run(mine, card(), end({ work: 'sure' })), WORK)
  shows(turn(turn(START, mine, 'ACTION', { work: 'sure' }), theirs, 'DONE', {}, true), ACTION)
})
test('P12 a page the message does not hand over is no step yet while the chat goes on', () => {
  for (const label of ['RUNNING', 'WAITING'] as const) shows(reads(run(mine, { type: 'page' }, end({ work: 'shells' })), label), WORK)
})

// It goes on by itself
test('W1 live agents are yellow when the message needs nothing from him', () => { for (const l of ['DONE', 'STUCK', 'RUNNING', 'WAITING'] as const) shows(turn(START, mine, l, { work: 'sure' }), WORK) })
test('W3 a shell the chat goes on after is yellow', () => { shows(turn(START, mine, 'RUNNING', { work: 'shells' }), WORK) })
test('W4 a dev server left on is no work', () => { shows(turn(START, mine, 'DONE', { work: 'shells' }), '') })
test('W7 a chat something outside will wake is yellow', () => { shows(turn(START, mine, 'WAITING'), WORK) })
test('W8 a turn a notice began is a turn', () => { shows(turn(turn(START, mine, 'WAITING'), theirs, 'DONE'), '') })
test('W9 "it runs" with nothing in flight is a stop', () => { shows(turn(START, mine, 'RUNNING'), STUCK) })
test('W10 live work is yellow when the reading fails', () => { shows(next(run(mine, end({ work: 'shells' })), { type: 'unread', turn: 1, acts: 1 }), WORK) })
test('S1 a stop with work left is orange', () => { shows(turn(START, mine, 'STUCK'), STUCK) })
test('S2 a stop whose own poll runs is yellow', () => { shows(turn(START, mine, 'STUCK', { work: 'sure' }), WORK) })
test('S3 a stop outlives a short turn he did not begin', () => {
  const s = from(turn(START, mine, 'STUCK'), theirs)
  assert.equal(mustRead(s), true)
  shows(reads(next(s, end()), 'DONE', true), STUCK)
  shows(reads(next(s, end()), 'DONE'), '')
})

// The process and the chat
test('L1, L14 a chat opened again, from the archive too, shows what it showed', () => {
  for (const [label, mark] of [['ANSWER', ANSWER], ['ACTION', ACTION], ['STUCK', STUCK], ['WAITING', WORK], ['DONE', '']] as const) shows(next(turn(START, mine, label), load()), mark)
  shows(next(run(mine, end({ how: 'error' })), load()), ERROR)
})
test('L2 a turn or work that died with the process is a stop', () => {
  shows(run(mine, load()), STUCK)
  shows(next(turn(START, mine, 'DONE', { work: 'sure' }), load()), STUCK)
  shows(next(turn(START, mine, 'RUNNING', { work: 'shells' }), load()), STUCK)
  shows(next(turn(START, mine, 'DONE', { work: 'shells' }), load()), '')
  shows(next(run(mine, { type: 'dialog-open', id: 'a' }), load()), STUCK)
})
test('L3 seen from outside, a dead chat is never yellow for work of its own', () => {
  assert.equal(markOfDead(run(mine), 9000), STUCK)
  assert.equal(markOfDead(run(mine, end()), 9000), STUCK)
  assert.equal(markOfDead(turn(START, mine, 'ANSWER'), 9000), ANSWER)
  assert.equal(markOfDead(turn(START, mine, 'WAITING'), 9000), WORK)
})
test('L4 a chat the app already runs is yellow before its turn begins', () => { shows(next(turn(START, mine, 'ANSWER'), load({ appRuns: true })), WORK) })
test('L5 an announced turn that never comes gives the mark back', () => {
  shows(from(turn(START, mine, 'ANSWER'), load({ appRuns: true }), { type: 'not-running' }), ANSWER)
  shows(from(run(mine), load({ appRuns: true }), { type: 'not-running' }), STUCK)
})
test('L6 a reload in a running turn loses nothing', () => {
  shows(run(mine, load({ newProcess: false, appRuns: true })), WORK)
  const missed = run(mine, load({ newProcess: false }), { type: 'not-running' })
  assert.equal(missed.due, true)
  shows(missed, WORK)
  shows(next(turn(START, mine, 'RUNNING', { work: 'shells' }), load({ newProcess: false })), WORK)
})
test('L7 a reading that a reload cut off is still due, also once a turn is announced', () => {
  const s = run(mine, end(), load({ newProcess: false }))
  assert.equal(s.rest, 'reading')
  shows(next(reads(next(s, load({ appRuns: true })), 'STUCK'), { type: 'not-running' }), STUCK)
})
test('L15 his «Mark as read» leaves no mark, a wait for another chat included, but running work stays yellow', () => {
  for (const label of ['ANSWER', 'ACTION', 'STUCK', 'WAITING'] as const) shows(next(turn(START, mine, label), { type: 'dismissed' }), '')
  shows(next(run(mine, end({ how: 'error' })), { type: 'dismissed' }), '')
  shows(next(turn(START, mine, 'DONE', { work: 'sure' }), { type: 'dismissed' }), WORK)
})
test('L10 his /compact or /clear leaves no mark, but running work stays yellow', () => {
  for (const label of ['ANSWER', 'ACTION', 'STUCK'] as const) for (const type of ['compacted', 'cleared'] as const) shows(next(turn(START, mine, label), { type }), '')
  shows(next(turn(START, mine, 'DONE', { work: 'sure' }), { type: 'compacted' }), WORK)
})
test('L11 a second process on a chat another one runs stays yellow with it', () => { shows(run(mine, load({ appRuns: true })), WORK) })
test('L12 a reading asked before he wrote is ignored', () => {
  const s = run(mine, end())
  shows(from(s, mine, { type: 'read', label: 'ANSWER', turn: 1, acts: 1, settled: null, final: 'x' }, end({ read: false })), '')
})
test('L13 a late reading adds what waits to a newer turn, and an older one never comes back', () => {
  const late: Event = { type: 'read', label: 'ANSWER', turn: 1, acts: 1, settled: null, final: 'x' }
  const s = run(mine, end(), theirs, late)
  shows(s, WORK)
  shows(next(s, end({ read: false })), ANSWER)
  shows(from(turn(run(mine, end()), theirs, 'DONE'), late), '')
})

test('a saved state is read back whole, and anything else is refused', () => {
  const s = turn(run(mine, card()), theirs, 'ACTION')
  assert.deepEqual(savedState(JSON.parse(JSON.stringify(s))), s)
  for (const bad of [null, 1, {}, { ...s, run: 'maybe' }, { ...s, cards: [1] }, { ...s, step: { text: 1 } }]) assert.equal(savedState(bad), undefined)
})

// What must hold after any sequence of events, in the words of the table.
const LABELS: readonly Label[] = ['DONE', 'ANSWER', 'ACTION', 'WAITING', 'RUNNING', 'STUCK']
/** A small seeded generator, so a failure comes back with the same sequence. */
let seed = 20261223
const rnd = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor(seed / 65536) % n }
const pick = <T>(all: readonly [T, ...T[]]): T => all[rnd(all.length)] ?? all[0]
const WORKS: readonly [Work, ...Work[]] = ['none', 'shells', 'sure']
/** Any event that can come in this state, a late or stray one included. */
function anyEvent(s: State, at: number): Event {
  const runs = s.run === 'yes'
  return pick<() => Event>([
    () => ({ type: 'turn-start', by: pick(['person', 'other']) }),
    () => (runs ? end({ how: pick(['answer', 'answer', 'answer', 'interrupted', 'error']), question: pick(['', '', '', 'Push?']), work: pick(WORKS), read: rnd(2) === 0, at }) : mine),
    () => ({ type: 'read', label: LABELS[rnd(6)] ?? 'DONE', turn: Math.max(1, s.turn - rnd(2)), acts: Math.max(0, s.acts - rnd(2)), settled: rnd(2) === 0 ? null : aboutOf(s), final: 'x' }),
    () => ({ type: 'unread', turn: s.turn, acts: s.acts }),
    () => (runs ? { type: 'wrote' } : { type: 'goes-on' }),
    () => ({ type: 'dialog-open', id: pick(['a', 'b', PROMPT]) }),
    () => ({ type: 'dialog-close', id: pick(['a', 'b', PROMPT]) }),
    () => (runs ? { type: 'asked', text: 'which?' } : { type: 'not-running' }),
    () => (rnd(2) === 0 ? { type: 'page' } : { type: 'page-answered' }),
    () => (rnd(2) === 0 ? card(at) : { type: 'card-gone', ids: ['task_1'] }),
    () => load({ newProcess: rnd(2) === 0, appRuns: rnd(2) === 0, at }),
    () => pick<Event>([{ type: 'exit', at }, { type: 'compacted' }, { type: 'dismissed' }, { type: 'cleared' }]),
  ])()
}
/** Fails with the whole sequence. */
const holds = (ok: boolean, mark: Mark, log: readonly Event[]): void => { if (!ok) assert.fail(`${mark === '' ? 'no mark' : mark} after ${JSON.stringify(log)}`) }
test('no sequence of 60 000 random ones ends in a mark the state does not carry', () => {
  for (let k = 0; k < 60_000; k++) {
    let s = START
    let at = 0
    const log: Event[] = []
    for (let i = 0; i < 12; i++) {
      at += rnd(5000)
      const e = anyEvent(s, at)
      log.push(e)
      const was = s
      s = next(s, e)
      const mark = markOf(s)
      // A running turn is never without yellow, unless a dialog lies over it.
      if (s.run !== 'no') holds(mark === (s.dialogs.length > 0 ? ANSWER : WORK), mark, log)
      // No yellow without something that goes on.
      if (mark === WORK) holds(s.run !== 'no' || s.work === 'sure' || ['reading', 'runs', 'waits'].includes(s.rest), mark, log)
      if (mark === WORK && s.rest === 'runs') holds(s.work !== 'none', mark, log)
      // Its own work never hides a step he can do now.
      if (s.run === 'no' && s.rest !== 'reading' && (s.step !== null || s.cards.length > 0)) holds(mark !== WORK, mark, log)
      // After his message nothing old asks him, and a step stands only until its reading.
      if (e.type === 'wrote' || (e.type === 'turn-start' && e.by === 'person')) holds(s.question === null && s.stop === null && s.step?.seen !== false, mark, log)
      if (e.type === 'read' && was !== s && e.label === 'DONE' && e.turn === s.turn && s.run === 'no' && s.work !== 'sure' && s.dialogs.length === 0 && s.step === null && s.cards.length === 0 && s.stop === null && s.question === null) holds(mark === '', mark, log)
      // A dead process leaves no yellow of its own and no dialog.
      if (e.type === 'exit') holds(s.run === 'no' && s.work === 'none' && s.rest !== 'runs' && s.dialogs.length === 0, mark, log)
      if (e.type === 'dismissed' && s.run === 'no' && s.work !== 'sure' && s.dialogs.length === 0) holds(mark === '', mark, log)
      if (e.type === 'cleared' && s.run === 'no') holds(mark === '', mark, log)
      // Nothing is lost on the way to the file and back.
      if (i === 11) assert.deepEqual(savedState(JSON.parse(JSON.stringify(s))), s)
    }
  }
})

test('T4 no mark after a finished turn that a waiting one came before', () => { shows(turn(turn(START, mine, 'WAITING'), theirs, 'DONE'), '') })

test('every row of docs/STATES.md has a test, and every test id a row', () => {
  const root = join(import.meta.dirname, '..')
  const rows = [...readFileSync(join(root, 'docs/STATES.md'), 'utf8').matchAll(/^\| ([A-Z]\d+) \|/gmu)].map((m) => m[1] ?? '')
  const source = ['tests/states.spec.ts', 'hooks/stacklight.test.ts'].map((f) => readFileSync(join(root, f), 'utf8')).join('\n')
  const tests = [...source.matchAll(/^\s*test\(['"`]((?:[A-Z]\d+,? )+)/gmu)].flatMap((m) => (m[1] ?? '').split(/[ ,]+/u).filter((x) => x !== ''))
  assert.deepEqual(rows.filter((r) => !tests.includes(r)), [], 'rows without a test')
  assert.deepEqual(tests.filter((t) => !rows.includes(t)), [], 'tests without a row')
  assert.equal(new Set(rows).size, rows.length, 'an id used twice')
})
