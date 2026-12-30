import { expect, mock, test } from 'claude-code/testing'
import type { AgentInfo, On, SessionMessage } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { titled } from './app.ts'
import { dayPageOnly, endsOnQuestion, isWaiter } from './facts.ts'
import { ACTION, ANSWER, ERROR, START as FRESH, STUCK, WORK } from './state.ts'
import { labelIn, STATUS_MARKS } from './stacklight-label.ts'
import { promptInput, turnInput } from './test-events.ts'
import { asText, fieldsOf } from './narrow.ts'

// Real texts from this chat, 2026-12-02: an Agent launch result and the notice of its end.
const LAUNCH = 'Async agent launched successfully. (This tool result is internal metadata.)\nagentId: a873b2eaf68736590 (internal ID - do not mention to user.)'
const ENDED = '<task-notification>\n<task-id>a873b2eaf68736590</task-id>\n<tool-use-id>toolu_01T</tool-use-id>\n<output-file>C:\\x.output</output-file>\n<status>completed</status>\n<summary>Agent "Research" finished</summary>\n</task-notification>'

// Let the title queue and the fake app's answers run.
// Microtask turns, not time: each hook between the call and the rename adds a few. 300 ran out on 2026-12-11 when
// leftovers, answer-guard and stale-links joined the chain (removing any one alone did not help); the title was right, only later.
const settle = async (): Promise<void> => { for (let i = 0; i < 3000; i++) await Promise.resolve() }

// The engine hands over absolute paths, so off Windows the test's C:/… gets the working folder before it.
const keyOf = (path: string): string => path.replaceAll('\\', '/').replace(/^.*(?=\b[A-Z]:\/)/u, '')
// A reader told of an earlier matter says whether that still stands. A test that names the label alone means the plain case: a finished
// chat has settled it, any other has not.
const reader = (prompt: string, reply: string): string => (reply === '' || /OPEN|SETTLED/u.test(reply) || !prompt.includes('Note: earlier this chat') ? reply : `${reply} | ${reply.includes('DONE') ? 'SETTLED' : 'OPEN'}`)

/** Half minutes that pass with nothing happening in the chat. */
const later = async (a: { clock: { advance: (ms: number) => unknown } }, halves: number): Promise<void> => { for (let i = 0; i < halves; i++) { await a.clock.advance(30_000); await settle() } }

// The desktop app beneath the hooks: one title, renamed as set_session_title asks; get_session answers like the app.
// agents: what $.agent.list() answers (a function, so a test can change it between turns), or 'deny' when the list fails.
function app(on: On, o: { label?: (prompt: string) => string | Promise<string>; out?: (tool: string) => string | undefined; first?: string; rows?: SessionMessage[]; parent?: string; pinned?: boolean; decline?: boolean; env?: Record<string, string>; agents?: () => AgentInfo[] | 'deny'; title?: string; failGets?: number; /* below zero: that many never answer */ failSets?: number; block?: boolean; hold?: RegExp; drop?: boolean; saved?: Record<string, string>; others?: Record<string, unknown>[]; /* a longer list is cut to a note */ fits?: number; onMessages?: () => void; reloaded?: boolean; files?: Map<string, string>; /* the chat on screen */ shown?: () => string; /* its last activity */ active?: () => number } = {}) {
  let title = o.title ?? 'Chats: status icon'
  let failGets = o.failGets ?? 0
  let failSets = o.failSets ?? 0
  const titles: string[] = []
  let sets = 0
  mock.env(on, { CLAUDE_CODE_HOST_SESSION_ID: 'local_me', ...o.env })
  const clock = mock.clock(on, { now: 1_000_000 })
  on('session.id', () => ({ value: 'me' }))
  // The engine's session store; `reloaded`: another copy of the module ran in this process before.
  const store = new Map<string, unknown>(o.reloaded === true ? [['copy', 'the one before']] : [])
  on('state.get', (_$, e) => ({ value: { value: store.get(e.key), version: 1 } }))
  on('state.set', (_$, e) => { store.set(e.key, e.value); return { value: { isSet: true, version: 1 } } })
  on('session.cwd', () => ({ value: 'C:\\work' }))
  on('fs.exists', (_$, e) => ({ value: files.has(keyOf(e.path)) }))
  const files = new Map<string, string>(Object.entries(o.saved ?? {}))
  on('fs.read', (_$, e) => { const f = files.get(keyOf(e.path)); return f === undefined ? { deny: 'ENOENT' } : { value: f } })
  let state = 'idle'
  let running = false
  let release = (): void => undefined
  on('fs.write', (_$, e) => { files.set(keyOf(e.path), e.text); return { value: undefined } })
  on('fs.list', () => ({ deny: 'ENOENT' }))
  const renamed: Record<string, string> = {}
  on('tool.call', async (_$, e) => {
    const c = fieldsOf(e)
    const id = asText(c['session_id'])
    if (c['tool'] === 'mcp__ccd_window__get_window_layout') return { result: JSON.stringify({ main_window: { panes: [{ session_id: o.shown?.() }] }, popout_windows: {}, this_session: { session_id: 'local_me' } }) }
    if (o.others !== undefined && c['tool'] === 'mcp__ccd_session_mgmt__list_sessions') return { result: Number(c['limit']) > (o.fits ?? 1000) ? 'Error: the result exceeds the maximum. Output saved to C:\\x\\list.txt' : JSON.stringify(o.others) }
    if (id !== '' && id !== 'self' && id !== 'local_me') {
      if (c['tool'] === 'mcp__ccd_session_mgmt__get_session') return { result: JSON.stringify({ ...o.others?.find((x) => x['sessionId'] === id), live: undefined }) }
      if (c['tool'] === 'mcp__ccd_session_mgmt__set_session_title') { renamed[id] = asText(c['title']); return { result: `Renamed session ${id} to "${asText(c['title'])}"` } }
    }
    // The fields get_session answered with on 2026-12-02 for a relaunched chat: parentSessionId, detached, pinned.
    if (c['tool'] === 'mcp__ccd_session_mgmt__get_session' && failGets < 0) { failGets++; await new Promise<never>(() => { /* never answers */ }) }
    if (c['tool'] === 'mcp__ccd_session_mgmt__get_session' && failGets > 0) { failGets--; return { deny: 'the app is busy' } }
    if (c['tool'] === 'mcp__ccd_session_mgmt__get_session') return { result: JSON.stringify({ sessionId: 'local_me', title, state, lastActivityAt: new Date(o.active?.() ?? 0).toISOString(), isRunning: running, pinned: o.pinned === true, ...(o.parent === undefined ? {} : { parentSessionId: o.parent, detached: true }) }) }
    if (c['tool'] === 'mcp__ccd_session_mgmt__set_session_title') {
      sets++
      if (failSets > 0) { failSets--; return { result: 'The app is temporarily unavailable, try again.', isError: true } }
      if (o.decline === true) return { result: 'The user declined the new title; the session was not renamed.' }
      title = asText(c['title'])
      titles.push(title)
      return { result: `Renamed this session to "${title}"` }
    }
    if (o.hold?.test(asText(c['tool'])) === true) await new Promise<void>((done) => { release = done })
    if (c['tool'] === 'AskUserQuestion') { await settle(); return { result: { answers: { q: 'Первая' } } } }
    if (c['tool'] === 'Agent') return { result: LAUNCH }
    // report.mts prints the page it wrote; the last quoted .html of the command is that page here
    const built = /(?:report|shots)\.mts\b/u.test(asText(c['command'] ?? '')) ? [...asText(c['command']).matchAll(/"([^"]+\.html)"/gu)].at(-1)?.[1] : undefined
    return { result: o.out?.(asText(c['tool'])) ?? (built === undefined ? 'ok' : `wrote ${built} (40 words, about 1 min to read)`) }
  })
  on('prompt.submit', (_$, e) => (o.drop === true ? { drop: 'another hook refused it' } : { text: e.text }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  on('session.messages', async () => { await Promise.resolve(); o.onMessages?.(); return { value: o.rows ?? (o.first === undefined ? [] : [{ role: 'user' as const, text: o.first, toolUses: [] }]) } })
  on('classic.SessionStart', () => ({}))
  on('session.compact', (_$, e) => ({ messages: [...e.messages] }))
  on('classic.PermissionRequest', () => ({}))
  on('classic.Stop', () => (o.block === true ? { block: 'run the check again' } : {}))
  // The status label's reply; a test without one gets no answer, as when the model call fails.
  on('model.complete', async (_$, e) => (o.label === undefined ? { deny: 'no model in this test' } : { value: { isAnswered: true as const, text: reader(e.prompt, await o.label(e.prompt)), usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }))
  on('agent.list', () => { const rows = o.agents?.() ?? []; return rows === 'deny' ? { deny: 'agent list unavailable' } : { value: rows } })
  return { titles, store, renamed: () => renamed, title: () => title, rename: (t: string) => { title = t }, sets: () => sets, clock, files, state: (s: string) => { state = s }, running: (r: boolean) => { running = r }, failNext: (n: number) => { failGets = n }, release: () => { release() } }
}

test('the mark replaces any old mark and keeps the title', () => {
  expect(titled('Chats: x', WORK)).toBe('🟡 Chats: x')
  expect(titled('🟡 🔵 🟠 Chats: x', ANSWER)).toBe('🔵 Chats: x')
  expect(titled('🔴 Chats: x', STUCK)).toBe('🟠 Chats: x')
  expect(titled('Chats: x', ERROR)).toBe('🔴 Chats: x')
  expect(titled('🔵 Chats: x', '')).toBe('Chats: x')
  expect(titled('Chats: 🟡 in the middle', '')).toBe('Chats: 🟡 in the middle')
})

test('a turn that ends on a question waits on the person; a statement does not', () => {
  expect(endsOnQuestion('Готово.\n\nУдалить временный лог?\n')).toBe(true)
  expect(endsOnQuestion('Удалить? Нет, оставил.\nГотово.')).toBe(false)
})

test('yellow while the turn runs, no mark when it ends with nothing for the person', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  await $.turn.complete(turnInput('Готово.'))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

test('a wrap_up question turns it blue, a page purple, until the person writes again', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Страница готова, ничего не закоммичено.', ask: 'Какой вариант оставить?', actions: [{ label: 'Первый' }, { label: 'Второй' }] })
  await $.turn.complete(turnInput('Выбери вариант.'))
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  await $.turn.start({ text: 'первый', turnId: 't2' })
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  await $.tool.call({ tool: 'SendUserFile', files: ['page.html'], status: 'normal' })
  await $.turn.complete(turnInput('Страница на рабочем столе.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
})

// 2026-12-07: the report page's four questions were still open when his «Да, пушь» turn ended, and the mark went white.
test('a page stays purple over his other turns until his answers from it come back', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'дай отчёт', turnId: 't1' })
  await $.tool.call({ tool: 'PowerShell', command: 'node "C:/x/tools/skills/report/report.mts" r.md "C:/Users/me/Desktop/Правила.html"' })
  await $.turn.complete(turnInput('Отчёт на рабочем столе.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
  await $.prompt.submit(promptInput({ text: 'Да, пушь', origin: { kind: 'composer' } }))
  await $.turn.start({ text: 'Да, пушь', turnId: 't2' })
  await $.turn.complete(turnInput('Запушено.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
  const answers = 'Чат «Docs» (аккаунт work): мои ответы со страницы «Итоги недели»\n1. Отправить? — Да'
  await $.prompt.submit(promptInput({ text: answers, origin: { kind: 'composer' } }))
  await $.turn.start({ text: answers, turnId: 't3' })
  await $.turn.complete(turnInput('Принял ответы.', { turnId: 't3' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

// 2026-12-10: the report-shell chat rebuilt sample pages into its scratch folder and stayed 🟣; a chat that got his answers
// from the new page (chat name, then "n. question: answer") stayed 🟣 too.
test('a page build outside the Desktop is no page for him; answers in the new page format clear the purple', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'почини оболочку', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'S=C:/Users/me/AppData/Local/Temp/claude/x/scratchpad; R=C:/Users/me/Desktop/LiveProjects/mk/tools/skills/report; node $R/report.mts $MK/note.md "$S/ll/Протокол визита.html" --chat "x"' })
  await $.turn.complete(turnInput('Проверки зелёные, коммичу.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
  await $.turn.start({ text: 'дай макеты', turnId: 't2' })
  await $.tool.call({ tool: 'Bash', command: 'R=C:/Users/me/Desktop/LiveProjects/mk/tools/skills/report; node $R/report.mts a.md "C:/Users/me/Desktop/Протокол визита.html" --chat-id 2b5f' })
  await $.turn.complete(turnInput('Страница на рабочем столе.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
  const answers = '<pasted_content id="bc36">\nSettings page: grouping, filters, export\n1. Как выбирать период на вкладке Отчёты и в окне: B: переключатель\n</pasted_content>'
  await $.prompt.submit(promptInput({ text: answers, origin: { kind: 'composer' } }))
  await $.turn.start({ text: answers, turnId: 't3' })
  await $.turn.complete(turnInput('Принял.', { turnId: 't3' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

// 2026-12-10: a handed-off chat he compacted by hand kept 🔵 from its last question.
test('his /compact of an idle chat clears its mark and the open question; a compaction mid-turn keeps the yellow', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Карточка выше.', ask: 'Запустить новый чат?', actions: [{ label: 'Да' }] })
  await $.turn.complete(turnInput('Нажми карточку выше.'))
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  await $.session.compact({ trigger: 'manual', messages: [said('user', 'сделай')] })
  await settle()
  expect(a.title()).toBe('Chats: status icon')
  // a task notification's turn after it no longer finds the old question open
  await $.prompt.submit(promptInput({ text: ENDED, origin: { kind: 'task-notification' } }))
  await $.turn.start({ text: ENDED, turnId: 't2' })
  await $.turn.complete(turnInput('Ок.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
  await $.turn.start({ text: 'дальше', turnId: 't3' })
  await settle()
  await $.session.compact({ trigger: 'manual', messages: [said('user', 'сделай')] })
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

test('an open dialog is blue while it waits and yellow once answered', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Какую базу взять?', header: 'База', multiSelect: false, options: [{ label: 'Первая', description: 'Быстрее' }, { label: 'Вторая', description: 'Дешевле' }] }] })
  await settle()
  expect(a.titles).toContain('🔵 Chats: status icon')
  expect(a.title()).toBe('🟡 Chats: status icon')
})

const agent = (status: AgentInfo['status'], o: Partial<AgentInfo> = {}): AgentInfo => ({ id: 'a873b2eaf68736590', description: 'Research', type: 'general-purpose', status, ...o })

// The turn that launched a background agent has ended: the chat is yellow while the engine lists it as busy.
async function launched($: Engine, a: { title: () => string }) {
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.tool.call({ tool: 'Agent', description: 'Research', prompt: 'p', run_in_background: true })
  await $.turn.complete(turnInput('Жду агента.'))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
}

test('a background agent keeps it yellow after the turn ends, until the engine says it is done', async ($, on) => {
  let status: AgentInfo['status'] = 'running'
  const a = app(on, { agents: () => [agent(status)] })
  await launched($, a)
  status = 'completed'
  await $.turn.start({ text: ENDED, turnId: 't2' })
  await $.turn.complete(turnInput('Агент закончил, всё готово.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

test('an end notice that reached the chat mid-turn or as a hand-back with no task id still clears it', async ($, on) => {
  let status: AgentInfo['status'] = 'running'
  const a = app(on, { agents: () => [agent(status)] })
  await launched($, a)
  await $.turn.start({ text: 'как дела?', turnId: 't2' })
  status = 'completed'
  await $.prompt.submit(promptInput({ text: ENDED, origin: { kind: 'task-notification' } })) // delivered into the running turn: no turn.start
  await $.turn.complete(turnInput('Агент закончил, всё готово.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
  await $.turn.start({ text: 'Another Claude session sent a message: <agent-message from="a873b2eaf68736590"> [Subagent hand-back] ...', turnId: 't3' })
  await $.turn.complete(turnInput('Принял отчёт.', { turnId: 't3' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

test('one agent of two still running keeps it yellow; waiting counts, idle and a subagent of a subagent do not', async ($, on) => {
  let rows: AgentInfo[] = [agent('completed'), agent('running', { id: 'b2' })]
  const a = app(on, { agents: () => rows })
  await launched($, a)
  rows = [agent('completed'), agent('waiting', { id: 'b2' })]
  await $.turn.start({ text: 'ещё', turnId: 't2' })
  await $.turn.complete(turnInput('Жду.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  rows = [agent('idle'), agent('running', { id: 'c3', parentId: 'b2' })]
  await $.turn.start({ text: 'ещё', turnId: 't3' })
  await $.turn.complete(turnInput('Готово.', { turnId: 't3' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

test('with neither the engine list nor a Stop list, an agent sent to the background keeps its turn yellow', async ($, on) => {
  const a = app(on, { agents: () => 'deny' })
  await launched($, a)
  await turn($, 't2', ENDED, 'Агент закончил.', 'task-notification')
  expect(a.title()).toBe('Chats: status icon')
})

// 2026-12-10, a chat at 15:59: a coder agent had handed its work to a background replay of its own and stopped, so the
// engine's agent list showed nothing busy and the mark went off while the app showed two agents and the replay running.
const task = (type: string, status = 'running') => ({ id: `${type}-1`, type, status, description: type })
test('work in flight by the Stop hook keeps it yellow when the agent list shows nothing busy', async ($, on) => {
  const a = app(on, { agents: () => [agent('completed')], label: () => 'DONE' })
  await $.turn.start({ text: 'собери три части', turnId: 't1' })
  await $.tool.call({ tool: 'Agent', description: 'Delivery', prompt: 'p', run_in_background: true })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [task('subagent')] })
  await $.turn.complete(turnInput('Пока агенты работают, делаю правило про оценку времени. Жду три сборки.'))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  await $.turn.start({ text: ENDED, turnId: 't2' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [task('subagent'), task('shell'), task('shell', 'completed')] })
  await $.turn.complete(turnInput('Другой чат сейчас тоже правит gates.ts. При коммите возьму только свою вставку. Жду агентов.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  await $.turn.start({ text: ENDED, turnId: 't3' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [task('subagent', 'completed')] })
  await $.turn.complete(turnInput('Все три сборки пришли, проверки зелёные, всё закоммичено и описано в NOTES.md.', { turnId: 't3' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

test('"it goes on by itself" stays yellow while a shell from an earlier turn runs, and is orange with nothing in flight', async ($, on) => {
  const a = app(on, { label: () => 'RUNNING' })
  await $.turn.start({ text: 'жду прогон', turnId: 't1' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [task('shell')] })
  await $.turn.complete(turnInput('Прогон ещё идёт; результат придёт уведомлением, тогда продолжу сам.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  await $.turn.start({ text: 'ну что?', turnId: 't2' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [] })
  await $.turn.complete(turnInput('Прогон ещё идёт; результат придёт уведомлением, тогда продолжу сам.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟠 Chats: status icon')
})

// Real background calls from chats' transcripts, 2026-12-14..15.
test('W2 a poll or a "wait" shell is a waiter; a dev server, a preview or a test run is not', () => {
  expect(isWaiter(`timeout 1800 bash -c 'until [ -z "$(git status --short -- tools/hooks/stacklight.ts)" ]; do sleep 20; done'`, '')).toBe(true)
  expect(isWaiter('while ((git status --short -- a.vue) -ne $null) { Start-Sleep 30 }', 'Commit once the file is free')).toBe(true)
  expect(isWaiter('gh run watch 123', '')).toBe(true)
  expect(isWaiter('gh pr checks 45 --watch', '')).toBe(true)
  // the loop and its sleep on different lines
  expect(isWaiter('until [ -z "$(git status --short -- a.ts)" ]; do\n  sleep 20\ndone', '')).toBe(true)
  expect(isWaiter('while ((git status --short -- a.vue) -ne $null) {\n  Start-Sleep 30\n}', '')).toBe(true)
  // an endless loop polls nothing, whatever it is described as
  expect(isWaiter('while true; do sleep 60; done', 'Wait for the dev server')).toBe(false)
  expect(isWaiter('while :; do\n sleep 5\ndone', '')).toBe(false)
  expect(isWaiter('while ($true) {\n Start-Sleep 5\n}', '')).toBe(false)
  // the description's words count for a command that only sleeps, never for a server
  expect(isWaiter('sleep 600', 'Wait for the CI run')).toBe(true)
  expect(isWaiter('sleep 8; bash watch/alarm.sh', 'Wake this chat only on a bad reading')).toBe(true)
  // the Stop hook's list cuts a long command, here before its `done`
  expect(isWaiter('for i in $(seq 1 240); do sleep 90; git fetch -q; m=$(git rev-parse origin/main); if [ "$m" != "$l', '')).toBe(true)
  expect(isWaiter('npm run dev', 'Wait for the dev server')).toBe(false)
  expect(isWaiter('npm run dev', 'Start the dev server')).toBe(false)
  expect(isWaiter('timeout 1800 bun run preview --port 4173 --strictPort', 'Start a preview server')).toBe(false)
  expect(isWaiter('timeout 900 bun run check 2>&1 | tail -25', 'Run typecheck, lint, format check and unit tests')).toBe(false)
})

test('"stuck, waiting on another chat" is yellow while its own poll runs, orange with only a dev server, yellow after a Monitor call', async ($, on) => {
  const a = app(on, { label: () => 'STUCK' })
  const final = 'Жду, пока чат «Docs» закоммитит свою правку файла хука, ждать не больше 30 минут. После этого поправлю хук поверх его коммита.'
  await $.turn.start({ text: 'почини', turnId: 't1' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'Wait until the other chat commits', command: "bash -c 'until [ -z x ]; do sleep 20; done'" }] })
  await $.turn.complete(turnInput(final, { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  await $.turn.start({ text: 'ну что?', turnId: 't2' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [{ id: 'b2', type: 'shell', status: 'running', description: 'Start the dev server', command: 'npm run dev' }] })
  await $.turn.complete(turnInput(final, { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟠 Chats: status icon')
  await $.turn.start({ text: 'а теперь?', turnId: 't3' })
  await $.tool.call({ tool: 'Monitor', command: 'git log -1', description: 'commit of the other chat', timeout_ms: 1_800_000 })
  await $.turn.complete(turnInput(final, { turnId: 't3' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

test('T2 a subagent loop\'s turn and prompt leave the main chat\'s question, page and mark alone', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Готово наполовину.', ask: 'Какой вариант оставить?', actions: [{ label: 'Первый' }] })
  await $.turn.complete(turnInput('Выбери вариант.'))
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  const sub = { text: 'Brief for the coder', turnId: 's1', agentId: 'a1' }
  await $.turn.start(sub)
  await $.prompt.submit(promptInput({ text: 'Brief', origin: { kind: 'composer' } }))
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
})

test('each turn end leaves a trace row with what was seen and the mark chosen', async ($, on) => {
  const a = app(on, { agents: () => 'deny', env: { USERPROFILE: 'C:/Users/me' } })
  await launched($, a)
  await settle()
  const rows = ([...a.files.entries()].find(([k]) => /^C:\/Users\/me\/\.claude\/stacklight\/me\.\w+\.jsonl$/u.test(k))?.[1] ?? '').trim().split('\n').map((l): unknown => JSON.parse(l))
  expect(rows.findLast((r) => fieldsOf(r)['at'] === 'turn-end')).toMatchObject({ how: 'answer', work: 'sure', mark: WORK })
})

test('a background dev server, an agent id printed by a grep, or a grep of report.mts neither keep it yellow nor turn it blue', async ($, on) => {
  const a = app(on, { label: () => 'DONE' })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', run_in_background: true })
  await $.tool.call({ tool: 'Grep', pattern: 'agentId' })
  await $.tool.call({ tool: 'Bash', command: 'grep -n title tools/skills/report/report.mts' })
  await $.turn.complete(turnInput('Готово.'))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

test('an interrupted turn drops the mark; an error turns it red', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.turn.complete(turnInput('', { reason: 'aborted', isAborted: true }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
  await $.turn.start({ text: 'ещё раз', turnId: 't2' })
  await $.turn.complete(turnInput('', { reason: 'error', turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🔴 Chats: status icon')
})

// 2026-12-09: chats that waited on the person had no mark because another chat had started them.
// Her chat's first message, as a second-opinion plugin's hook has the asking chat write it (start_session adds the background before it).
const HER = 'Background (from the session that started this one): a personal question.\n\nYou are Kaguya. Read C:/x/Kaguya/agents/kaguya.md and follow it as your role for this whole session. The question, in his words: что на завтрак?'
test("N6 Kaguya's own chat gets no mark, and loses one it had", async ($, on) => {
  const k = app(on, { parent: 'local_parent', title: '🟡 Kaguya: breakfast' })
  await $.turn.start({ text: HER, turnId: 't1' })
  await settle()
  expect(k.title()).toBe('Kaguya: breakfast')
  await $.turn.complete(turnInput('Какой вариант оставить?'))
  await settle()
  expect(k.title()).toBe('Kaguya: breakfast')
})

test('her chat is told by its first message when the plugin path has a space', async ($, on) => {
  const k = app(on, { parent: 'local_parent', title: '🟡 Kaguya: tea' })
  await $.turn.start({ text: HER.replace('C:/x/Kaguya', 'C:/Users/John Smith/Kaguya'), turnId: 't1' })
  await settle()
  expect(k.title()).toBe('Kaguya: tea')
})

test('her chat reloaded is told by its first message', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const k = app(on, { parent: 'local_parent', title: 'Кагуя: одеяло', first: HER })
  await $.session.start({ cwd: 'C:\\work', surface: null, isInteractive: true })
  await $.turn.start({ text: 'а если кровать 2 м?', turnId: 't1' })
  await settle()
  expect(k.title()).toBe('Кагуя: одеяло')
})

// 2026-12-14: a work chat named "Kaguya: …" showed no mark with the person's question open.
test('a work chat named «Kaguya: …» is marked like any other', async ($, on) => {
  const w = app(on, { title: 'Kaguya: sleep notes', first: 'Продолжение чата «Kaguya: earlier run»: продолжай заметки' })
  await $.turn.start({ text: 'дальше', turnId: 't1' })
  await settle()
  expect(w.title()).toBe('🟡 Kaguya: sleep notes')
  await $.turn.complete(turnInput('Появился ли чат «Kaguya: …» после запроса?'))
  await settle()
  expect(w.title()).toBe('🔵 Kaguya: sleep notes')
})

test('a chat another session started is marked as well', async ($, on) => {
  const kid = app(on, { parent: 'local_parent' })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await settle()
  expect(kid.title()).toBe('🟡 Chats: status icon')
  await $.turn.complete(turnInput('Какой вариант оставить?'))
  await settle()
  expect(kid.title()).toBe('🔵 Chats: status icon')
})

test('a question stays blue over a turn a task notification began, until he writes', async ($, on) => {
  const a = app(on, { label: (p) => (p.includes('The earlier message:\nОтветишь на вопросы') ? 'ANSWER' : 'DONE') })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Страница с макетами на рабочем столе.', ask: 'Ответишь на вопросы на странице с макетами?' })
  await $.turn.complete(turnInput('Жду ответов со страницы.'))
  await $.prompt.submit(promptInput({ text: ENDED, origin: { kind: 'task-notification' } }))
  await $.turn.start({ text: ENDED, turnId: 't2' })
  await $.turn.complete(turnInput('Агент закончил: ветка обновлена, в ней 26 коммитов, коллега берёт её последнюю версию.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  await $.prompt.submit(promptInput({ text: 'первый вариант', origin: { kind: 'composer' } }))
  await $.turn.start({ text: 'первый вариант', turnId: 't3' })
  await $.turn.complete(turnInput('Готово: взял первый вариант, запушено, CI зелёный, больше ничего не осталось.', { turnId: 't3' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

// 2026-12-07: after /reload-plugins two finished chats kept 🟡; the reloaded module remembers no typed prompt.
test('a load or reload takes off a stale mark, even in a chat another session started', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const kid = app(on, { parent: 'local_parent', title: '🟡 Слияние веток' })
  await $.session.start({ cwd: 'C:\\work', surface: null, isInteractive: true })
  await settle()
  expect(kid.title()).toBe('Слияние веток')
})

// 2026-12-22: opening a chat the next day took off the mark that said it waits on the person.
const START = { cwd: 'C:\\work', surface: null, isInteractive: true }
const said = (role: 'user' | 'assistant', text: string, toolUses: SessionMessage['toolUses'] = []): SessionMessage => ({ role, text, toolUses })
const CARD = 'Proposed "R182: live lists" (task_id: task_310018b3). The user sees a card and nothing runs until they start it.'
const cardUse = { tool_use_id: 'u1', tool: 'mcp__ccd_session__start_session', input: { title: 'R182: live lists' }, text: CARD }
const pageUse = { tool_use_id: 'u2', tool: 'SendUserFile', input: { files: ['C:/Users/me/Desktop/a.html'] }, text: 'ok' }
for (const mark of [ANSWER, ACTION, STUCK, ERROR]) {
  test(`a chat opened again keeps its ${mark}`, async ($, on) => {
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    const a = app(on, { title: `${mark} Docs`, rows: [said('user', 'сделай'), said('assistant', 'Готово.')] })
    await $.session.start(START)
    await settle()
    await a.clock.advance(600_000)
    await settle()
    expect(a.title()).toBe(`${mark} Docs`)
    expect(a.sets()).toBe(0)
    await $.turn.start({ text: 'дальше', turnId: 't1' })
    await settle()
    expect(a.title()).toBe('🟡 Docs')
  })
}

test('a 🔵 kept over a restart stays over a turn a task notification began', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🔵 Docs' })
  await $.session.start(START)
  await settle()
  await $.prompt.submit(promptInput({ text: ENDED, origin: { kind: 'task-notification' } }))
  await $.turn.start({ text: ENDED, turnId: 't1' })
  await $.turn.complete(turnInput('Готово.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🔵 Docs')
})

const LONG = 'Всё сделано и проверено, коммиты отправлены, больше по этой задаче ничего не осталось.'
const COMMAND = said('user', '<command-name>/reload-plugins</command-name>')
for (const [what, rows, want] of [
  ['a turn cut off by the restart is orange', [said('user', 'сделай')], '🟠 Docs'],
  ['a finished turn has no mark', [said('user', 'сделай'), said('assistant', LONG), COMMAND], 'Docs'],
  ['a finished turn that asked is blue', [said('user', 'сделай'), said('assistant', 'Готово. Запушить?')], '🔵 Docs'],
] as const) {
  test(`a yellow left by the old process is decided again: ${what}`, async ($, on) => {
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    const a = app(on, { title: '🟡 Docs', rows: [...rows], label: () => 'DONE' })
    await $.session.start(START)
    await settle()
    expect(a.title()).toBe(want)
  })
}

test('P7 a card started while its chat was closed is gone when the chat opens', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  let kids: unknown[] = []
  const a = app(on, { title: '🟣 Docs', rows: [said('user', 'x'), said('assistant', '', [cardUse]), said('assistant', 'Готово.')], label: () => 'DONE', out: (t) => (t === 'mcp__ccd_session_mgmt__list_sessions' ? JSON.stringify(kids) : undefined) })
  kids = [{ sessionId: 'local_kid', title: '🟡 R182: live lists', startedBy: 'local_me' }]
  await $.session.start(START)
  await settle()
  expect(a.title()).toBe('Docs')
})

// 2026-12-22: what waits on the person stays until the person acts, whoever begins the next turn.
const turn = async ($: Engine, id: string, text: string, answer: string, kind?: 'peer' | 'task-notification' | 'scheduled-trigger'): Promise<void> => {
  await $.prompt.submit(promptInput({ text, origin: { kind: kind ?? 'composer' } }))
  await $.turn.start({ text, turnId: id })
  await $.turn.complete(turnInput(answer, { turnId: id }))
  await settle()
}
const LOGIN = 'Осталось одно: выполните в своём терминале npm run login, без этого дальше не пойдёт.'

test('a question stays blue over a turn another chat or a timer began', async ($, on) => {
  const a = app(on)
  await turn($, 't1', 'сделай', 'Запушить?')
  await turn($, 't2', 'Компьютер перезагрузился', 'Принял.', 'peer')
  await turn($, 't3', 'проверь', 'Всё тихо.', 'scheduled-trigger')
  expect(a.title()).toBe('🔵 Chats: status icon')
  await turn($, 't4', 'да', 'Готово.')
  expect(a.title()).toBe('Chats: status icon')
})

test('a step for him stays purple over a turn he did not begin; a stop ends when the label says done', async ($, on) => {
  let says = 'ACTION'
  const a = app(on, { label: () => says })
  await turn($, 't1', 'сделай', LOGIN)
  expect(a.title()).toBe('🟣 Chats: status icon')
  await turn($, 't2', ENDED, 'Готово.', 'task-notification')
  expect(a.title()).toBe('🟣 Chats: status icon')
  says = 'DONE'
  await turn($, 't3', 'выполнил', LONG)
  expect(a.title()).toBe('Chats: status icon')
  says = 'STUCK'
  await turn($, 't4', 'ещё', LONG)
  expect(a.title()).toBe('🟠 Chats: status icon')
  says = 'DONE'
  await turn($, 't5', ENDED, 'Готово.', 'task-notification')
  expect(a.title()).toBe('Chats: status icon')
})

test('a label call that fails is asked again until it answers, and never after a new turn', async ($, on) => {
  let calls = 0
  const a = app(on, { label: () => (++calls < 3 ? '' : 'ACTION') })
  await turn($, 't1', 'сделай', LOGIN)
  expect(a.title()).toBe('Chats: status icon')
  await a.clock.advance(30_000)
  await settle()
  await a.clock.advance(60_000)
  await settle()
  expect(calls).toBe(3)
  expect(a.title()).toBe('🟣 Chats: status icon')
})

test('N3 a rename that fails at the end of a turn is tried again without a new turn', async ($, on) => {
  const a = app(on, { failSets: 2 })
  await turn($, 't1', 'сделай', 'Запушить?')
  expect(a.title()).toBe('Chats: status icon')
  await a.clock.advance(15_000)
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
})

test('L9 an engine compaction keeps what waits; /clear forgets it', async ($, on) => {
  const a = app(on)
  await turn($, 't1', 'сделай', 'Запушить?')
  await $.session.compact({ trigger: 'auto', messages: [said('user', 'сделай')] })
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  await $.classic.SessionStart({ source: 'clear', transcript_path: '/x/t.jsonl' })
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

test('an interrupt keeps a page that waits; an error after a sent-back Stop is red', async ($, on) => {
  const a = app(on, { block: true })
  await $.turn.start({ text: 'дай отчёт', turnId: 't1' })
  await $.tool.call({ tool: 'SendUserFile', files: ['page.html'], status: 'normal' })
  await $.turn.complete(turnInput('', { reason: 'aborted', isAborted: true }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
  await $.turn.start({ text: 'дальше', turnId: 't2' })
  await $.classic.Stop({ stop_hook_active: false })
  await $.turn.complete(turnInput('', { reason: 'error', turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🔴 Chats: status icon')
})

test('Q3 a parallel call does not hide an open dialog; a plan and a session offer are dialogs too', async ($, on) => {
  const a = app(on, { hold: /AskUserQuestion|ExitPlanMode|start_session/u })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  for (const call of [
    { tool: 'AskUserQuestion' as const, questions: [{ question: 'Какую?', header: 'База', multiSelect: false, options: [{ label: 'А', description: 'а' }, { label: 'Б', description: 'б' }] }] },
    { tool: 'ExitPlanMode' as const },
    { tool: 'mcp__ccd_session__start_session' as const, initiation: 'offer', title: 'Docs' },
  ]) {
    const open = $.tool.call(call)
    await settle()
    await $.tool.call({ tool: 'Grep', pattern: 'x' })
    await settle()
    expect(a.title()).toBe('🔵 Chats: status icon')
    a.release()
    await open
    await settle()
    expect(a.title()).toBe('🟡 Chats: status icon')
  }
})

test('Q4, Q6 a permission prompt is blue while the app says it waits, not while the approved command runs', async ($, on) => {
  const a = app(on, { hold: /Bash/u })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  const run = $.tool.call({ tool: 'Bash', command: 'npm test' })
  await settle()
  a.state('needs_input')
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'npm test' } })
  await a.clock.advance(4000)
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  a.state('working')
  await a.clock.advance(6000)
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  a.release()
  await run
})

test('a chat woken by another chat right after the start keeps its question', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🔵 Docs' })
  const load = $.session.start(START)
  await $.prompt.submit(promptInput({ text: 'Компьютер перезагрузился', origin: { kind: 'peer' } }))
  await $.turn.start({ text: 'Компьютер перезагрузился', turnId: 't1' })
  await load
  await settle()
  expect(a.title()).toBe('🟡 Docs')
  await $.turn.complete(turnInput('Принял.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🔵 Docs')
})

test('a yellow whose agents died, or that hid a card, is told after the restart', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🟡 Docs', rows: [said('user', 'сделай'), said('assistant', 'Жду агентов.')], label: () => 'RUNNING' })
  await $.session.start(START)
  await settle()
  expect(a.title()).toBe('🟠 Docs')
})
test('a card under a yellow is purple after the restart', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const use = { tool_use_id: 'u1', tool: 'mcp__ccd_session__start_session', input: { title: 'R182: live lists' }, text: CARD }
  const a = app(on, { title: '🟡 Docs', rows: [said('user', 'x'), said('assistant', '', [use]), said('assistant', 'Готово.')], label: () => 'DONE' })
  await $.session.start(START)
  await settle()
  expect(a.title()).toBe('🟣 Docs')
})

test('a wake-up the chat scheduled itself is yellow, not orange', async ($, on) => {
  const a = app(on, { label: () => 'RUNNING' })
  await $.turn.start({ text: 'следи', turnId: 't1' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [], session_crons: [{ id: 'c1', schedule: '10 * * * *', recurring: false, prompt: 'проверь' }] })
  await $.turn.complete(turnInput('Проверю через 10 минут.'))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

test('a rename the app forbids is written to the trace once', async ($, on) => {
  const a = app(on, { decline: true, env: { USERPROFILE: 'C:/Users/me' } })
  await turn($, 't1', 'сделай', 'Запушить?')
  const trace = [...a.files.values()].join('')
  expect(trace.match(/"at":"off"/gu)?.length).toBe(1)
  expect(trace).toContain('declined')
})

test('a read that fails at the load is tried again until the mark is off, and stops once a turn begins', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🟡 Import: CSV dates', failGets: 2 })
  await $.session.start({ cwd: 'C:\\work', surface: null, isInteractive: true })
  await settle()
  expect(a.title()).toBe('🟡 Import: CSV dates')
  await a.clock.advance(15_000)
  await settle()
  expect(a.title()).toBe('Import: CSV dates')
  await a.clock.advance(60_000)
  await settle()
  expect(a.sets()).toBe(1)
})

test('N4 a declined rename is asked once, never again in this chat', async ($, on) => {
  const a = app(on, { decline: true })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await settle()
  await $.turn.complete(turnInput('Готово. Удалить лог?'))
  await $.turn.start({ text: 'ещё', turnId: 't2' })
  await settle()
  expect(a.sets()).toBe(1)
})

test('a foreground agent result and a bold closing question', () => {
  expect(endsOnQuestion('Готово.\n\n**Удалить лог?**')).toBe(true)
  expect(endsOnQuestion('Готово (или оставить?)')).toBe(true)
})

// SHINGO, CHATLIGHT, TITLE_STATUS and MAKARASTY_TITLE_STATUS are the switch's older names: a setting that still has one keeps working.
for (const name of ['STACKLIGHT', 'SHINGO', 'CHATLIGHT', 'TITLE_STATUS', 'MAKARASTY_TITLE_STATUS']) {
  test(`N7 ${name}=off leaves the title alone`, async ($, on) => {
    const a = app(on, { env: { [name]: 'off' } })
    await $.turn.start({ text: 'сделай', turnId: 't1' })
    await settle()
    expect(a.titles).toEqual([])
  })
}

for (const name of ['STACKLIGHT_TRACE', 'SHINGO_TRACE', 'CHATLIGHT_TRACE', 'TITLE_STATUS_TRACE', 'MAKARASTY_TITLE_TRACE']) {
  test(`${name}=off writes no trace but still marks the title`, async ($, on) => {
    const a = app(on, { env: { USERPROFILE: 'C:/Users/me', [name]: 'off' } })
    await $.turn.start({ text: 'сделай', turnId: 't1' })
    await settle()
    await $.turn.complete(turnInput('Готово.'))
    await settle()
    expect([...a.files.keys()].filter((k) => k.endsWith('.jsonl'))).toEqual([])
    expect(a.titles).toContain('🟡 Chats: status icon')
  })
}

test('N8 the trace folder is the stacklight folder of CLAUDE_CONFIG_DIR, a trailing slash dropped', async ($, on) => {
  const a = app(on, { env: { CLAUDE_CONFIG_DIR: 'D:/cfg/' } })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.turn.complete(turnInput('Готово.'))
  await settle()
  expect([...a.files.keys()].some((k) => /^D:\/cfg\/stacklight\/me\.\w+\.jsonl$/u.test(k))).toBe(true)
})

// The 2026-12-09 chat he showed: work done, push left to another chat, nothing asked; it kept no mark.
const LEFT = 'Пуш: защита потребовала твоего слова на пуш в master, а потом не дала задать вопрос, потому что в этом репо работает ещё один чат. Коммиты лежат локально, их запушит последний чат, который закончит работу в репо.'

test('a label names the mark; a reply with no label names none', () => {
  expect(labelIn('STUCK')).toBe('STUCK')
  expect(labelIn(' action\n')).toBe('ACTION')
  expect(labelIn('DONE')).toBe('DONE')
  expect(labelIn('RUNNING')).toBe('RUNNING')
  expect(labelIn('no answer needed, action done by the chat | DONE')).toBe('DONE')
  expect(labelIn('the upload waits for a login | ACTION')).toBe('ACTION')
  expect(labelIn('не знаю')).toBeUndefined()
})

test('a long final with nothing asked takes the colour its label names', async ($, on) => {
  let label = 'STUCK'
  const a = app(on, { label: () => label })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.turn.complete(turnInput(LEFT))
  await settle()
  expect(a.title()).toBe('🟠 Chats: status icon')
  label = 'ACTION'
  await $.turn.start({ text: 'дальше', turnId: 't2' })
  await $.turn.complete(turnInput('Запусти в своём терминале npm run login и войди под рабочим аккаунтом, дальше я подхвачу.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
  label = 'DONE'
  await $.turn.start({ text: 'ок', turnId: 't3' })
  await $.turn.complete(turnInput('Готово: три файла поправлены, тесты 12 из 12, запушено в ветку, CI зелёный.', { turnId: 't3' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

test('a short final or a failed label leaves no mark, as before', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.turn.complete(turnInput(LEFT))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

test('"it goes on by itself" is yellow only when something of its own runs; otherwise it is stuck', async ($, on) => {
  const a = app(on, { label: () => 'RUNNING' })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.turn.complete(turnInput('Жду, пока соседний чат закончит слияние, потом продолжу и запушу всё сам.'))
  await settle()
  expect(a.title()).toBe('🟠 Chats: status icon')
  await $.turn.start({ text: 'дальше', turnId: 't2' })
  await $.tool.call({ tool: 'Bash', command: 'gh run watch 123', run_in_background: true })
  await $.turn.complete(turnInput('CI идёт, около десяти минут; как закончится, проверю результат и доложу.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

test('a wrap_up that says it is blocked on him is blue even without a question', async ($, on) => {
  const a = app(on, { label: () => 'DONE' })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Жду решения по базе.', blocked: true })
  await $.turn.complete(turnInput(LEFT))
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
})

// 2026-12-30: a finished chat asked «Архивировать этот чат?» with the app's own button and called him with 🔵.
test('Q16 an offer to archive the finished chat is no question', async ($, on) => {
  const a = app(on, { label: () => 'DONE' })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Все четыре пункта закрыты.', ask: 'Архивировать этот чат?', actions: [{ action: 'archive' }] })
  await $.turn.complete(turnInput(LEFT))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

test('Q16 the same offer as the last line of the message is left to the reading', async ($, on) => {
  const a = app(on, { label: () => 'nothing | DONE' })
  await turn($, 't1', 'сделай', `${LEFT}\n\nАрхивировать этот чат?`)
  expect(a.title()).toBe('Chats: status icon')
  expect(endsOnQuestion('Готово.\n\nArchive this chat?')).toBe(false)
  expect(endsOnQuestion('Разархивировать файлы в папку проекта?')).toBe(true)
})

test('N4 a chat whose title is refused leaves its last message to the next process', async ($, on) => {
  let asked = 0
  const a = app(on, { env: CFG, decline: true, label: () => { asked++; return 'nothing | DONE' } })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await settle() // the 🟡 is refused
  await $.turn.complete(turnInput(LEFT))
  await settle()
  expect(asked).toBe(0)
  expect(JSON.parse(a.files.get(OPEN) ?? '{}')).toMatchObject({ rest: 'reading', due: true })
})

test('a label that comes back after he wrote again does not overwrite the working mark', async ($, on) => {
  let release = (): void => undefined
  const a = app(on, { label: () => new Promise<string>((done) => { release = () => { done('STUCK') } }) })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.turn.complete(turnInput(LEFT))
  await settle()
  await $.turn.start({ text: 'ещё', turnId: 't2' })
  await settle()
  release()
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

test('the mark pattern the scripts share knows every colour', () => {
  for (const m of [WORK, ANSWER, ACTION, STUCK, ERROR]) expect(`${m} ${m} Chat`.replace(STATUS_MARKS, '')).toBe('Chat')
})

// 2026-12-21: a chat ended on a card nobody started; the label read the last message as "nothing waits" and showed no mark.
const propose = { tool: 'mcp__ccd_session__start_session' as const, initiation: 'own_initiative', title: 'R182: live lists', prompt: 'p' }
test('P6 a card nobody started is purple whatever the last message says', async ($, on) => {
  const a = app(on, { label: () => 'DONE', out: (t) => (t === 'mcp__ccd_session__start_session' ? CARD : undefined) })
  await $.turn.start({ text: '<task-notification>done</task-notification>', turnId: 't1' })
  await $.tool.call(propose)
  await $.turn.complete(turnInput('Карточка означает «сделать живыми оставшиеся списки».', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
})

test('a card is cleared by its start notice, by a start or a dismiss, and is no background work', async ($, on) => {
  const a = app(on, { label: () => 'DONE', out: (t) => (t === 'mcp__ccd_session__start_session' ? CARD : undefined) })
  await $.turn.start({ text: 'x', turnId: 't1' })
  await $.tool.call(propose)
  await $.turn.complete(turnInput('Готово, дальше ничего.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
  const told = '<system-reminder>\nThe user started your proposal task_310018b3 ("R182: live lists") as session local_kid.\n</system-reminder>\nок'
  await $.prompt.submit(promptInput({ text: told, origin: { kind: 'composer' } }))
  await $.turn.start({ text: told, turnId: 't2' })
  await $.turn.complete(turnInput('Готово, дальше ничего.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
  await $.turn.start({ text: 'y', turnId: 't3' })
  await $.tool.call(propose)
  await $.tool.call({ tool: 'mcp__ccd_session__dismiss_task', task_id: 'task_310018b3' })
  await $.turn.complete(turnInput('Готово, дальше ничего.', { turnId: 't3' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

// 2026-12-14: five finished chats kept 🟣 after «задача закрыта», since only pasted page answers took the page off.
test('a page waits until the label reads it as dealt with, and his own words can close it', async ($, on) => {
  const prompts: string[] = []
  let label = 'ACTION'
  const a = app(on, { label: (p) => { prompts.push(p); return label } })
  await $.turn.start({ text: 'дай письмо', turnId: 't1' })
  await $.tool.call({ tool: 'SendUserFile', files: ['C:/Users/me/Desktop/❓ Письмо.html'], status: 'normal' })
  await $.turn.complete(turnInput('Ок.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
  expect(prompts.at(-1)).toContain('the assistant made a page or file')
  label = 'DONE'
  const closed = 'Письмо мы уже отправили, задача закрыта.'
  await $.prompt.submit(promptInput({ text: closed, origin: { kind: 'composer' } }))
  await $.turn.start({ text: closed, turnId: 't2' })
  await $.turn.complete(turnInput('Понял, задача закрыта. От тебя ничего не нужно, ждём ответа.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
  await $.turn.start({ text: 'а это как работает?', turnId: 't3' })
  await $.turn.complete(turnInput('Так, как ты описал: письмо уходит один раз, повтор не нужен, менять ничего не надо.', { turnId: 't3' }))
  await settle()
  expect(prompts.at(-1)).not.toContain('a page or file')
  expect(a.title()).toBe('Chats: status icon')
})

test('a page made while its own agent still runs is yellow when the label says the chat goes on', async ($, on) => {
  const a = app(on, { label: () => 'RUNNING', agents: () => [agent('running')] })
  await $.turn.start({ text: 'сделай страницу', turnId: 't1' })
  await $.tool.call({ tool: 'SendUserFile', files: ['page.html'], status: 'normal' })
  await $.turn.complete(turnInput('Жду слепого читателя страницы.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

const DAY = 'wrote C:\\Users\\me\\Desktop\\✅ Сделано — 2026-12-14.html (section of x; 120 words, about 1 min to read)'
test('a report that only joins the day page of finished work waits on nobody; a ❓ page does', async ($, on) => {
  expect(dayPageOnly(DAY)).toBe(true)
  expect(dayPageOnly(`${DAY}\nwrote C:\\Users\\me\\Desktop\\❓ Выбор.html (40 words)`)).toBe(false)
  let out = DAY
  const a = app(on, { out: (tool) => (tool === 'PowerShell' ? out : undefined) })
  await $.turn.start({ text: 'итог', turnId: 't1' })
  await $.tool.call({ tool: 'PowerShell', command: 'node "C:/x/tools/skills/report/report.mts" r.md "C:/Users/me/Desktop/Итог.html"' })
  await $.turn.complete(turnInput('Итог в странице дня.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
  out = 'wrote C:\\Users\\me\\Desktop\\❓ Выбор.html (40 words, about 1 min to read)'
  await $.turn.start({ text: 'дай выбор', turnId: 't2' })
  await $.tool.call({ tool: 'PowerShell', command: 'node "C:/x/tools/skills/report/report.mts" r.md "C:/Users/me/Desktop/Выбор.html"' })
  await $.turn.complete(turnInput('Выбор на рабочем столе.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
})

test('a command that only carries the words of a page build (a heredoc writing a test) is no page', async ($, on) => {
  const a = app(on, { out: () => 'ok' })
  await $.turn.start({ text: 'допиши тест', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: "python - <<'PY'\ns += 'node \"C:/x/tools/skills/report/report.mts\" r.md \"C:/Users/me/Desktop/Итог.html\"'\nPY" })
  await $.turn.complete(turnInput('Тест дописан.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('Chats: status icon')
})

// 2026-12-11..14: turns ended on «Жду результата пуша.», «Полный прогон идёт» with their own run in flight and showed no mark.
test('a short final is read while its own background work runs; a short final with nothing running is not', async ($, on) => {
  const prompts: string[] = []
  const a = app(on, { label: (p) => { prompts.push(p); return 'RUNNING' } })
  await $.turn.start({ text: 'прогони', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'node tools/test-scope.mjs --full > full.log', run_in_background: true })
  await $.turn.complete(turnInput('Жду прогон.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  expect(prompts.at(-1)).toContain('still running')
  await $.turn.start({ text: ENDED, turnId: 't2' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [task('shell')] })
  await $.turn.complete(turnInput('Полный прогон идёт.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  await $.turn.start({ text: 'ок', turnId: 't3' })
  await $.turn.complete(turnInput('Готово.', { turnId: 't3' }))
  await settle()
  expect(prompts).toHaveLength(2)
  expect(a.title()).toBe('Chats: status icon')
})

// 2026-12-15 review: the app renamed the chat while this hook waited on the transcript, and the old title came back.
test('N1 a title the app set during the transcript read is not written over', async ($, on) => {
  const a = app(on, { onMessages: () => { a.rename('Новое имя') } })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await settle()
  expect(a.title()).toBe('🟡 Новое имя')
})

// The Stop hook's list is the truth: a shell the chat started and that has ended is not "still running".
test("this turn's Stop list overrides the chat's own background calls; a Stop that lists nothing clears an earlier list", async ($, on) => {
  const a = app(on, { label: () => 'RUNNING' })
  await $.turn.start({ text: 'прогони', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'node run.mjs', run_in_background: true })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [] })
  await $.turn.complete(turnInput('Прогон идёт, результат придёт сам, тогда продолжу и всё закончу.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟠 Chats: status icon')
  await $.turn.start({ text: 'ещё', turnId: 't2' })
  await $.tool.call({ tool: 'Bash', command: 'node run.mjs', run_in_background: true })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [task('shell')] })
  await $.classic.Stop({ stop_hook_active: true })
  await $.turn.complete(turnInput('Прогон идёт, результат придёт сам, тогда продолжу и всё закончу.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  // a Stop that omits the list leaves the chat's own calls to stand in
  await $.turn.start({ text: 'и ещё', turnId: 't3' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [] })
  await $.classic.Stop({ stop_hook_active: true })
  await $.turn.complete(turnInput('Прогон идёт, результат придёт сам, тогда продолжу и всё закончу.', { turnId: 't3' }))
  await settle()
  expect(a.title()).toBe('🟠 Chats: status icon')
})

test('a Stop hook result that sends the chat back keeps it yellow', async ($, on) => {
  const a = app(on, { block: true })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.classic.Stop({ stop_hook_active: false })
  await $.turn.complete(turnInput('Готово.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

test('a question the label found stays blue over a task notification turn', async ($, on) => {
  const a = app(on, { label: (p) => (p.includes('Агент закончил') && !p.includes('The earlier message:\nЕсть два варианта') ? 'DONE' : 'ANSWER') })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await $.turn.complete(turnInput('Есть два варианта: первый быстрее, второй дешевле. Скажи, какой оставить, и я доделаю.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  await $.prompt.submit(promptInput({ text: ENDED, origin: { kind: 'task-notification' } }))
  await $.turn.start({ text: ENDED, turnId: 't2' })
  await $.turn.complete(turnInput('Агент закончил: ветка обновлена, коллега берёт её последнюю версию, больше ничего не нужно.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
})

// 2026-12-22: another chat answered «можно запускать тесты?», the work was finished and pushed, and the title stayed 🔵.
const ASKS = 'Правка написана. Митинг закончился, можно запускать тесты плагина?'
test('a question another chat answered no longer waits', async ($, on) => {
  const prompts: string[] = []
  const a = app(on, { label: (p) => { prompts.push(p); return 'DONE' } })
  await $.turn.start({ text: 'Исправить', turnId: 't1' })
  await $.turn.complete(turnInput(ASKS, { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  await $.prompt.submit(promptInput({ text: 'Пауза снята, можно запускать.', origin: { kind: 'peer' } }))
  await $.turn.start({ text: 'Пауза снята, можно запускать.', turnId: 't2' })
  await $.turn.complete(turnInput('Готово.', { turnId: 't2' }))
  await settle()
  expect(prompts.at(-1)).toContain(ASKS)
  expect(prompts.at(-1)).toContain('Пауза снята')
  expect(a.title()).toBe('Chats: status icon')
})
test('the same after a restart, with the question read from the transcript', async ($, on) => {
  const prompts: string[] = []
  const a = app(on, { title: '🔵 Docs', rows: [said('user', 'Исправить'), said('assistant', ASKS)], label: (p) => { prompts.push(p); return 'DONE' } })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: 'C:\\work', surface: null, isInteractive: true })
  await settle()
  expect(a.title()).toBe('🔵 Docs')
  await $.prompt.submit(promptInput({ text: 'Пауза снята, можно запускать.', origin: { kind: 'peer' } }))
  await $.turn.start({ text: 'Пауза снята, можно запускать.', turnId: 't1' })
  await $.turn.complete(turnInput('Готово.', { turnId: 't1' }))
  await settle()
  expect(prompts.at(-1)).toContain(ASKS)
  expect(a.title()).toBe('Docs')
})
test('an open question whose label call fails stays blue, and so does one a new turn asks', async ($, on) => {
  const a = app(on, { label: (p) => (p.includes('Готово, сборка') ? 'не знаю' : 'DONE') })
  await $.turn.start({ text: 'Исправить', turnId: 't1' })
  await $.turn.complete(turnInput(ASKS, { turnId: 't1' }))
  for (const [id, text] of [['t2', 'Готово, сборка прошла.'], ['t3', 'Сборка прошла. Выкладывать?']] as const) {
    await $.prompt.submit(promptInput({ text: ENDED, origin: { kind: 'task-notification' } }))
    await $.turn.start({ text: ENDED, turnId: id })
    await $.turn.complete(turnInput(text, { turnId: id }))
    await settle()
    expect(a.title()).toBe('🔵 Chats: status icon')
  }
})

// 2026-12-23: 122 of 143 blue turn ends in 14 hours asked nothing: after a compaction and a restart the question's text was gone,
// and the mark stood whatever the chat said.
const OPEN = 'C:/cfg/stacklight/state/local_me.json'
const CFG = { CLAUDE_CONFIG_DIR: 'C:/cfg' }
test('L8 a blue mark whose question no file and no transcript holds goes when the label finds nothing waiting', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🔵 Docs', rows: [said('user', 'x'), said('assistant', LONG)], label: () => 'DONE' })
  await $.session.start(START)
  await settle()
  expect(a.title()).toBe('Docs')
})
test('L1 the open question outlives a compaction and a restart in its file, and is taken out once settled', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const prompts: string[] = []
  let says = 'ANSWER'
  const state = { ...FRESH, turn: 7, acts: 3, question: { text: ASKS, turn: 7, seen: false } }
  const a = app(on, { title: '🔵 Docs', env: CFG, saved: { [OPEN]: JSON.stringify(state) }, rows: [said('user', 'сводка')], label: (p) => { prompts.push(p); return says } })
  await $.session.start(START)
  await settle()
  expect(a.title()).toBe('🔵 Docs')
  await turn($, 't1', ENDED, 'Агент закончил.', 'task-notification')
  expect(prompts.at(-1)).toContain(ASKS)
  expect(a.title()).toBe('🔵 Docs')
  says = 'DONE'
  await turn($, 't2', ENDED, LONG, 'task-notification')
  expect(a.title()).toBe('Docs')
  expect(JSON.parse(a.files.get(OPEN) ?? '{}')).toMatchObject({ question: null, turn: 9 })
})
test('an asked question is written to the file', async ($, on) => {
  const a = app(on, { env: CFG })
  await turn($, 't1', 'сделай', ASKS)
  expect(JSON.parse(a.files.get(OPEN) ?? '{}')).toMatchObject({ question: { text: ASKS } })
})
for (const mark of [ANSWER, ACTION, STUCK]) {
  test(`a wrong ${mark} is read again when the chat is opened`, async ($, on) => {
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    const a = app(on, { title: `${mark} Docs`, rows: [said('user', 'сделай'), said('assistant', LONG)], label: () => 'DONE' })
    await $.session.start(START)
    await settle()
    expect(a.title()).toBe('Docs')
  })
}
test('a step that no longer waits loses its purple in a turn he did not begin', async ($, on) => {
  let says = 'ACTION'
  const a = app(on, { label: () => says })
  await turn($, 't1', 'сделай', LOGIN)
  says = 'DONE'
  await turn($, 't2', ENDED, 'Вход уже есть, больше ничего не нужно.', 'task-notification')
  expect(a.title()).toBe('Chats: status icon')
})
test('a chat another chat will wake is yellow, not orange; "it runs" with nothing running is orange', async ($, on) => {
  let says = 'WAITING'
  const a = app(on, { label: () => says })
  await turn($, 't1', 'сделай', LONG)
  expect(a.title()).toBe('🟡 Chats: status icon')
  says = 'RUNNING'
  await turn($, 't2', 'сделай', LONG)
  expect(a.title()).toBe('🟠 Chats: status icon')
})
test('P9 a card he can click now is purple, also while its own tests run', async ($, on) => {
  let says = 'nothing | RUNNING'
  const prompts: string[] = []
  const a = app(on, { label: (p) => { prompts.push(p); return says }, out: (t) => (t === 'mcp__ccd_session__start_session' ? CARD : undefined) })
  await $.turn.start({ text: 'x', turnId: 't1' })
  await $.tool.call(propose)
  await $.tool.call({ tool: 'Bash', command: 'npm test', run_in_background: true })
  await $.turn.complete(turnInput('Жду прогон, от тебя ничего не нужно.', { turnId: 't1' }))
  await settle()
  expect(prompts.at(-1)).toContain('a card that starts another chat')
  expect(a.title()).toBe('🟣 Chats: status icon')
  says = 'DONE'
  await turn($, 't2', ENDED, 'Прогон зелёный.', 'task-notification')
  expect(a.title()).toBe('🟣 Chats: status icon')
})
test('a turn cut off right after a closing question is blue', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'x', turnId: 't1' })
  await $.turn.complete(turnInput(ASKS, { turnId: 't1', reason: 'aborted', isAborted: true }))
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
})

test('a later prompt that quotes her role line does not switch the marks off', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'почини хук', turnId: 't1' })
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
  await $.turn.complete(turnInput('Готово.', { turnId: 't1' }))
  await settle()
  await $.turn.start({ text: 'Ответ чата: You are Kaguya. Read C:/x/Kaguya/agents/kaguya.md и дальше', turnId: 't2' })
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

test('page answers that another hook drops leave the page waiting', async ($, on) => {
  const a = app(on, { drop: true })
  await $.turn.start({ text: 'дай отчёт', turnId: 't1' })
  await $.tool.call({ tool: 'SendUserFile', files: ['C:/Users/me/Desktop/❓ Письмо.html'], status: 'normal' })
  await $.turn.complete(turnInput('Страница на рабочем столе.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
  const answers = 'Чат «Docs»: мои ответы со страницы «Выбор»\n1. Отправить? — Да'
  await $.prompt.submit(promptInput({ text: answers, origin: { kind: 'composer' } }))
  await $.turn.start({ text: 'ещё', turnId: 't2' })
  await $.turn.complete(turnInput('Ок.', { turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
})

test('a rename error that is no decline is tried again at the next turn', async ($, on) => {
  const a = app(on, { failSets: 1 })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await settle()
  await $.turn.complete(turnInput('Готово.', { turnId: 't1' }))
  await $.turn.start({ text: 'ещё', turnId: 't2' })
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

// A label the test answers by hand, call by call.
const byHand = () => {
  const calls: ((reply: string) => void)[] = []
  return { label: () => new Promise<string>((done) => { calls.push(done) }), reply: async (n: number, text: string): Promise<void> => { calls[n]?.(text); await settle() }, count: () => calls.length }
}

test('a step or a question the label found late, after a turn he did not begin, is still marked', async ($, on) => {
  const l = byHand()
  const a = app(on, l)
  await turn($, 't1', 'сделай', LOGIN)
  await turn($, 't2', ENDED, 'Готово.', 'task-notification')
  expect(a.title()).toBe('Chats: status icon')
  await l.reply(0, 'ACTION')
  expect(a.title()).toBe('🟣 Chats: status icon')
  await turn($, 't3', 'выполнил', LONG)
  await turn($, 't4', ENDED, 'Готово.', 'task-notification')
  await l.reply(1, 'ANSWER')
  expect(a.title()).toBe('🔵 Chats: status icon')
})

test('a failed label is asked again although a turn he did not begin came between', async ($, on) => {
  let calls = 0
  const a = app(on, { label: () => (++calls === 1 ? '' : 'ACTION') })
  await turn($, 't1', 'сделай', LOGIN)
  await turn($, 't2', ENDED, 'Готово.', 'task-notification')
  expect(a.title()).toBe('Chats: status icon')
  await a.clock.advance(30_000)
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
})

test('a late "stuck" does not mark a chat whose newer turn finished the work', async ($, on) => {
  const l = byHand()
  const a = app(on, l)
  await turn($, 't1', 'сделай', LONG)
  await turn($, 't2', ENDED, LONG, 'task-notification')
  await l.reply(1, 'DONE')
  await l.reply(0, 'STUCK')
  expect(a.title()).toBe('Chats: status icon')
})

test('an error or a stop in a turn he did not begin does not forget his step', async ($, on) => {
  let says = 'ACTION'
  const a = app(on, { label: () => says })
  await turn($, 't1', 'сделай', LOGIN)
  await $.prompt.submit(promptInput({ text: ENDED, origin: { kind: 'task-notification' } }))
  await $.turn.start({ text: ENDED, turnId: 't2' })
  await $.turn.complete(turnInput('', { reason: 'error', turnId: 't2' }))
  await settle()
  expect(a.title()).toBe('🔴 Chats: status icon')
  await turn($, 't3', ENDED, LONG, 'task-notification')
  expect(a.title()).toBe('🟣 Chats: status icon')
})

test('a parallel call of the same tool does not hide an open permission prompt, nor does one failed state read', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  a.state('needs_input')
  await $.classic.PermissionRequest({ tool_name: 'WebFetch', tool_input: {} })
  await a.clock.advance(4000)
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  await $.tool.call({ tool: 'WebFetch', url: 'https://example.com', prompt: 'x' })
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  a.failNext(1)
  await a.clock.advance(6000)
  await settle()
  await a.clock.advance(9000)
  await settle()
  expect(a.title()).toBe('🔵 Chats: status icon')
  a.state('working')
  await a.clock.advance(14_000)
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

test('a permission prompt whose state can no longer be read does not stay blue for good', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  a.state('needs_input')
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: {} })
  await a.clock.advance(4000)
  await settle()
  a.failNext(16)
  await later(a, 30)
  expect(a.title()).toBe('🟡 Chats: status icon')
})

// 2026-12-22, the app's own words in the transcripts of that day; a cloud session is in no list the hook can read.
for (const note of [
  'The user started your suggested background task task_310018b3 ("R182: live lists") in a separate cloud session. It is running independently.',
  'The user started your suggested background task task_310018b3 ("R182: live lists") in a separate local session. It is running independently.',
  'The cloud session for task task_310018b3 ("R182: live lists") ended its first turn. That does not mean the task is done.',
]) {
  test(`a started card no longer waits: ${note.slice(0, 48)}… ${note.includes('cloud') ? 'cloud' : 'local'}`, async ($, on) => {
    const a = app(on, { label: () => 'DONE', out: (t) => (t === 'mcp__ccd_session__start_session' ? CARD : undefined) })
    await $.turn.start({ text: 'x', turnId: 't1' })
    await $.tool.call(propose)
    await $.turn.complete(turnInput('Готово, дальше ничего.', { turnId: 't1' }))
    await settle()
    expect(a.title()).toBe('🟣 Chats: status icon')
    const told = `<system-reminder>\n${note}\n</system-reminder>`
    await $.prompt.submit(promptInput({ text: told, origin: { kind: 'sdk' } }))
    await $.turn.start({ text: told, turnId: 't2' })
    await $.turn.complete(turnInput('Готово, дальше ничего.', { turnId: 't2' }))
    await settle()
    expect(a.title()).toBe('Chats: status icon')
  })
}
test('a label in flight marks nothing after /clear or /compact', async ($, on) => {
  const l = byHand()
  const a = app(on, l)
  await turn($, 't1', 'сделай', LOGIN)
  await $.classic.SessionStart({ source: 'clear', transcript_path: '/x/t.jsonl' })
  await l.reply(0, 'ACTION')
  expect(a.title()).toBe('Chats: status icon')
  await turn($, 't2', 'сделай', LOGIN)
  await $.session.compact({ trigger: 'manual', messages: [said('user', 'сделай')] })
  await l.reply(1, 'ACTION')
  expect(a.title()).toBe('Chats: status icon')
  await turn($, 't3', 'сделай', LOGIN)
  await l.reply(2, '')
  await $.classic.SessionStart({ source: 'clear', transcript_path: '/x/t.jsonl' })
  await a.clock.advance(1_000_000)
  await settle()
  expect(l.count()).toBe(3)
})

test('/compact keeps the yellow of a chat whose agents still run', async ($, on) => {
  const a = app(on, { agents: () => [agent('running')] })
  await launched($, a)
  await $.session.compact({ trigger: 'manual', messages: [said('user', 'сделай')] })
  await settle()
  expect(a.title()).toBe('🟡 Chats: status icon')
})

for (const mark of [ANSWER, STUCK, ERROR]) {
  test(`a card hidden under ${mark} is still known after a restart`, async ($, on) => {
    let opening = true
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    const a = app(on, { title: `${mark} Docs`, rows: [said('user', 'x'), said('assistant', '', [cardUse]), said('assistant', 'Готово.')], label: () => (mark === ANSWER && opening ? 'ANSWER' : 'DONE') })
    await $.session.start(START)
    await settle()
    opening = false
    // a card counts before a stop
    expect(a.title()).toBe(mark === STUCK ? '🟣 Docs' : `${mark} Docs`)
    await turn($, 't1', 'да', 'Готово.')
    expect(a.title()).toBe('🟣 Docs')
  })
}

test('a chat woken by another chat before the load is done still finds its card and its page', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const prompts: string[] = []
  const a = app(on, { title: '🟣 Docs', rows: [said('user', 'x'), said('assistant', '', [cardUse, pageUse]), said('assistant', 'Готово.')], label: (p) => { prompts.push(p); return 'ACTION' } })
  const load = $.session.start(START)
  await $.prompt.submit(promptInput({ text: 'Компьютер перезагрузился', origin: { kind: 'peer' } }))
  await $.turn.start({ text: 'Компьютер перезагрузился', turnId: 't1' })
  await load
  await settle()
  await $.turn.complete(turnInput('Принял.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟣 Docs')
  await $.tool.call({ tool: 'mcp__ccd_session__dismiss_task', task_id: 'task_310018b3' })
  await turn($, 't2', 'дальше', 'Готово.')
  expect(prompts.at(-1)).toContain('the assistant made a page or file')
})

test('his own message sent before the load is done does not lose a waiting card', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🟣 Docs', rows: [said('user', 'x'), said('assistant', '', [cardUse]), said('assistant', 'Готово.'), said('user', 'дальше')], label: () => 'DONE' })
  const load = $.session.start(START)
  await $.turn.start({ text: 'дальше', turnId: 't1' })
  await load
  await settle()
  expect(a.title()).toBe('🟡 Docs')
  await $.turn.complete(turnInput('Готово.', { turnId: 't1' }))
  await settle()
  expect(a.title()).toBe('🟣 Docs')
})

test('W5, W6 a repeating schedule does not hide a stop; a one-time wake-up does', async ($, on) => {
  const a = app(on, { label: () => 'STUCK' })
  for (const [id, recurring, want] of [['t1', true, '🟠'], ['t2', false, '🟡']] as const) {
    await $.turn.start({ text: 'следи', turnId: id })
    await $.classic.Stop({ stop_hook_active: false, background_tasks: [], session_crons: [{ id: 'c1', schedule: '10 * * * *', recurring, prompt: 'проверь' }] })
    await $.turn.complete(turnInput(LONG, { turnId: id }))
    await settle()
    expect(a.title()).toBe(`${want} Chats: status icon`)
  }
})

test('P9 a step named while its agents still run is purple at once and stays so when they are done', async ($, on) => {
  let status: AgentInfo['status'] = 'running'
  const a = app(on, { agents: () => [agent(status)], label: (p) => (p.includes('npm run login') ? 'ACTION' : 'DONE') })
  await turn($, 't1', 'сделай', LOGIN)
  expect(a.title()).toBe('🟣 Chats: status icon')
  status = 'completed'
  await turn($, 't2', ENDED, 'Готово.', 'task-notification')
  expect(a.title()).toBe('🟣 Chats: status icon')
})

test('a step named beside a card stays purple after the card is started', async ($, on) => {
  const a = app(on, { label: () => 'ACTION', out: (t) => (t === 'mcp__ccd_session__start_session' ? CARD : undefined) })
  await $.turn.start({ text: 'x', turnId: 't1' })
  await $.tool.call(propose)
  await $.turn.complete(turnInput(LOGIN, { turnId: 't1' }))
  await turn($, 't2', 'The user started your proposal task_310018b3 ("R182: live lists")', 'Принял.', 'peer')
  expect(a.title()).toBe('🟣 Chats: status icon')
})

test('a purple with no page behind it is a step after a restart: his message answers it and the label hears of no page', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const prompts: string[] = []
  const a = app(on, { title: '🟣 Docs', rows: [said('user', 'x'), said('assistant', LOGIN)], label: (p) => { prompts.push(p); return p.includes('выполнил') ? 'DONE' : 'ACTION' } })
  await $.session.start(START)
  await settle()
  await turn($, 't1', ENDED, LONG, 'task-notification')
  expect(a.title()).toBe('🟣 Docs')
  await turn($, 't2', 'выполнил', LONG)
  expect(a.title()).toBe('Docs')
  expect(prompts.join('')).not.toContain('the assistant made a page or file')
})

test('a chat opened by his message is yellow at the load, before the turn begins', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🟣 Docs', rows: [said('user', 'x'), said('assistant', LOGIN)] })
  a.running(true)
  await $.session.start(START)
  await settle()
  expect(a.title()).toBe('🟡 Docs')
  // the message was taken back before a turn began: what waited still waits
  a.running(false)
  await a.clock.advance(4000)
  await settle()
  expect(a.title()).toBe('🟣 Docs')
})

test('a chat opened by his /compact does not get its old mark back', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🟣 Docs', rows: [said('user', 'x'), said('assistant', LOGIN)] })
  a.running(true)
  await $.session.start(START)
  await settle()
  await $.session.compact({ trigger: 'manual', messages: [said('user', 'x')] })
  a.running(false)
  await a.clock.advance(4000)
  await settle()
  expect(a.title()).toBe('Docs')
})

test('a page still waits when the message that opened the chat is already in the transcript', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const prompts: string[] = []
  const a = app(on, { title: '🟣 Docs', rows: [said('user', 'x'), said('assistant', '', [pageUse]), said('assistant', 'Готово.'), said('user', 'да, пушь')], label: (p) => { prompts.push(p); return 'ACTION' } })
  a.running(true)
  await $.session.start(START)
  await settle()
  await turn($, 't1', 'да, пушь', 'Запушено.')
  expect(prompts.at(-1)).toContain('the assistant made a page or file')
  expect(a.title()).toBe('🟣 Docs')
})

// The table's rows that live in this layer (docs/STATES.md).
test('Q5 a prompt that auto mode decides by itself never turns blue', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  a.state('working')
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: {} })
  for (let i = 0; i < 4; i++) { await a.clock.advance(30_000); await settle() }
  expect(a.titles).toEqual(['🟡 Chats: status icon'])
})

test('N2, N5 its own rename keeps the mark, and a right title is not written again', async ($, on) => {
  const a = app(on)
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await settle()
  await $.tool.call({ tool: 'mcp__ccd_session_mgmt__set_session_title', session_id: 'self', title: 'Docs: links' })
  await settle()
  expect(a.title()).toBe('🟡 Docs: links')
  const sets = a.sets()
  for (let i = 0; i < 3; i++) { await a.clock.advance(21_000); await $.tool.call({ tool: 'Read', file_path: 'a.ts' }); await settle() }
  expect(a.sets()).toBe(sets)
})

test('N8 without a Windows profile the files go to HOME, as on macOS and Linux', async ($, on) => {
  const a = app(on, { env: { HOME: '/home/me/' } })
  await turn($, 't1', 'сделай', ASKS)
  expect([...a.files.keys()].map((k) => k.replace(/me\.\w+\.jsonl$/u, 'me.x.jsonl').replace(/^[A-Z]:/u, '')).toSorted()).toEqual(['/home/me/.claude/stacklight/me.x.jsonl', '/home/me/.claude/stacklight/state/local_me.json'])
})

test('N7 in a terminal nothing is read, written or asked', async ($, on) => {
  let asked = 0
  const a = app(on, { env: { ...CFG, CLAUDE_CODE_HOST_SESSION_ID: '' }, label: () => { asked++; return 'DONE' } })
  await turn($, 't1', 'сделай', LONG)
  expect([a.files.size, a.titles.length, asked]).toEqual([0, 0, 0])
})

test('N7 without the app nothing is written: a headless run in a chat\'s shell carries that chat\'s id', async ($, on) => {
  const a = app(on, { env: CFG, failGets: 1000 })
  await turn($, 't1', 'сделай', ASKS)
  expect([...a.files.keys()].filter((k) => k.includes('/state/'))).toEqual([])
  expect(a.titles).toEqual([])
})

// Chats whose process is gone, as list_sessions tells of them.
const other = (id: string, title: string, o: Record<string, unknown> = {}) => ({ sessionId: id, title, label: `"${title}" (title set by an agent)`, isRunning: false, state: 'idle', live: false, ...o })
const fileOf = (id: string): string => `C:/cfg/stacklight/state/${id}.json`

test('L3 the first chat opened after a crash corrects the others, and only those it may', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const rows = [
    other('local_cut', '🟡 Cut off'), // its file says a turn ran
    other('local_old', '🟡 No file'), // an older version's: judged when it is opened
    other('local_asks', '🟡 Asks'), // a question waits under a turn that had ended
    other('local_waits', '🟡 Waits'), // another chat will wake it
    other('local_live', '🟡 Live', { live: true, state: 'working' }),
    other('local_named', '🟡 Named by him', { label: '"Named by him"' }),
    other('local_fine', '🔵 Fine'),
  ]
  const saved = {
    [fileOf('local_cut')]: JSON.stringify({ ...FRESH, turn: 1, run: 'yes' }),
    [fileOf('local_asks')]: JSON.stringify({ ...FRESH, turn: 1, question: { text: 'Push?', turn: 1, seen: false } }),
    [fileOf('local_waits')]: JSON.stringify({ ...FRESH, turn: 1, rest: 'waits' }),
  }
  const a = app(on, { env: CFG, saved, others: rows })
  await $.session.start(START)
  await settle()
  expect(a.renamed()).toEqual({ local_cut: '🟠 Cut off', local_asks: '🔵 Asks' })
})

// 2026-12-30: with 200 chats the list was always cut, and a 🟡 of a dead chat stood for six days.
test('L3 a list too long for the engine is asked for again, shorter', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const saved = { [fileOf('local_cut')]: JSON.stringify({ ...FRESH, turn: 1, run: 'yes' }) }
  const a = app(on, { env: CFG, saved, others: [other('local_cut', '🟡 Cut off')], fits: 50 })
  await $.session.start(START)
  await settle()
  expect(a.renamed()).toEqual({ local_cut: '🟠 Cut off' })
})

test('P7 a chat started from a card takes the purple off the chat that proposed it', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const card = { id: 'task_1', title: 'Chats: status icon', at: 1_000_000 }
  const saved = { [fileOf('local_parent')]: JSON.stringify({ ...FRESH, turn: 1, cards: [card] }) }
  const a = app(on, { env: CFG, parent: 'local_parent', saved, others: [other('local_parent', '🟣 Hub', { live: true })] })
  await $.session.start(START)
  await settle()
  expect(a.renamed()).toEqual({ local_parent: 'Hub' })
})

test('T11 a closing app leaves the cut-off turn in the file and, in time, in the title', async ($, on) => {
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  const a = app(on, { env: CFG })
  await $.turn.start({ text: 'сделай', turnId: 't1' })
  await settle()
  await $.session.end({ reason: 'other', sessionId: 'me', resume: { id: 'me' } })
  await settle()
  expect(JSON.parse(a.files.get(OPEN) ?? '{}')).toMatchObject({ run: 'no', stop: { turn: 1 } })
  expect(a.title()).toBe('🟠 Chats: status icon')
})

test('L2 a turn the old process was in is orange when the chat opens again', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🟡 Docs', env: CFG, saved: { [OPEN]: JSON.stringify({ ...FRESH, turn: 1, run: 'yes' }) } })
  await $.session.start(START)
  await settle()
  expect(a.title()).toBe('🟠 Docs')
})

// 2026-12-23: an update that open chats took by themselves turned six of them orange while their tests ran on.
for (const mark of ['🟡', '🔵', '🟣', '🟠'])
  test(`L6 an update from 1.0.13 while the chat's own work runs ends ${mark} in yellow, and the reading is told of the work`, async ($, on) => {
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    const prompts: string[] = []
    const a = app(on, { title: `${mark} Docs`, rows: [said('user', 'сделай'), said('assistant', 'Коммиты отправлены. Жду снимки экранов.')], label: (p) => { prompts.push(p); return 'nothing | RUNNING | SETTLED' } })
    a.store.set('own', true)
    await $.session.start(START)
    await settle()
    expect(a.title()).toBe('🟡 Docs')
    expect(prompts[0]).toContain('is still running')
  })
test('L6 with nothing kept, the app tells at an update whether own work runs', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🟡 Docs', rows: [said('user', 'сделай'), said('assistant', 'Жду прогон тестов.')], label: () => 'nothing | RUNNING' })
  a.state('working')
  await $.session.start(START)
  await settle()
  expect(a.title()).toBe('🟡 Docs')
})

// A reload in the middle of things: what the copy before was told last may never have reached the file.
const callsBash = said('assistant', '', [{ tool_use_id: 'b', tool: 'Bash', input: {} }])
const inTurn = JSON.stringify({ ...FRESH, turn: 1, run: 'yes' })
test('L6 a reload whose turn ended in the copy before it reads the last message', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🟡 Docs', env: CFG, reloaded: true, saved: { [OPEN]: inTurn }, rows: [said('user', 'x'), said('assistant', LONG)], label: () => 'STUCK' })
  await $.session.start(START)
  await settle()
  await later(a, 2)
  expect(a.title()).toBe('🟠 Docs')
})
test('L6 a reload under a permission prompt lets the blue go when the app no longer asks', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🔵 Docs', env: CFG, reloaded: true, saved: { [OPEN]: JSON.stringify({ ...FRESH, turn: 1, run: 'yes', dialogs: ['permission prompt'] }) } })
  a.running(true)
  a.state('needs_input')
  await $.session.start(START)
  await settle()
  await later(a, 4)
  expect(a.title()).toBe('🔵 Docs')
  a.state('working')
  await later(a, 4)
  expect(a.title()).toBe('🟡 Docs')
})
for (const runs of [true, false])
  test(`L8 an update under an open question dialog is blue, the app ${runs ? 'running' : 'not running'} the turn`, async ($, on) => {
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    const a = app(on, { title: '🔵 Docs', env: CFG, rows: [said('user', 'x'), said('assistant', '', [{ tool_use_id: 'q', tool: 'AskUserQuestion', input: {} }])] })
    a.state('needs_input')
    a.running(runs)
    await $.session.start(START)
    await settle()
    expect(a.title()).toBe('🔵 Docs')
    await later(a, 10)
    expect(a.title()).toBe('🔵 Docs')
    a.state('working')
    a.running(true)
    await later(a, 4)
    expect(a.title()).toBe('🟡 Docs')
  })
test('L6 an update in the middle of a turn: a silent app is no stop, and Esc leaves no mark', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🟡 Docs', env: CFG, rows: [said('user', 'x'), callsBash] })
  a.running(true)
  await $.session.start(START)
  await settle()
  a.failNext(1)
  await later(a, 6)
  expect(a.title()).toBe('🟡 Docs')
  a.running(false)
  await $.turn.complete(turnInput('', { reason: 'aborted', isAborted: true }))
  await settle()
  expect(a.title()).toBe('Docs')
})
test('L6 the copy before a reload writes no more', async ($, on) => {
  const a = app(on, { env: CFG })
  await $.turn.start({ text: 'x', turnId: 't1' })
  await settle()
  a.store.set('copy', 'a newer one')
  await $.turn.complete(turnInput('Пушить?'))
  await later(a, 3)
  expect(a.title()).toBe('🟡 Chats: status icon')
})
test('P7 a card he clicks right after the turn is gone at the next look', async ($, on) => {
  const others: Record<string, unknown>[] = []
  const a = app(on, { env: CFG, others, out: (t) => (t === 'mcp__ccd_session__start_session' ? CARD : undefined), label: () => 'DONE' })
  await $.turn.start({ text: 'x', turnId: 't1' })
  await $.tool.call(propose)
  await $.turn.complete(turnInput('Готово.'))
  await settle()
  expect(a.title()).toBe('🟣 Chats: status icon')
  others.push(other('local_kid', '🟡 R182: live lists', { live: true, startedBy: 'local_me' }))
  await later(a, 1)
  expect(a.title()).toBe('Chats: status icon')
})
test('P8 an old card in the transcript of a chat with no file is not counted', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🟡 Docs', env: CFG, rows: [said('user', 'x'), said('assistant', '', [cardUse]), said('user', 'дальше'), said('assistant', LONG)], label: () => 'DONE' })
  await $.session.start(START)
  await settle()
  expect(a.title()).toBe('Docs')
})
for (const where of ['load', 'end'] as const)
  test(`N3 one question to the app that never comes back holds nothing up: ${where}`, async ($, on) => {
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    const a = app(on, { title: '🔵 Docs', env: CFG, failGets: where === 'load' ? -1 : 0, rows: [said('user', 'x'), said('assistant', 'Пушить?')], label: () => 'DONE' })
    await $.session.start(START)
    await settle()
    await $.turn.start({ text: 'дальше', turnId: 't1' })
    if (where === 'end') a.failNext(-1)
    await $.turn.complete(turnInput(LONG, { turnId: 't1' }))
    await later(a, 4)
    expect(a.title()).toBe('Docs')
  })
test('N3 an app that is silent for minutes gets its title in the end', async ($, on) => {
  const a = app(on, { env: CFG })
  await $.turn.start({ text: 'x', turnId: 't1' })
  await settle()
  a.failNext(8)
  await $.turn.complete(turnInput('Готово.'))
  await later(a, 40)
  expect(a.title()).toBe('Chats: status icon')
})
test('L8 an app that is silent at the first look costs no question and no reading', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🔵 Docs', env: CFG, failGets: 2, rows: [said('user', 'x'), said('assistant', 'Пушить?')], label: () => 'DONE | OPEN' })
  await $.session.start(START)
  await turn($, 't1', ENDED, 'Ок.', 'task-notification')
  await later(a, 2)
  expect(a.title()).toBe('🔵 Docs')
})
test('L7 a reading that failed is asked again by the next process', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: 'Docs', env: CFG, saved: { [OPEN]: JSON.stringify({ ...FRESH, turn: 1, due: true }) }, rows: [said('user', 'x'), said('assistant', LOGIN)], label: () => 'ACTION' })
  await $.session.start(START)
  await settle()
  expect(a.title()).toBe('🟣 Docs')
})
test('L13 a late reading of a message the chat went on after is dropped', async ($, on) => {
  let n = 0
  const a = app(on, { env: CFG, label: () => { n++; return n === 1 ? '' : n === 2 ? 'DONE' : 'STUCK' } })
  await $.turn.start({ text: 'x', turnId: 't1' })
  await $.turn.complete(turnInput(LONG))
  await settle()
  await $.tool.call({ tool: 'Bash', command: 'git push' })
  await $.turn.complete(turnInput(LEFT))
  await later(a, 6)
  expect(a.title()).toBe('Chats: status icon')
})

// The person's right click in the sidebar.
const APP = { ...CFG, APPDATA: 'C:/app', CLAUDE_CODE_ACCOUNT_UUID: 'acc', CLAUDE_CODE_ORGANIZATION_UUID: 'org' }
const recordOf = (id: string): string => `C:/app/Claude/claude-code-sessions/acc/org/${id}.json`
const openedAt = (at: number): string => JSON.stringify({ lastFocusedAt: at })
const seconds = async (a: { clock: { advance: (ms: number) => unknown } }, n: number): Promise<void> => { for (let i = 0; i < n; i++) { await a.clock.advance(1000); await settle() } }
const BLUE = JSON.stringify({ ...FRESH, turn: 1, question: { text: 'Push?', turn: 1, seen: false } })
const PURPLE = JSON.stringify({ ...FRESH, turn: 1, page: true })

test('L15 a chat marked unread and then read loses its mark and what it waited for', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🔵 Docs', env: APP, saved: { [OPEN]: BLUE, [recordOf('local_me')]: openedAt(1) }, shown: () => 'local_me' })
  await $.session.start(START)
  await settle()
  await seconds(a, 2) // he need not wait after a reload
  a.state('unread')
  await seconds(a, 2)
  expect(a.title()).toBe('🔵 Docs')
  a.state('idle')
  await seconds(a, 5)
  expect(a.title()).toBe('Docs')
  expect(JSON.parse(a.files.get(OPEN) ?? '{}')).toMatchObject({ question: null })
})

test('L15 a chat opened after he marked it read, to see the mark go, loses it too', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  let shown = 'local_other'
  const a = app(on, { title: '🔵 Docs', env: APP, saved: { [OPEN]: BLUE, [recordOf('local_me')]: openedAt(1) }, shown: () => shown })
  await $.session.start(START)
  await settle()
  await seconds(a, 2)
  a.state('unread')
  await seconds(a, 2)
  a.state('idle')
  await seconds(a, 1)
  shown = 'local_me'
  a.files.set(recordOf('local_me'), openedAt(1_006_000))
  await seconds(a, 3)
  expect(a.title()).toBe('Docs')
})

test('L16 a chat marked unread to come back to keeps its mark when he opens it, before the record tells', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  let shown = 'local_other'
  const a = app(on, { title: '🔵 Docs', env: APP, saved: { [OPEN]: BLUE, [recordOf('local_me')]: openedAt(1) }, shown: () => shown })
  await $.session.start(START)
  await settle()
  await seconds(a, 2)
  a.state('unread')
  await seconds(a, 60)
  shown = 'local_me'
  a.state('idle')
  await seconds(a, 5)
  expect(a.title()).toBe('🔵 Docs')
})

test('L16 the dot of a turn that has just ended is not his, though the row was idle for a moment', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const a = app(on, { title: '🔵 Docs', env: APP, saved: { [OPEN]: BLUE, [recordOf('local_me')]: openedAt(1) }, shown: () => 'local_me', active: () => 1_000_000 })
  await $.session.start(START)
  await settle()
  await seconds(a, 1)
  a.state('unread')
  await seconds(a, 5)
  a.state('idle') // back in the window that shows it
  await seconds(a, 5)
  expect(a.title()).toBe('🔵 Docs')
})

test('L16 the dot that goes because he opened the chat, or came back to it, leaves the mark', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  let shown = 'local_me'
  const a = app(on, { title: '🔵 Docs', env: APP, saved: { [OPEN]: BLUE, [recordOf('local_me')]: openedAt(1) }, shown: () => shown })
  a.state('unread')
  await $.session.start(START)
  await settle()
  await seconds(a, 2)
  a.state('idle') // on screen: the app did it when the window got the focus
  await seconds(a, 12)
  expect(a.title()).toBe('🔵 Docs')
  shown = 'local_other'
  a.state('unread')
  await seconds(a, 2)
  a.files.set(recordOf('local_me'), openedAt(1_016_000))
  a.state('idle') // opened, and left again before the look
  await seconds(a, 5)
  expect(a.title()).toBe('🔵 Docs')
  a.files.delete(recordOf('local_me'))
  a.state('unread')
  await seconds(a, 2)
  a.state('idle') // nothing tells whether he opened it
  await seconds(a, 5)
  expect(a.title()).toBe('🔵 Docs')
})

test('L15 the marks of chats without a process are taken off by one that has one', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const others = [other('local_unread', '🟣 Unread', { state: 'unread' }), other('local_asks', '🟣 Asks', { state: 'needs_input' }), other('local_opened', '🟣 Opened', { state: 'unread' })]
  const saved = Object.fromEntries(others.flatMap((o) => [[fileOf(o.sessionId), PURPLE], [recordOf(o.sessionId), openedAt(1)]]))
  saved[recordOf('local_me')] = openedAt(1)
  const a = app(on, { env: APP, saved, others })
  await $.session.start(START)
  await settle()
  await seconds(a, 3)
  a.files.set(recordOf('local_opened'), openedAt(1_003_000))
  for (const o of others) o.state = 'idle'
  await seconds(a, 5)
  expect(a.renamed()).toEqual({ local_unread: 'Unread', local_asks: 'Asks' })
  expect(JSON.parse(a.files.get(fileOf('local_unread')) ?? '{}')).toMatchObject({ page: false })
  expect(JSON.parse(a.files.get(fileOf('local_opened')) ?? '{}')).toMatchObject({ page: true })
})

test('L15 one chat per app window looks after the others', async ($, on) => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  const o = other('local_unread', '🟣 Unread', { state: 'unread' })
  const a = app(on, { env: APP, saved: { [recordOf('local_me')]: openedAt(1), [fileOf('local_unread')]: PURPLE, [recordOf('local_unread')]: openedAt(1), 'C:/cfg/stacklight/lead/C__app_Claude_claude-code-sessions_acc_org.json': JSON.stringify({ copy: 'another', at: 1_000_000 }) }, others: [o] })
  await $.session.start(START)
  await settle()
  await seconds(a, 3)
  o.state = 'idle'
  await seconds(a, 5)
  expect(a.renamed()).toEqual({})
  o.state = 'unread'
  await seconds(a, 120) // the other one is gone
  o.state = 'idle'
  await seconds(a, 5)
  expect(a.renamed()).toEqual({ local_unread: 'Unread' })
})
