import { useSearchParams } from 'react-router-dom'

/**
 * A list's search box kept in the URL (`?q=`), so the global search's "View all" can open the list
 * already filtered, and back / reload keep it. Read on every render (no state to sync).
 */
export function useUrlSearch(param = 'q'): [string, (value: string) => void] {
  const [params, setParams] = useSearchParams()
  const set = (value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value) next.set(param, value)
        else next.delete(param)
        return next
      },
      { replace: true },
    )
  return [params.get(param) ?? '', set]
}
