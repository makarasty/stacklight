import type { Register, SessionMessage } from 'claude-code'
import { bareTitle, chatId, copy, type Dollar, leads, loadState, otherChats, readChat, rename, saveState, switchedOff, titled, trace } from './app.ts'
import { byPerson, closedCard, endsOnQuestion, isNotice, isWaiter, launchedAgent, madePage, PAGE_ANSWERS, proposedCard, startedCards, startedId, talk, workOf, wrapUpQuestion } from './facts.ts'
import { lookAtDot } from './marked-read.ts'
import { asText, field, fieldsOf, has } from './narrow.ts'
import { labelIn, STATUS_MARKS, STATUS_MODEL, STATUS_SYSTEM, STATUS_TOKENS, statusPrompt, stillOpen } from './stacklight-label.ts'
import { aboutOf, ACTION, ANSWER, ERROR, type Event, type Mark, markOf, markOfDead, mustRead, next as after, PROMPT, START, type State, STUCK, type Work, WORK } from './state.ts'

// A mark at the start of the chat's sidebar title: what the chat needs from the person, none when it needs nothing. The app's own dots
// go out once the chat is opened; a title stays (2026-12-02: people wanted a mark that is always there, as long as it is right).
//
// This file only carries: engine events become events of the state (state.ts), and the state's mark is written before the title. What
// each case shows is decided there, by the table in docs/STATES.md.

/** How long after a turn's end the title is looked at once more: the app's auto-titler names a chat after its first turn. */
export const LOOK_AGAIN_MS = 30_000
/** A working chat re-reads its title at most this often while it calls tools, for the same reason. */
const RECHECK_MS = 20_000
// A write the app does not take is tried again after this, then twice as long, at most every five minutes: about 20 minutes in all.
const RETRY_MS = 15_000
const RETRY_MAX_MS = 300_000
const RETRIES = 8
/** A reading that failed (a limit, a dropped connection) is asked again after this, then twice as long, up to five times. */
export const READ_AGAIN_MS = 30_000
const READS_AGAIN = 5
// A short final ("Готово.", "Запушено.") waits on nobody unless it asks or something was open before it.
const READ_MIN = 60
/** First pause before the app is asked whether a permission prompt still waits, or an announced turn still runs; each next is half as long again. */
export const ASK_APP_MS = 4000
const ASK_APP_MAX_MS = 30_000
/** The pause between looks at the dots of marked chats at rest: «Mark as unread» and then «read» takes a person two or three seconds. */
export const DOT_MS = 1000
const DEAD_LIST_MS = 30_000
// That many looks in a row without an answer from the app end the wait, so that 🔵 cannot stay for good.
const SILENT_LOOKS = 10

// One chat per hooks process: its state lives here, and in its file for the next process.
let state: State = START
let here = true // false in a terminal, a headless run or a cloud chat, or switched off: nothing is followed there
let off = false // he declined a rename, or the app refused one: leave this chat alone
let loaded = false
let known = false // the app has answered for this chat: only then is the file this process's to write (a headless child inherits the chat's id)
let quiet: boolean | undefined // the second-opinion plugin's own chat; undefined until its first message is read
let notice = false // the prompt that begins the next turn is not the person's
let blocked = false // the last Stop hook's result sent the chat back to work
// What this turn told so far, handed over at its end: the next turn may start before the end is worked off.
type Told = {
  began: string // its prompt
  listed: Work | undefined // what the Stop hook listed in flight
  started: Work // what the turn itself started, for the one end in twenty that comes without a Stop list
  sent: boolean // a file or page for him
}
const untold = (began: string): Told => ({ began, listed: undefined, started: 'none', sent: false })
const waiters = new Set<string>() // background shells of this process that poll for something, by task id
let told = untold('')
let lookedAt = 0
let looked = 0

// Events go through one queue, the loading of the file first, so none is applied to a state that is not there yet.
let queue: Promise<unknown> = Promise.resolve()
function enqueue(job: () => Promise<void> | void): Promise<void> {
  const run = queue.then(job)
  queue = run.catch(() => undefined)
  return run.catch(() => undefined)
}
function apply($: Dollar, e: Event): void {
  const was = state
  state = after(state, e)
  if (state === was) return
  void trace($, { ...e, ...('final' in e ? { final: e.final.slice(-160) } : {}), ...('question' in e ? { question: e.question.slice(-160) } : {}), at: e.type, turn: state.turn, mark: markOf(state) })
  keep($)
  if (markOf(state) !== markOf(was)) paint($)
}
// The first event of any kind loads: a module reloaded in a running chat may see a turn before a `session.start`.
let loading = false
function begin($: Dollar): void {
  if (loading) return
  loading = true
  void enqueue(() => load($).finally(() => { loaded = true }))
}
function raise($: Dollar, e: Event): void {
  begin($)
  void enqueue(() => { if (here) apply($, e) })
}

type Job = () => Promise<boolean>
type Later = (pause: number, again: () => void) => void
type Lane = { go: (job: Job, later: Later) => void; idle: () => Promise<void> }
// A write that is asked for while one is under way runs once after it, with what is true then: a late one never wins over a newer.
// One that fails is tried again a few times.
function lane(): Lane {
  let running: Promise<void> | undefined
  let wanted: Job | undefined
  const work = async (later: Later, tries: number): Promise<void> => {
    let done = true
    let job: Job | undefined
    while (wanted !== undefined) {
      job = wanted
      wanted = undefined
      done = await job().catch(() => false)
    }
    running = undefined
    const failed = job
    if (!done && failed !== undefined && tries > 0) later(Math.min(RETRY_MS * 2 ** (RETRIES - tries), RETRY_MAX_MS), () => { wanted ??= failed; running ??= work(later, tries - 1) })
  }
  return {
    go: (job, later) => { wanted = job; running ??= work(later, RETRIES) },
    idle: async () => { await running },
  }
}
const files = lane()
const titles = lane()
const COPY = { plugin: 'stacklight', key: 'copy' } as const
/** After a reload the copy before this one still has timers and late turn ends; its state is old, so it writes no more. */
async function isNewest($: Dollar): Promise<boolean> {
  const now = (await $.state.get(COPY).catch(() => undefined))?.value
  return now === undefined || now === copy
}
function keep($: Dollar): void {
  if (known) files.go(async () => { if (await isNewest($)) await saveState($, await chatId($), state); return true }, (pause, again) => { $.clock.after(pause, again) })
}
function paint($: Dollar): void {
  titles.go(() => writeTitle($), (pause, again) => { $.clock.after(pause, again) })
}
/** Whether the title now carries the mark, or no title is this hook's to write. */
async function writeTitle($: Dollar): Promise<boolean> {
  if (!loaded || !(await enabled($)) || !(await isNewest($))) return true
  lookedAt = await $.clock.now().catch(() => 0)
  const none = await isQuiet($)
  // Read anew each time, and nothing is awaited between this and the rename: his own rename and the app's auto-titler both drop the mark.
  const row = await readChat($)
  if (row === undefined) return false
  if (row.title === '') return false
  if (!known) { known = true; keep($) }
  const title = titled(row.title, none ? '' : markOf(state))
  if (title === row.title) return true
  const { how, said } = await rename($, title)
  if (how !== 'refused') return how === 'done'
  off = true
  void trace($, { at: 'off', said })
  return true
}

// Every chat in the sidebar gets the mark, one that another chat started included (2026-12-09: 7 chats that waited on him showed none).
async function enabled($: Dollar): Promise<boolean> {
  return !off && !(await switchedOff($)) && has(await chatId($))
}

// Kaguya's own advice chat (started by a separate second-opinion plugin) holds her answer and waits on nobody: no mark (2026-12-14).
// Told by the role line that plugin writes into the chat's first message, not by the title or a later prompt that quotes the line.
export const HER_ROLE: RegExp = /\bYou are Kaguya\. Read [^\n]*?kaguya\.md\b/u
async function isQuiet($: Dollar): Promise<boolean> {
  if (quiet !== undefined) return quiet
  const first = (await $.session.messages().catch(() => [])).find((m) => m.role === 'user')?.text ?? (told.began === '' ? undefined : told.began)
  if (first !== undefined) quiet = HER_ROLE.test(first)
  return quiet === true
}

async function agentsRun($: Dollar): Promise<boolean> {
  return $.agent.list().then((l) => l.some((a) => a.parentId === undefined && /^(?:pending|running|waiting)$/u.test(a.status)), () => false)
}

// The last message is read after the turn has ended, never holding it. A reading that fails leaves the facts, and is asked again
// until the person acts or a newer turn is read.
async function read($: Dollar, began: string, final: string): Promise<void> {
  const { turn, acts } = state
  const about = aboutOf(state)
  const prompt = statusPrompt(began, final, state.page, state.work !== 'none', about ?? undefined, state.cards.length > 0)
  const ask = async (tries: number): Promise<void> => {
    const l = await $.model.complete({ model: STATUS_MODEL, effort: 'low', maxTokens: STATUS_TOKENS, timeoutMs: 15_000, system: [{ text: STATUS_SYSTEM, cache: true }], prompt }).catch(() => undefined)
    const label = l?.isAnswered === true ? labelIn(l.text) : undefined
    // Doubt keeps what stood: it is judged again at the next turn's end.
    const settled = about !== null && l?.isAnswered === true && stillOpen(l.text) === false ? { kind: about.kind, turn: about.turn } : null
    if (label !== undefined) { await enqueue(() => { apply($, { type: 'read', label, turn, acts, settled, final }) }); return }
    void trace($, { at: 'no reading', turn, why: l === undefined ? 'threw' : l.isAnswered ? l.text.slice(0, 40) : l.reason })
    raise($, { type: 'unread', turn, acts })
    if (tries > 0) $.clock.after(READ_AGAIN_MS * 2 ** (READS_AGAIN - tries), () => { if (acts === state.acts && turn >= state.readTurn) void ask(tries - 1) })
  }
  await ask(READS_AGAIN)
}

// A permission prompt tells no hook when it was answered, and an announced turn may never come (a slash command). Only the app knows, so
// only while one of them lasts it is asked, with growing pauses.
function askApp($: Dollar, look: (row: Awaited<ReturnType<typeof readChat>>) => boolean, pause = ASK_APP_MS): void {
  $.clock.after(pause, () => {
    void readChat($).then((row) => { if (look(row)) askApp($, look, Math.min(pause * 1.5, ASK_APP_MAX_MS)) }).catch(() => undefined)
  })
}
let watching = false
let fresh = false // a prompt came since the last look: the app may not tell of it yet
function watchPrompt($: Dollar): void {
  fresh = true
  if (watching) return
  watching = true
  let silent = 0
  askApp($, (row) => {
    const early = fresh
    fresh = false
    silent = row === undefined ? silent + 1 : 0
    // Auto mode may answer by itself, so 🔵 shows only once the app says that it asks.
    if (row?.asks === true && !state.dialogs.includes(PROMPT)) raise($, { type: 'dialog-open', id: PROMPT })
    if (row?.asks === true || early || (row === undefined && silent < SILENT_LOOKS)) return true
    watching = false
    raise($, { type: 'dialog-close', id: PROMPT })
    return false
  })
}
function watchTurn($: Dollar): void {
  let silent = 0
  askApp($, (row) => {
    if (state.run !== 'expected') return false
    silent = row === undefined ? silent + 1 : 0
    if (row?.runs === true || row?.asks === true || (row === undefined && silent < SILENT_LOOKS)) return true
    void enqueue(async () => { apply($, { type: 'not-running' }); await readDue($) })
    return false
  })
}

/** What a tool call and its result tell of the person's part. */
function noted(tool: string, input: Record<string, unknown>, out: string, at: number): Event[] {
  if (tool === 'mcp__ccd_turn__wrap_up') {
    const text = wrapUpQuestion(input)
    return text === '' ? [] : [{ type: 'asked', text }]
  }
  if (tool === 'mcp__ccd_session__start_session' || tool === 'mcp__ccd_session__dismiss_task') {
    const card = tool.endsWith('start_session') ? proposedCard(input, out, at) : undefined
    const gone = closedCard(input, out)
    return [...(gone === '' ? [] : [{ type: 'card-gone' as const, ids: [gone] }]), ...(card === undefined ? [] : [{ type: 'card' as const, card }])]
  }
  return madePage(tool, input, out) ? [{ type: 'page' }] : []
}
const startedIn = (text: string): Event[] => { const ids = startedCards(text); return ids.length === 0 ? [] : [{ type: 'card-gone', ids }] }

// A chat without a file (its last mark is an older version's, or it is a fork): what waited is read from its transcript, as the live
// events would have told it. Only a marked title is worth it.
function fromTranscript(rows: readonly SessionMessage[], mark: Mark, work: Work, runs: boolean, at: number): State {
  let s = START
  for (const m of rows) {
    if (m.role === 'user') {
      const by = isNotice(m.text) ? 'other' : 'person'
      if (m.text.trim() !== '') s = after(s, { type: 'turn-start', by })
      if (by === 'person' && PAGE_ANSWERS.test(m.text)) s = after(s, { type: 'page-answered' })
      // No row tells when it was written, so a card may be long gone: one from before his last message counts only under a purple title.
      if (by === 'person' && mark !== ACTION) s = { ...s, cards: [] }
      for (const e of startedIn(m.text)) s = after(s, e)
    } else for (const u of m.toolUses) if (u.isError !== true && u.text !== undefined) for (const e of noted(u.tool, u.input, u.text, at)) s = after(s, e)
  }
  const last = rows.at(-1)
  // It stops on a prompt or a tool call: the turn was cut off.
  if (last !== undefined && (last.role !== 'assistant' || last.toolUses.length > 0 || last.text.trim() === '')) return runs ? { ...s, run: 'yes' } : after({ ...s, run: 'yes' }, { type: 'exit', at })
  const final = last?.text.trim() ?? ''
  const question = endsOnQuestion(final) ? final : ''
  s = after(s, { type: 'turn-end', how: mark === ERROR ? 'error' : 'answer', question, work, read: final !== '' && question === '', at })
  // The title knew of something the transcript does not show, or says that no question was open.
  const said = { text: final === '' ? 'The text is lost.' : final, turn: s.turn, seen: false }
  if (mark === ANSWER) return { ...s, question: s.question ?? said }
  if (mark === ACTION) return { ...s, question: null, step: s.step ?? (s.page || s.cards.length > 0 ? null : said) }
  return mark === STUCK ? { ...s, question: null, stop: s.stop ?? said } : s
}

const markIn = (title: string): Mark => ([WORK, ANSWER, ACTION, STUCK, ERROR] as const).find((m) => title.startsWith(m)) ?? ''

async function load($: Dollar): Promise<void> {
  here = await enabled($)
  if (!here) return
  const id = await chatId($)
  // Kept by the engine over a reload of this module, and gone with its process.
  const before = has((await $.state.get(COPY).catch(() => undefined))?.value)
  const own = (await $.state.get({ plugin: 'stacklight', key: 'own' } as const).catch(() => undefined))?.value
  await $.state.set(COPY, copy).catch(() => undefined)
  const [saved, agents, at, all] = await Promise.all([loadState($, id).catch(() => 'unreadable' as const), agentsRun($), $.clock.now().catch(() => 0), $.session.messages().catch(() => [])])
  const rows = talk(all)
  const hasFile = saved !== undefined && saved !== 'unreadable'
  // Without a file only the title tells what waited, so the events wait for it; no turn does.
  let row = await readChat($)
  for (let looks = hasFile ? 0 : SILENT_LOOKS; row === undefined && looks > 0; looks--) {
    await new Promise<void>((done) => { $.clock.after(ASK_APP_MS, done) })
    row = await readChat($)
  }
  known = row !== undefined
  const appRuns = row?.runs === true || row?.asks === true
  // An open chat takes an update by itself: with no file the process may be the old version's, and only the app knows what runs in it.
  const newProcess = hasFile && !before
  if (hasFile) state = saved
  else if (row !== undefined && markIn(row.title) !== '') {
    // The message that starts this process may be in the transcript already, and is the coming turn's.
    state = fromTranscript(appRuns ? rows.slice(0, rows.findLastIndex((m) => m.role === 'assistant') + 1) : rows, markIn(row.title), agents ? 'sure' : (own ?? (row.works && !row.runs)) ? 'shells' : 'none', appRuns, at)
  }
  loaded = true
  apply($, { type: 'load', newProcess, appRuns, agents, at })
  void trace($, { at: 'loaded', newProcess, appRuns, agents, file: saved === undefined ? 'none' : saved === 'unreadable' ? saved : 'read', rest: state.rest, turn: state.turn, mark: markOf(state) })
  keep($)
  if (row?.asks === true) apply($, { type: 'dialog-open', id: PROMPT })
  if (state.dialogs.length > 0) watchPrompt($)
  if (state.run === 'expected') watchTurn($)
  // Its reading died with the old copy of this module. The title keeps what it shows for those seconds.
  if (!state.due || state.run === 'expected') paint($)
  await readDue($)
  // The copy before this one may have had a title write under way.
  $.clock.after(LOOK_AGAIN_MS, () => { paint($) })
  if (!before) void putOthersRight($, id, row).catch(() => undefined)
  watchDots($)
}

/** Reads the last message out of the transcript when its reading is still due and no turn runs. */
async function readDue($: Dollar): Promise<void> {
  if (state.due && state.run === 'no') {
    const rows = talk(await $.session.messages().catch(() => []))
    void read($, rows.findLast((m) => m.role === 'user' && m.text.trim() !== '')?.text ?? '', rows.findLast((m) => m.role === 'assistant' && m.text.trim() !== '')?.text.trim() ?? '').then(() => { paint($) })
  }
}

// Once per process, for chats that cannot do it themselves: after a power cut or a closed app nobody runs in them to take a false mark
// off. Only the title is touched; the file stays its own chat's. The app asks him before a title of his own is replaced, so those wait.
// The chats this one started from its cards.
function dropStarted($: Dollar, id: string, others: Awaited<ReturnType<typeof otherChats>>): void {
  const mine = new Set(others.filter((o) => o.parent === id).map((o) => bareTitle(o.title)))
  const ids = state.cards.filter((c) => mine.has(c.title)).map((c) => c.id)
  if (ids.length > 0) raise($, { type: 'card-gone', ids })
}
async function putOthersRight($: Dollar, id: string, self: Awaited<ReturnType<typeof readChat>>): Promise<void> {
  const others = await otherChats($)
  const at = await $.clock.now()
  const title = bareTitle(self?.title ?? '')
  void trace($, { at: 'others', seen: others.length })
  dropStarted($, id, others)
  for (const o of others) {
    const shown = markIn(o.title)
    const isParent = o.id === self?.parent && shown === ACTION
    if (!o.free || shown === '' || (o.live !== false && !isParent) || (o.live === false && o.works)) continue
    const s = await loadState($, o.id)
    // No file: an older version's chat, judged when it is opened.
    if (s === 'unreadable' || s === undefined) continue
    const card = isParent ? s.cards.find((c) => c.title === title) : undefined
    const now = card === undefined ? s : after(s, { type: 'card-gone', ids: [card.id] })
    const mark = o.live === false ? markOfDead(now, at) : markOf(now)
    // It may have been opened since the list was made.
    const again = mark === shown ? undefined : await readChat($, o.id)
    if (again !== undefined && !again.runs && again.title === o.title) void trace($, { at: 'other', id: o.id, shown, mark, ...(await rename($, titled(o.title, mark), o.id)) })
  }
}

// «Mark as read» in the sidebar takes the mark off (owner, 2026-12-30: until then he had to write into the chat). A chat with a process
// looks at its own dot; one copy per app window looks at those of the marked chats without one.
let dead: string[] = []
let listedAt = -DEAD_LIST_MS
async function dismissDead($: Dollar, id: string): Promise<void> {
  const o = (await otherChats($)).find((x) => x.id === id)
  if (o?.live !== false || o.works || !o.free) return
  const s = await loadState($, id)
  // The file first: a title without its state would get the mark back.
  if (s !== undefined && s !== 'unreadable') await saveState($, id, after(after(s, { type: 'exit', at: await $.clock.now() }), { type: 'dismissed' }))
  void trace($, { at: 'marked read', id, ...(await rename($, bareTitle(o.title), id)) })
}
async function lookAtDots($: Dollar): Promise<void> {
  const at = await $.clock.now()
  if (at - listedAt >= DEAD_LIST_MS) {
    listedAt = at
    dead = (await leads($)) ? (await otherChats($)).filter((o) => o.live === false && o.free && !o.works && markIn(o.title) !== '').map((o) => o.id) : []
  }
  const own = async (): Promise<void> => {
    if (!known || state.run !== 'no' || markOf(state) === '') return
    const { acts, turn } = state
    await lookAtDot($, await chatId($), () => enqueue(() => { if (acts === state.acts && turn === state.turn && state.run === 'no') apply($, { type: 'dismissed' }) }))
  }
  await Promise.all([own(), ...dead.map((id) => lookAtDot($, id, () => dismissDead($, id)))])
}
function watchDots($: Dollar): void {
  $.clock.after(DOT_MS, () => {
    void (async () => {
      if (off || !(await isNewest($))) return
      await lookAtDots($).catch(() => undefined)
      watchDots($)
    })()
  })
}

async function endTurn($: Dollar, e: { answer: string; reason: string; isAborted: boolean }, t: Told): Promise<void> {
  if (!here) return
  const at = await $.clock.now().catch(() => 0)
  // The Stop hook's list is the whole truth where there is one: the engine's own list keeps an agent whose leftover shell runs (2026-12-23).
  const work: Work = t.listed ?? ((await agentsRun($)) ? 'sure' : t.started)
  let final = e.answer.trim()
  if (e.isAborted) {
    // Closing the app right after a final aborts the turn: the question it ended on still waits (2026-12-21, four chats).
    const last = final === '' ? talk(await $.session.messages().catch(() => [])).at(-1) : undefined
    if (last?.role === 'assistant' && last.toolUses.length === 0) final = last.text.trim()
  }
  const how = e.isAborted ? 'interrupted' : e.reason === 'answer' ? 'answer' : 'error'
  const question = how !== 'error' && endsOnQuestion(final) ? final : ''
  const asked = question !== '' || state.question?.turn === state.turn
  const worth = !asked && (final.length >= READ_MIN || work !== 'none' || t.sent || mustRead(state))
  apply($, { type: 'turn-end', how, question, work, read: worth && how === 'answer' && (known || (await readChat($)) !== undefined), at })
  paint($)
  looked = state.turn
  const turn = state.turn
  $.clock.after(LOOK_AGAIN_MS, () => {
    if (looked !== turn) return
    // A click on a card right after the turn began no event here.
    void (async () => { if (state.cards.length > 0) dropStarted($, await chatId($), await otherChats($)) })().catch(() => undefined).then(() => enqueue(() => { paint($) }))
  })
  // With the title refused there is nothing to show. The reading stays due, so the next process does not start from a page long dealt
  // with (2026-12-30: four finished chats of a refused Code Mode still held theirs).
  if (state.rest === 'reading' && !off) void read($, t.began, final)
}

const inSubagent = (e: unknown): boolean => { const a = field(e, 'agentId'); return typeof a === 'string' && a !== '' }
// One hook per event may go without a matcher in a module, and other plugins' modules may hold those: these match all.
const ANY = /[\s\S]*/u
const DIALOG = /^(?:AskUserQuestion|ExitPlanMode)$/u

export const register: Register = (on) => {
  on('session.start', { cwd: ANY }, ($, e, next) => {
    begin($)
    return next(e)
  }).catch((_$, e, next) => next(e))

  // The process ends: a turn or work of its own dies with it. `clear` and `resume` go on in the same process.
  on('session.end', { reason: ANY }, async ($, e, next) => {
    if (e.reason === 'clear' || e.reason === 'resume' || !known) return next(e)
    const saved = (async () => {
      const at = await $.clock.now()
      raise($, { type: 'exit', at })
      await queue
      await Promise.all([files.idle(), titles.idle()])
    })().catch(() => undefined)
    const r = await next(e)
    await saved
    return r
  }).catch((_$, e, next) => next(e))

  // His own /compact of an idle chat: he dealt with it, so its question or page no longer waits (2026-12-10). The engine's own
  // compaction says nothing of the kind (2026-12-21: another chat's message set one off and it took the mark).
  on('session.compact', { trigger: 'manual' }, async ($, e, next) => {
    const r = await next(e)
    if (!inSubagent(e) && r.messages !== undefined && state.run !== 'yes') raise($, { type: 'compacted' })
    return r
  }).catch((_$, e, next) => next(e))

  on('classic.SessionStart', { source: 'clear' }, ($, e, next) => {
    raise($, { type: 'cleared' })
    return next(e)
  }).catch((_$, e, next) => next(e))

  // Only watched: the answer stays with the hooks beneath and the person.
  on('classic.PermissionRequest', { tool_name: ANY }, async ($, e, next) => {
    const r = await next(e)
    if (r.decision === undefined && !DIALOG.test(e.tool_name) && (await enabled($))) watchPrompt($)
    return r
  }).catch((_$, e, next) => next(e))

  // The main loop's Stop runs inside turn.complete's next(e); a subagent's is SubagentStop. The matcher only keeps this
  // hook off the module's one matcher-less Stop slot, which another module of the same plugin set may hold.
  on('classic.Stop', { stop_hook_active: [true, false] }, async (_$, e, next) => {
    const [tasks, crons] = [field(e, 'background_tasks'), field(e, 'session_crons')]
    told.listed = tasks === undefined && crons === undefined ? undefined : workOf(tasks, crons, waiters)
    const r = await next(e)
    blocked = r.block !== undefined
    return r
  }).catch((_$, e, next) => next(e))

  on('turn.start', { text: ANY }, ($, e, next) => {
    // Only the main loop's turns: a subagent's would reset what this chat's own turn asked and showed.
    if (inSubagent(e)) return next(e)
    const by = notice ? 'other' : 'person'
    const text = e.text
    told = untold(text)
    blocked = false
    begin($)
    void enqueue(() => {
      if (!here) return
      apply($, { type: 'turn-start', by })
      if (by === 'person' && PAGE_ANSWERS.test(text)) apply($, { type: 'page-answered' })
      paint($)
    })
    return next(e)
  }).catch((_$, e, next) => next(e))

  on('tool.call', { tool: ANY }, async ($, e, next) => {
    // This hook's own title reads and renames pass here too.
    if (inSubagent(e) || next.origin.plugin === $.plugin.name) return next(e)
    const byModel = next.origin.plugin === 'engine'
    if (byModel) {
      // A Stop hook outside this one's sight can continue a turn with no turn.start: any main-loop call of the model's is work.
      if (state.run !== 'yes') raise($, { type: 'goes-on' })
      else if ((await $.clock.now().catch(() => 0)) - lookedAt > RECHECK_MS) paint($)
    }
    const i = fieldsOf(e)
    const id = e.tool_use_id
    // Blue while it waits, whoever asks (another plugin may too). A session offer waits inside its call.
    const asks = DIALOG.test(e.tool) || (e.tool === 'mcp__ccd_session__start_session' && i['initiation'] === 'offer' && i['proposal_id'] === undefined)
    if (asks) raise($, { type: 'dialog-open', id })
    const r = await next(e).finally(() => { if (asks) raise($, { type: 'dialog-close', id }) })
    if (r.deny !== undefined || r.isError === true) return r
    if (e.tool === 'mcp__ccd_session_mgmt__set_session_title') paint($)
    if (!byModel) return r
    const out = r.text ?? asText(r.result ?? '')
    if (i['run_in_background'] === true && isWaiter(asText(i['command'] ?? ''), asText(i['description'] ?? ''))) {
      // The Stop hook's list cuts a command at 1000 characters, so a long poll is told there by its id.
      waiters.add(startedId(out))
      told.started = 'sure'
    }
    if (e.tool === 'Monitor' || launchedAgent(e.tool, out)) told.started = 'sure'
    else if (i['run_in_background'] === true && told.started === 'none') told.started = 'shells'
    const at = await $.clock.now().catch(() => 0)
    for (const n of noted(e.tool, i, out, at)) {
      if (n.type === 'page') told.sent = true
      raise($, n)
    }
    return r
  }).catch((_$, e, next) => next(e))

  on('prompt.submit', { text: ANY }, async ($, e, next) => {
    if (inSubagent(e)) return next(e)
    const his = byPerson(e.origin.kind)
    notice = !his
    for (const n of startedIn(e.text)) raise($, n)
    const r = await next(e)
    // Into a running turn, and only once it entered: another hook may drop it.
    if (r.drop === undefined && his && e.turnId !== undefined) {
      if (PAGE_ANSWERS.test(e.text)) raise($, { type: 'page-answered' })
      raise($, { type: 'wrote' })
    }
    return r
  }).catch((_$, e, next) => next(e))

  on('turn.complete', { reason: ANY }, async ($, e, next) => {
    if (has(e.agentId)) return next(e)
    const r = await next(e)
    const sentBack = blocked && !e.isAborted && e.reason === 'answer'
    blocked = false
    begin($)
    const t = told
    if (sentBack) raise($, { type: 'goes-on' })
    else void enqueue(() => endTurn($, e, t))
    return r
  }).catch((_$, e, next) => next(e))
}

export { STATUS_MARKS }
