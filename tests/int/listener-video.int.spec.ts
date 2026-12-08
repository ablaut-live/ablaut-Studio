import { beforeEach, describe, expect, it } from 'vitest'

import {
  listenerVideoKey,
  loadListenerVideoPreference,
  saveListenerVideoPreference,
} from '@/lib/listener-video'

describe('listener video preference', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('shows video until the listener turns it off', () => {
    const key = listenerVideoKey('swiss-2026', 'ro')

    expect(loadListenerVideoPreference(key)).toBe(true)

    saveListenerVideoPreference(key, false)

    expect(loadListenerVideoPreference(key)).toBe(false)
  })

  it('comes back on once the listener asks for it again', () => {
    const key = listenerVideoKey('swiss-2026', 'ro')

    saveListenerVideoPreference(key, false)
    saveListenerVideoPreference(key, true)

    expect(loadListenerVideoPreference(key)).toBe(true)
  })

  it('keeps channels apart', () => {
    const romanian = listenerVideoKey('swiss-2026', 'ro')
    const french = listenerVideoKey('swiss-2026', 'fr')

    saveListenerVideoPreference(romanian, false)

    expect(loadListenerVideoPreference(romanian)).toBe(false)
    expect(loadListenerVideoPreference(french)).toBe(true)
  })

  it('keeps the same channel slug apart across events', () => {
    const swiss = listenerVideoKey('swiss-2026', 'ro')
    const ivory = listenerVideoKey('ivorycoast-2026', 'ro')

    saveListenerVideoPreference(swiss, false)

    expect(loadListenerVideoPreference(ivory)).toBe(true)
  })

  it('falls back to showing video when the stored value is not usable', () => {
    const key = listenerVideoKey('swiss-2026', 'ro')

    window.localStorage.setItem('ablaut.listenerVideo.v1', 'not json')

    expect(loadListenerVideoPreference(key)).toBe(true)

    window.localStorage.setItem('ablaut.listenerVideo.v1', JSON.stringify([1, 2, 3]))

    expect(loadListenerVideoPreference(key)).toBe(true)

    window.localStorage.setItem(
      'ablaut.listenerVideo.v1',
      JSON.stringify({ 'swiss-2026/ro': 'nope' }),
    )

    expect(loadListenerVideoPreference(key)).toBe(true)
  })
})
