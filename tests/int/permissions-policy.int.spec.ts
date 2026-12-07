import { describe, expect, it } from 'vitest'

import { permissionsPolicyForPath } from '@/middleware'

describe('Permissions-Policy', () => {
  it('allows the camera on the speaker page, which publishes stage video', () => {
    const policy = permissionsPolicyForPath('/speak/swiss-2026/ro')

    expect(policy).toContain('camera=(self)')
  })

  it('allows the camera on the bare /speak path too', () => {
    expect(permissionsPolicyForPath('/speak')).toContain('camera=(self)')
  })

  it('blocks the camera everywhere else', () => {
    for (const path of ['/', '/listen/swiss-2026/ro', '/events', '/o/acme/settings']) {
      expect(permissionsPolicyForPath(path)).toContain('camera=()')
    }
  })

  it('does not let a path merely starting with the word speak through', () => {
    expect(permissionsPolicyForPath('/speakers')).toContain('camera=()')
  })

  it('keeps the microphone allowed and geolocation blocked everywhere', () => {
    for (const path of ['/speak/swiss-2026/ro', '/listen/swiss-2026/ro']) {
      const policy = permissionsPolicyForPath(path)

      expect(policy).toContain('microphone=(self)')
      expect(policy).toContain('geolocation=()')
    }
  })
})
