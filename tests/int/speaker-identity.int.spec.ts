import { describe, expect, it } from 'vitest'

import { resolveSpeakerIdentity } from '@/lib/livekit'

describe('speaker identity', () => {
  it('marks a client-chosen identity as a speaker so web listeners play it', () => {
    expect(resolveSpeakerIdentity('vmix-1a2b3c4d-0-tx')).toBe('speaker_vmix-1a2b3c4d-0-tx')
  })

  it('leaves an identity that is already a speaker alone', () => {
    expect(resolveSpeakerIdentity('speaker_abc')).toBe('speaker_abc')
  })

  it('creates a speaker identity when none is asked for', () => {
    expect(resolveSpeakerIdentity(null)).toMatch(/^speaker_[0-9a-f-]{36}$/)
    expect(resolveSpeakerIdentity('   ')).toMatch(/^speaker_/)
  })
})
