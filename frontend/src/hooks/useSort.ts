import { useState } from 'react'

import { readSort, writeSort, type SortOption, type SortValue } from '../lib/sort'

const KEY = 'alacarte-sort:'

function load(list: string) {
  try {
    return localStorage.getItem(KEY + list)
  } catch {
    return null
  }
}

/** The order picked for a list, kept in this browser. The first option is the default, which is not kept. */
export function useSort(list: string, options: SortOption[]) {
  const [value, setValue] = useState(() => readSort(load(list), options))
  const choose = (next: SortValue) => {
    setValue(next)
    try {
      const standard = next.key === options[0].key && next.dir === options[0].dir
      if (standard) localStorage.removeItem(KEY + list)
      else localStorage.setItem(KEY + list, writeSort(next))
    } catch {
      // Without storage the order lasts as long as the page.
    }
  }
  return [value, choose] as const
}
