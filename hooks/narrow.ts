// What an event or a tool input holds is only known to be JSON: these read it without a cast.

// What `String(value ?? '')` gives for the values a tool input or an event can hold (JSON): the text itself, '' for a
// missing one, `String` of a number or boolean, the comma-joined items of an array, `[object Object]` for an object.
export function asText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return ''
  if (Array.isArray(value)) return value.map((item) => (item === undefined || item === null ? '' : asText(item))).join(',')
  if (typeof value === 'object') return '[object Object]'
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  return ''
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
// One field of an event or input, `undefined` when it is not an object.
export const field = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined)
// The fields of an event or input, none when it is not an object.
export const fieldsOf = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})

// `if (value)` on a string that may be missing: true for a text with something in it, and narrows to `string`.
export function has(value: string | null | undefined): value is string {
  return value !== undefined && value !== null && value !== ''
}
