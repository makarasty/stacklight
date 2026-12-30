import type { EngineInterface, ToolCallResult } from 'claude-code'
import { type AppRow, appRow, parsed } from './facts.ts'
import { asText, field, has } from './narrow.ts'
import { STATUS_MARKS } from './stacklight-label.ts'
import { type Mark, savedState, type State } from './state.ts'

// What the hook asks of the world outside the chat: the desktop app's session tools, the environment, the plugin's own files.
// Nothing here decides a mark.

export type Dollar = Pick<EngineInterface, 'env' | 'tool' | 'clock' | 'session' | 'fs' | 'agent' | 'model' | 'state' | 'plugin'>

export const bareTitle = (title: string): string => title.replace(STATUS_MARKS, '').trim()
export const titled = (title: string, mark: Mark): string => (mark === '' ? bareTitle(title) : `${mark} ${bareTitle(title)}`)

/** The app's id of this chat, '' outside the desktop app: a terminal or a headless run has no sidebar and no tool to ask. */
export async function chatId($: Pick<Dollar, 'env'>): Promise<string> {
  return (await $.env.get('CLAUDE_CODE_HOST_SESSION_ID')) ?? ''
}

// `$.env.get` takes a literal name. The older names are from when the plugin was called shingo, chatlight and title-status, and
// MAKARASTY_TITLE_* from when it lived inside another plugin; settings that use them keep working.
export async function switchedOff($: Pick<Dollar, 'env'>): Promise<boolean> {
  return (await $.env.get('STACKLIGHT')) === 'off' || (await $.env.get('SHINGO')) === 'off' || (await $.env.get('CHATLIGHT')) === 'off' || (await $.env.get('TITLE_STATUS')) === 'off' || (await $.env.get('MAKARASTY_TITLE_STATUS')) === 'off'
}
async function traceOff($: Pick<Dollar, 'env'>): Promise<boolean> {
  return (await $.env.get('STACKLIGHT_TRACE')) === 'off' || (await $.env.get('SHINGO_TRACE')) === 'off' || (await $.env.get('CHATLIGHT_TRACE')) === 'off' || (await $.env.get('TITLE_STATUS_TRACE')) === 'off' || (await $.env.get('MAKARASTY_TITLE_TRACE')) === 'off'
}
// CLAUDE_CONFIG_DIR, else the profile folder's .claude. On Windows node's homedir() is USERPROFILE; Git Bash's HOME is a /c/... path.
async function folder($: Pick<Dollar, 'env'>): Promise<string | undefined> {
  const cfg = await $.env.get('CLAUDE_CONFIG_DIR')
  if (has(cfg)) return `${cfg.replace(/[\\/]+$/u, '')}/stacklight`
  const profile = await $.env.get('USERPROFILE')
  const home = has(profile) ? profile : await $.env.get('HOME')
  return has(home) ? `${home.replace(/[\\/]+$/u, '')}/.claude/stacklight` : undefined
}
const safe = (id: string): string => id.replace(/[^\w.-]/gu, '_')

const textOf = (r: ToolCallResult): string => r.text ?? asText(r.result ?? '')
const passed = (r: ToolCallResult): boolean => r.deny === undefined && r.isError !== true

// Everything here waits for the app in turn, so an answer that never came would hold the mark for the life of the process.
const ANSWER_MS = 20_000
async function inTime<T>($: Pick<Dollar, 'clock'>, answer: Promise<T>): Promise<T | undefined> {
  return Promise.race([answer.catch(() => undefined), new Promise<undefined>((done) => { $.clock.after(ANSWER_MS, () => { done(undefined) }) })])
}

/** This chat, or another by id, as the app has it; undefined when the app does not answer. */
export async function readChat($: Pick<Dollar, 'tool' | 'clock'>, id = 'self'): Promise<AppRow | undefined> {
  const r = await inTime($, $.tool.call({ tool: 'mcp__ccd_session_mgmt__get_session', session_id: id }))
  if (r === undefined || !passed(r)) return undefined
  const row = appRow(parsed(textOf(r)))
  return row.id === '' && row.title === '' ? undefined : row
}
/**
 * The other chats, newest first; without a limit the app answers with 20 of them. The engine cuts a long answer to a note with a file's
 * path: 200 chats are 145 KB, so until 2026-12-30 this list was always empty on a full sidebar. A shorter list is asked for then, and
 * from then on: each cut list leaves a file behind.
 */
let limits = [100, 50, 25]
export async function otherChats($: Pick<Dollar, 'tool' | 'clock'>): Promise<AppRow[]> {
  for (const limit of limits) {
    const r = await inTime($, $.tool.call({ tool: 'mcp__ccd_session_mgmt__list_sessions', limit }))
    if (r === undefined || !passed(r)) return []
    const rows = parsed(textOf(r))
    if (Array.isArray(rows)) { limits = limits.filter((l) => l <= limit); return rows.map(appRow) }
  }
  return []
}

/** Whether a window of the app shows the chat; true too when the app does not say. */
export async function onScreen($: Pick<Dollar, 'tool' | 'clock'>, id: string): Promise<boolean> {
  const r = await inTime($, $.tool.call({ tool: 'mcp__ccd_window__get_window_layout' }))
  const layout = r === undefined || !passed(r) ? undefined : parsed(textOf(r))
  const windows = [field(layout, 'main_window'), field(layout, 'popout_windows')]
  return windows[0] === undefined || JSON.stringify(windows).includes(id)
}

let records: string | undefined
/**
 * The app's folder with the records of this window's chats: the one that holds this chat's own. Nothing in a hook's environment names it
 * (2026-12-30: CLAUDE_CODE_EXECPATH is only set for what the engine starts), so it is looked for where the app keeps its data: on Windows
 * the Store build's own folder too, and one folder per account under Claude-Profiles, when the app is started with --user-data-dir there.
 */
async function recordFolder($: Pick<Dollar, 'env' | 'fs'>): Promise<string | undefined> {
  if (records !== undefined) return records
  const [me, account, org] = [await chatId($), await $.env.get('CLAUDE_CODE_ACCOUNT_UUID'), await $.env.get('CLAUDE_CODE_ORGANIZATION_UUID')]
  if (me === '' || !has(account) || !has(org)) return undefined
  const [roaming, local, home] = [await $.env.get('APPDATA'), await $.env.get('LOCALAPPDATA'), await $.env.get('HOME')]
  const profiles = has(local) ? await $.fs.list(`${local}/Claude-Profiles`).catch(() => []) : []
  const apps = [
    ...(has(local) ? [...profiles.map((p) => `${local}/Claude-Profiles/${p.name}`), `${local}/Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude`] : []),
    ...(has(roaming) ? [`${roaming}/Claude`] : []),
    ...(has(home) ? [`${home}/Library/Application Support/Claude`, `${home}/.config/Claude`] : []),
  ]
  for (const app of apps) {
    const dir = `${app}/claude-code-sessions/${account}/${org}`
    if (await $.fs.exists(`${dir}/${safe(me)}.json`).catch(() => false)) { records = dir; return dir }
  }
  return undefined
}
/** When the person last opened the chat, by the app's record of it; undefined when that cannot be read. */
export async function focusedAt($: Pick<Dollar, 'env' | 'fs'>, id: string): Promise<number | undefined> {
  const dir = await recordFolder($)
  if (dir === undefined) return undefined
  const at = field(parsed(await $.fs.read(`${dir}/${safe(id)}.json`).catch(() => '')), 'lastFocusedAt')
  return typeof at === 'number' ? at : undefined
}
const LEAD_MS = 90_000
/** Whether this copy is the one of its app window that looks after chats without a process. It holds that until it stops asking. */
export async function leads($: Pick<Dollar, 'env' | 'fs' | 'clock'>): Promise<boolean> {
  const [dir, chats] = [await folder($), await recordFolder($)]
  if (dir === undefined || chats === undefined) return false
  const path = `${dir}/lead/${safe(chats)}.json`
  const now = await $.clock.now()
  const held = parsed(await $.fs.read(path).catch(() => ''))
  const at = field(held, 'at')
  if (field(held, 'copy') !== copy && typeof at === 'number' && now - at < LEAD_MS) return false
  await $.fs.write(path, JSON.stringify({ copy, at: now }))
  return true
}

const DECLINED = /declin|refus|reject|denied|not allowed|not permitted|by hand|approval/iu
/**
 * Renames a chat. The app answers «Renamed this session to "…"» (seen 2026-12-02). `refused` is his «no» or the app's: asking again each
 * turn would put a dialog in front of him every time. An error that says no such thing («temporarily unavailable») is worth a retry.
 */
export async function rename($: Pick<Dollar, 'tool'>, title: string, id = 'self'): Promise<{ how: 'done' | 'retry' | 'refused'; said: string }> {
  const r = await $.tool.call({ tool: 'mcp__ccd_session_mgmt__set_session_title', session_id: id, title }).catch(() => undefined)
  if (r === undefined) return { how: 'retry', said: 'threw' }
  const said = r.deny ?? textOf(r)
  if (passed(r) && said.startsWith('Renamed')) return { how: 'done', said }
  return { how: r.deny !== undefined || r.isError !== true || DECLINED.test(said) ? 'refused' : 'retry', said: said.slice(0, 300) }
}

/** The saved state of a chat: undefined when it has none, `unreadable` when the file is there and cannot be used. */
export async function loadState($: Pick<Dollar, 'env' | 'fs'>, id: string): Promise<State | 'unreadable' | undefined> {
  const dir = await folder($)
  if (dir === undefined) return undefined
  const path = `${dir}/state/${safe(id)}.json`
  if (!(await $.fs.exists(path).catch(() => false))) return undefined
  // The write is not atomic: a file met half written is whole a moment later.
  return savedState(parsed(await $.fs.read(path).catch(() => ''))) ?? savedState(parsed(await $.fs.read(path).catch(() => ''))) ?? 'unreadable'
}
export async function saveState($: Pick<Dollar, 'env' | 'fs'>, id: string, state: State): Promise<void> {
  const dir = await folder($)
  if (dir !== undefined) await $.fs.write(`${dir}/state/${safe(id)}.json`, JSON.stringify(state))
}

// The last decisions, to explain a wrong mark afterwards: <config dir>/stacklight/<session>.<copy>.jsonl. One file per loaded copy of
// the module, so that two copies in one chat cannot overwrite each other's rows.
const TRACE_MAX = 300
const traced: string[] = []
/** This loaded copy of the module: a reload leaves the one before it running for a while. */
export const copy: string = Math.random().toString(36).slice(2, 8)
export async function trace($: Pick<Dollar, 'env' | 'fs' | 'session' | 'clock'>, row: Record<string, unknown>): Promise<void> {
  try {
    const dir = await folder($)
    if (dir === undefined || (await traceOff($))) return
    traced.push(JSON.stringify({ t: new Date(await $.clock.now()).toISOString(), instance: copy, ...row }))
    traced.splice(0, Math.max(0, traced.length - TRACE_MAX))
    await $.fs.write(`${dir}/${safe(await $.session.id())}.${copy}.jsonl`, `${traced.join('\n')}\n`)
  } catch {
    // a trace that cannot be written never touches the mark
  }
}
