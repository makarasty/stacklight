import { type Dollar, focusedAt, onScreen, readChat, trace } from './app.ts'

// Whether the person set a chat's sidebar dot to read by hand («Mark as read», «Mark as completed»). The app tells only the dot, and it
// also goes out when he opens the chat, or comes back to the window with the chat on screen. Both must leave the mark, so each is ruled out.

/** The app writes the time a chat was opened into its record within a second (2026-12-30, four chats). */
export const OPENED_MS = 3000
/**
 * At a turn's end the dot may show a moment after the row is idle; only one that comes this long after the chat's last activity is his. Counted
 * from that and not from the first look: he clicks right after a reload too (owner, 2026-12-30: ten seconds of looks were too many).
 */
export const AT_REST_MS = 3000

type Sight = { dot: string; since: number; activeAt: string; byHand: boolean }
const waits = (dot: string): boolean => dot === 'unread' || dot === 'needs_input' || dot === 'failed'

/** What is known of a chat's dot after one more look; `undefined` when the window cannot tell it. */
export function look(was: Sight | undefined, dot: string, activeAt: string, at: number): Sight | undefined {
  if (dot === '') return undefined
  const same = was?.activeAt === activeAt
  if (same && (was.dot === dot || (waits(was.dot) && waits(dot)))) return { ...was, dot }
  return { dot, activeAt, since: at, byHand: same && dot === 'unread' && was.dot === 'idle' && at - Date.parse(activeAt) >= AT_REST_MS }
}

const sights = new Map<string, Sight>()
/** One look at a chat; `then` is called, a few seconds later, when he marked it read since the last one. */
export async function lookAtDot($: Pick<Dollar, 'tool' | 'clock' | 'env' | 'fs' | 'session'>, id: string, then: () => Promise<void>): Promise<void> {
  const row = await readChat($, id)
  if (row === undefined) return
  const was = sights.get(id)
  const now = look(was, row.dot, row.activeAt, await $.clock.now())
  if (now === undefined) sights.delete(id)
  else sights.set(id, now)
  if (was === undefined || !waits(was.dot) || now?.dot !== 'idle' || now.activeAt !== was.activeAt) return
  // Back in the window, the app marks the chat on screen read by itself, but never one that he marked unread there.
  if (!was.byHand && (await onScreen($, id))) { void trace($, { at: 'dot gone', id, why: 'on screen' }); return }
  $.clock.after(OPENED_MS, () => {
    void focusedAt($, id).then((opened) => {
      if (opened !== undefined && opened < was.since) return then()
      return trace($, { at: 'dot gone', id, why: opened === undefined ? 'no record of the chat' : 'opened' })
    }).catch(() => undefined)
  })
}
