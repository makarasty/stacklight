import type { SessionMessage } from 'claude-code'
import { asText, field } from './narrow.ts'
import type { Card, Work } from './state.ts'

// Facts read out of what the engine and the app hand over: tool results, prompts, task lists. Pure, and each regular expression
// carries the case it came from.

// What is in flight, from the Stop hook's `background_tasks`. The engine's agent list alone is not enough: an agent that handed
// its work to a background shell of its own and stopped is no longer busy there, while the app still shows it (2026-12-10).
const AGENT_TASK = /agent|workflow|teammate/iu
const LIVE_TASK = /^(?:running|pending)$/iu
// A shell that polls until something happens (another chat's commit, a CI run, a free test slot) wakes the chat when it ends; a dev
// server or a test run is no such wait. The loop and its sleep may sit on different lines (`until …; do⏎ sleep 20⏎done`,
// PowerShell `while (…) {⏎ Start-Sleep 30⏎}`); a loop that never ends (`while true`) is a server's way to stay alive. A counted
// loop (`for i in …; do …; sleep 30; done`) and a bare timer (`sleep 900; echo go`) are waits too: 21 such shells in three days, 2026-12-23.
const LOOP = /\b(?:until|while)\b([^;\n{]*)/giu
const COUNTED = /\bfor\b[\s\S]*?\bdo\b[\s\S]*?\bsleep\b/u
const TIMER = /^\s*(?:sleep|Start-Sleep)\s+(?:-\w+\s+)?[\w$."]+\s*(?:(?:;|&&|\n)\s*(?:echo|Write-Output)\b[^\n;|&]*)?\s*$/iu
// What follows the wait may be a server that then lives for hours (`until curl …; done; exec npm run dev`): only the last message can tell.
const THEN_RUNS = /\bdone\b[^\n]*?(?:;|&&|\n)\s*(?:exec|npm|npx|pnpm|yarn|bun|node|python3?|timeout)\b/u
const ENDLESS = /^[\s(]*(?:true|:|1|\$true|\[+\s*1\s*\]+)[\s)]*$/iu
const SLEEP = /\b(?:sleep|Start-Sleep)\b/iu
const WATCH = /\bgh\s+(?:run\s+watch|pr\s+checks\b[^\n|;&]*(?:--watch|\s-w)\b)/iu
const WAIT_WORDS = /^\s*(?:wait|wake|жд|дожд|разбуд)/iu
// The description's «Wait…» or «Wake this chat when…» counts only for a command that sleeps; «Wait for the server» on a dev server is no poll.
export const isWaiter = (command: string, description: string): boolean => {
  if (WATCH.test(command)) return true
  if (!SLEEP.test(command) || THEN_RUNS.test(command)) return false
  if (COUNTED.test(command) || TIMER.test(command)) return true
  const conditions = [...command.matchAll(LOOP)].map((m) => m[1] ?? '')
  if (conditions.some((c) => !ENDLESS.test(c))) return true
  return conditions.length === 0 && WAIT_WORDS.test(description)
}

/** The task id in the result of a background shell. */
export const startedId = (out: string): string => /running in background with ID: (\w+)/u.exec(out)?.[1] ?? ''

/** An agent sent to the background. A foreground agent's result carries an «agentId: …» too, and never reports an end. */
export const launchedAgent = (tool: string, out: string): boolean => tool === 'Agent' && /^Async agent launched/u.test(out.trim())

/** What the Stop hook says is in flight. A repeating schedule fires whatever this turn left undone, so it is no work of the turn. */
export function workOf(tasks: unknown, crons: unknown, waiters: ReadonlySet<string> = new Set()): Work {
  const live = (Array.isArray(tasks) ? tasks : []).filter((t) => LIVE_TASK.test(asText(field(t, 'status') ?? '')))
  const wakes = live.some((t) => {
    const type = asText(field(t, 'type') ?? '')
    return AGENT_TASK.test(type) || /monitor/iu.test(type) || waiters.has(asText(field(t, 'id') ?? '')) || isWaiter(asText(field(t, 'command') ?? ''), asText(field(t, 'description') ?? ''))
  })
  const once = (Array.isArray(crons) ? crons : []).some((c) => field(c, 'recurring') === false)
  return wakes || once ? 'sure' : live.length > 0 ? 'shells' : 'none'
}

/** The last line ends on a question mark, in any script, closing marks and emphasis aside. */
export const endsOnQuestion = (answer: string): boolean => {
  const line = answer.trim().split('\n').findLast((l) => l.trim() !== '') ?? ''
  return /[?？؟][\s*_)»"'”’`]*$/u.test(line) && !ARCHIVES.test(line)
}
// «Архивировать этот чат?» under finished work (three chats, 2026-12-28..30): whether anything else is asked, the reading tells.
const ARCHIVES = /(?:архив|archiv)\p{L}*\s+(?:\p{L}+\s+)?(?:чат|сес|chat|session|conversation)/iu

// A page made for the person: a node script of the author's report skill that wrote a page to the Desktop. Read from what the script
// printed («wrote <path>»), not from the command: a command that only carries the words built nothing (2026-12-14). A build into a
// scratch folder is the chat's own check (2026-12-10), and the day page «✅ Сделано — <date>» alone waits on nobody (2026-12-14).
const PAGE = /\bnode\b[^\n|;&]*[\s"'/\\](?:report|shots)\.mts\b/u
const FOR_HIM = /[\\/]Desktop[\\/][^\\/"'\n]+\.html\b/u
export const dayPageOnly = (out: string): boolean => /wrote [^\n]*✅ Сделано — \d{4}-\d{2}-\d{2}\.html/u.test(out) && !out.includes('❓')
export function madePage(tool: string, input: Record<string, unknown>, out: string): boolean {
  if (tool === 'SendUserFile') return true
  if (tool === 'Artifact') return input['action'] === undefined || input['action'] === 'publish'
  return (tool === 'Bash' || tool === 'PowerShell') && PAGE.test(asText(input['command'] ?? '')) && FOR_HIM.test(out) && !dayPageOnly(out)
}
// A page's own script copies the answers to the clipboard as "<chat name>\n<n>. <question>: <answer>", with or without a header phrase.
export const PAGE_ANSWERS: RegExp = /мои ответы со страницы|my answers from the page|^\s*\d+\.\s[^\n]*:\s*\S/mu

/**
 * The question a closing box puts to the person, '' when it asks nothing. The app has a finished chat offer its own archiving, with the
 * archive button first: tidying the sidebar holds no work, and the chat stayed 🔵 over it (2026-12-30).
 */
export function wrapUpQuestion(input: Record<string, unknown>): string {
  const actions = input['actions']
  if (Array.isArray(actions) && field(actions[0], 'action') === 'archive') return ''
  const ask = asText(input['ask'] ?? '').trim()
  return ask !== '' || input['blocked'] !== true ? ask : asText(input['recap'] ?? '').trim() || 'blocked'
}

// The app's answer to a proposal, 2026-12-21: «Proposed "<title>" (task_id: task_…). The user sees a card and nothing runs…»
export const PROPOSED_CARD: RegExp = /^Proposed\b[\s\S]*?\(task_id: (task_\w+)\)/u
export function proposedCard(input: Record<string, unknown>, out: string, at: number): Card | undefined {
  const id = PROPOSED_CARD.exec(out)?.[1]
  return id === undefined ? undefined : { id, title: asText(input['title'] ?? ''), at }
}
// The card a start or a withdrawal names, '' for one the app kept («Not withdrawn: …»).
export const closedCard = (input: Record<string, unknown>, out: string): string => (/^Not withdrawn/u.test(out) && !/started/iu.test(out) ? '' : asText(input['proposal_id'] ?? input['task_id'] ?? ''))
// A card may start a cloud session, which the app words in its own way (2026-12-22: a chat stayed 🟣 for an hour and a half over one).
const CARD_STARTED = /(?:The user started your (?:proposal|suggested background task)|The cloud session for task) (task_\w+)/gu
export const startedCards = (text: string): string[] => [...text.matchAll(CARD_STARTED)].map((m) => m[1] ?? '')

// The kinds of prompt no person wrote. A plugin's or a channel's may be his words from a phone, and an unclassified one may be his too.
const NOT_PERSON = new Set<string>(['task-notification', 'scheduled-trigger', 'peer', 'peer-send-message', 'projects-relay', 'coordinator', 'observer', 'observer-activity', 'auto-continuation'])
export const byPerson = (kind: string): boolean => !NOT_PERSON.has(kind)

/** The conversation without the rows a slash command of the app itself (/reload-plugins) or a resume leaves after the final message. */
export const talk = (rows: readonly SessionMessage[]): SessionMessage[] => rows.filter((m) => !/^\s*<(?:command-|local-command)|^No response requested\.$/u.test(m.text))
/** A row the transcript keeps as the user's, which another chat, an agent or a task wrote. */
export const isNotice = (text: string): boolean => /^\s*(?:<task-notification>|<agent-message|Another Claude session sent)/u.test(text)

/** One row of the app's `list_sessions` or `get_session`; a field the app leaves out stays undefined or ''. */
export type AppRow = {
  id: string
  title: string
  /** The app holds a process for it; only `list_sessions` tells. */
  live: boolean | undefined
  /** A turn runs. */
  runs: boolean
  /** A turn or its background work runs, by the sidebar row's own mark. */
  works: boolean
  /** The sidebar row's own mark says a prompt or a question waits for the person. */
  asks: boolean
  /** That mark itself: needs_input, failed, working, unread, idle, or '' when the window cannot tell. */
  dot: string
  activeAt: string
  /** The chat that started it. */
  parent: string
  /** Nobody is asked before a rename: the person did not choose the title himself. */
  free: boolean
}
export function appRow(v: unknown): AppRow {
  const s = (k: string): string => { const x = field(v, k); return typeof x === 'string' ? x : '' }
  const live = field(v, 'live')
  return {
    id: s('sessionId'),
    title: s('title'),
    live: typeof live === 'boolean' ? live : undefined,
    runs: field(v, 'isRunning') === true,
    works: field(v, 'isRunning') === true || s('state') === 'working',
    asks: s('state') === 'needs_input',
    dot: s('state'),
    activeAt: s('lastActivityAt'),
    parent: s('startedBy') || s('parentSessionId'),
    free: s('label').includes('(title set by an agent)'),
  }
}
export const parsed = (text: string): unknown => { try { const v: unknown = JSON.parse(text); return v } catch { return undefined } }
