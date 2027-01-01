export type SortDir = 'up' | 'down'

/** The order of a list. `dir` is null for an order that only runs one way, like Popular. */
export type SortValue = { key: string; dir: SortDir | null }

/** What an order compares, which is also how its two directions are called. */
export type SortKind = 'date' | 'text' | 'count' | 'length'

/** An order to pick. `dir` is the way it runs at first. */
export type SortOption = { key: string; label: string; dir: SortDir | null; kind?: SortKind }

type Value = string | number | null | undefined
export type SortField<T> = { kind: SortKind; of: (item: T) => Value }
/** The orders a list can be sorted by. An order that is not here leaves the list as it is. */
export type SortFields<T> = Record<string, SortField<T>>

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

// An item without a value goes last whichever way the list runs, so this is settled before the direction.
function missingLast<V>(a: V | null, b: V | null, compare: (a: V, b: V) => number) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  return compare(a, b)
}

/** [year, month, day] of a date Apple gives as 2016, 2016-05 or 2016-05-03; null when there is none. */
export function dateParts(value: Value): [number, number | null, number | null] | null {
  const found = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(String(value ?? '').trim())
  const year = Number(found?.[1])
  if (!found || !year) return null
  const month = Number(found[2]) || null
  return [year, month, month && (Number(found[3]) || null)]
}

// Part by part, so 2016 stays among the releases of 2016, after the ones whose day is known.
function compareDates(a: Value, b: Value, turn: number) {
  return missingLast(dateParts(a), dateParts(b), (x, y) => {
    for (const i of [0, 1, 2]) {
      const order = missingLast(x[i], y[i], (m, n) => turn * (m - n))
      if (order) return order
    }
    return 0
  })
}

const textOf = (value: Value) => String(value ?? '').trim() || null
const compareText = (a: Value, b: Value, turn: number) =>
  missingLast(textOf(a), textOf(b), (x, y) => turn * collator.compare(x, y))

const numberOf = (value: Value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const compareNumbers = (a: Value, b: Value, turn: number) =>
  missingLast(numberOf(a), numberOf(b), (x, y) => turn * (x - y))

/** `items` in the chosen order. Equal ones go by title, then stay in the order they came in. */
export function sortItems<T>(items: T[], value: SortValue, fields: SortFields<T>, title: (item: T) => string): T[] {
  const field = Object.hasOwn(fields, value.key) ? fields[value.key] : null
  if (!field) return items
  const turn = value.dir === 'down' ? -1 : 1
  const compare = field.kind === 'text' ? compareText : field.kind === 'date' ? compareDates : compareNumbers
  return items
    .map((item) => ({ item, by: field.of(item), title: title(item) }))
    .sort((a, b) => compare(a.by, b.by, turn) || compareText(a.title, b.title, 1))
    .map(({ item }) => item)
}

/** What picking `option` gives: its first direction, or the other one when it is already the order. */
export function pickSort(value: SortValue, option: SortOption): SortValue {
  const flip = option.key === value.key && option.dir
  return { key: option.key, dir: flip ? (value.dir === 'up' ? 'down' : 'up') : option.dir }
}

/** A saved order, or the first option when it says nothing this list knows. */
export function readSort(saved: string | null, options: SortOption[]): SortValue {
  const [key, dir] = (saved ?? '').split(':')
  const option = options.find((o) => o.key === key)
  if (option && !option.dir) return { key, dir: null }
  if (option && (dir === 'up' || dir === 'down')) return { key, dir }
  return { key: options[0].key, dir: options[0].dir }
}

export const writeSort = ({ key, dir }: SortValue) => (dir ? `${key}:${dir}` : key)

const SHELVES = ['albums', 'eps', 'singles', 'compilations'] as const
export type Shelf = (typeof SHELVES)[number]
type Release = { name: string; isSingle?: boolean; isCompilation?: boolean }

// Apple flags only one track singles; the rest say what they are at the end of their name.
function shelfOf({ name, isSingle, isCompilation }: Release): Shelf {
  if (isSingle || / - Single$/i.test(name)) return 'singles'
  if (/ EP$/.test(name)) return 'eps'
  return isCompilation ? 'compilations' : 'albums'
}

/** An artist's releases by kind, each shelf in the order they came in, without the empty ones. */
export function shelves<T extends Release>(releases: T[]): { shelf: Shelf; releases: T[] }[] {
  return SHELVES.map((shelf) => ({ shelf, releases: releases.filter((r) => shelfOf(r) === shelf) })).filter(
    (s) => s.releases.length > 0,
  )
}
