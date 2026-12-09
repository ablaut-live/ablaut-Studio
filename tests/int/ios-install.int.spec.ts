import { describe, expect, it } from 'vitest'

import { iosInstallChannel, iosInstallCopy } from '@/lib/ios-install'

describe('iOS install link', () => {
  it('recognises a TestFlight public link', () => {
    expect(iosInstallChannel('https://testflight.apple.com/join/gyN4QpJz')).toBe('testFlight')
  })

  it('recognises an App Store link, with or without a storefront', () => {
    expect(iosInstallChannel('https://apps.apple.com/app/id6844758754')).toBe('appStore')
    expect(iosInstallChannel('https://apps.apple.com/ch/app/ablaut/id6844758754')).toBe('appStore')
  })

  it('still recognises the old itunes.apple.com host', () => {
    expect(iosInstallChannel('https://itunes.apple.com/app/id6844758754')).toBe('appStore')
  })

  it('ignores case and surrounding whitespace', () => {
    expect(iosInstallChannel('  HTTPS://TestFlight.Apple.com/join/ABC  ')).toBe('testFlight')
  })

  it('falls back when the link is empty or somewhere else', () => {
    expect(iosInstallChannel(null)).toBe('other')
    expect(iosInstallChannel('')).toBe('other')
    expect(iosInstallChannel('   ')).toBe('other')
    expect(iosInstallChannel('https://apps.example.org/install')).toBe('other')
  })

  it('tells TestFlight users they need the TestFlight app first', () => {
    const copy = iosInstallCopy('https://testflight.apple.com/join/gyN4QpJz')

    expect(copy.listenerAction).toBe('Install via TestFlight')
    expect(copy.scan).toContain('TestFlight')
    expect(copy.qrFooterLabel).toContain('testflight')
  })

  it('drops every mention of TestFlight once the link is the App Store', () => {
    const copy = iosInstallCopy('https://apps.apple.com/app/id6844758754')

    for (const value of Object.values(copy)) {
      expect(value.toLowerCase()).not.toContain('testflight')
    }

    expect(copy.listenerAction).toBe('Get it on the App Store')
  })

  it('says something sensible for a link that is neither', () => {
    const copy = iosInstallCopy('https://apps.example.org/install')

    expect(copy.listenerAction).toBe('Install on iPhone')
    expect(copy.scan).toBe('Scan to install the iOS app.')
  })
})
