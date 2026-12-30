import { type Dollar, focusedAt, onScreen, readChat, trace } from './app.ts'

// Whether the person set a chat's sidebar dot to read by hand («Mark as read», «Mark as completed»). The app tells only the dot, and it
// also goes out when he opens the chat, or comes back to the window with the chat on screen. Both must leave the mark, so each is ruled out.

/** The app writes the time a chat was opened into its record about a second later (2026-12-30: the median of 482 chats is 1.03 s). */
export const OPENED_MS = 1500
/** The click that opens a chat clears its dot too, and its time may be taken a moment after that. */
const SAME_CLICK_MS = 250
/**
 * At a turn's end the dot may show a moment after the row is idle; only one that comes this long after the chat's last activity is his. Counted
 * from that and not from the first look: he clicks right after a reload too (owner, 2026-12-30: ten seconds of looks were too many).
 */
export const AT_REST_MS = 3000

/** `byHand`: he marked it unread himself, with the chat on screen. */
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
  const at = await $.clock.now()
  const now = look(was, row.dot, row.activeAt, at)
  if (now?.byHand === true && was?.byHand !== true) now.byHand = await onScreen($, id)
  if (now === undefined) sights.delete(id)
  else sights.set(id, now)
  if (was === undefined || !waits(was.dot) || now?.dot !== 'idle' || now.activeAt !== was.activeAt) return
  // On screen now: he opened it, or came back to the window that shows it, and the app marked it read. Never one that he marked unread there.
  if (!was.byHand && (await onScreen($, id))) { void trace($, { at: 'dot gone', id, why: 'on screen' }); return }
  $.clock.after(OPENED_MS, () => {
    void focusedAt($, id).then((opened) => {
      // He may open it after the click, to see the mark go (owner, 2026-12-30: that took two of his three tries).
      if (opened !== undefined && (opened < was.since || opened > at + SAME_CLICK_MS)) return then()
      return trace($, { at: 'dot gone', id, why: opened === undefined ? 'no record of the chat' : 'opened' })
    }).catch(() => undefined)
  })
}
