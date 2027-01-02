import { describe, expect, it, vi } from 'vitest'

import {
  LISTENER_ACCESS_VALUES,
  SPEAKER_ACCESS_VALUES,
  effectiveListenerTokenMode,
  getListenerAccess,
  getSpeakerAccess,
  listenerAccessFields,
  resolveListenerRule,
  resolveSpeakerRule,
  speakerAccessFields,
} from '@/lib/channel-access'
import {
  createEventListenerSessionToken,
  createListenerSessionToken,
  hasListenerSession,
} from '@/lib/listener-password'
import {
  canIssueListenerTokenForSpeakerCrossMonitor,
  eventDirectoryPasswordRequired,
  isListenerTokenAvailable,
  isSpeakerTokenAvailable,
  toPublicChannelResponse,
  type PublicChannelContext,
} from '@/lib/public-channel'
import { createSpeakerSessionToken, verifySpeakerSessionToken } from '@/lib/speaker-password'
import type { Channel, Event } from '@/payload-types'

// Read while the modules below load, so it has to be there before the imports run.
vi.hoisted(() => {
  process.env.PAYLOAD_SECRET ||= 'test-secret-minimum-32-characters-long'
})

const lockedEvent = {
  listenerPasswordEnabled: true,
  listenerPasswordHash: 'event-listener',
  slug: 'ev',
  speakerPasswordEnabled: true,
  speakerPasswordHash: 'event-speaker',
  status: 'active',
  title: 'Ev',
} as Event
const openEvent = { ...lockedEvent, listenerPasswordEnabled: false, speakerPasswordEnabled: false } as Event

function context(event: Event, channel: Partial<Channel> = {}): PublicChannelContext {
  return {
    channel: { name: 'Ch', slug: 'ch', ...channel } as Channel,
    event,
    roomName: 'room',
    settings: {} as PublicChannelContext['settings'],
    tokenExpiry: 3600,
  }
}

const own = { ...listenerAccessFields('own'), listenerPasswordHash: 'own-listener' }
const ownSpeaker = { ...speakerAccessFields('own'), speakerPasswordHash: 'own-speaker' }

describe('channel access settings', () => {
  it('round-trips every choice through the stored fields', () => {
    for (const access of LISTENER_ACCESS_VALUES) {
      expect(getListenerAccess(listenerAccessFields(access))).toBe(access)
    }
    for (const access of SPEAKER_ACCESS_VALUES) {
      expect(getSpeakerAccess(speakerAccessFields(access))).toBe(access)
    }
  })

  it('keeps channels saved before this setting existed as they were', () => {
    expect(resolveListenerRule(lockedEvent, { listenerTokenMode: 'public' }).hash).toBe('event-listener')
    expect(resolveListenerRule(openEvent, { listenerTokenMode: 'public' }).required).toBe(false)
    expect(resolveListenerRule(openEvent, { listenerTokenMode: 'password' }).hash).toBe('event-listener')
    expect(resolveSpeakerRule(lockedEvent, {}).hash).toBe('event-speaker')
    expect(resolveSpeakerRule(openEvent, { speakerPasswordEnabled: true, speakerPasswordHash: 'x' }).hash).toBe('x')
  })

  it('lets a channel drop or replace the event password', () => {
    expect(isListenerTokenAvailable(context(lockedEvent, listenerAccessFields('open')))).toBe(true)
    expect(isListenerTokenAvailable(context(openEvent, own))).toBe(false)
    expect(isListenerTokenAvailable(context(openEvent, listenerAccessFields('closed')))).toBe(false)
    expect(resolveListenerRule(lockedEvent, own).hash).toBe('own-listener')
    expect(isSpeakerTokenAvailable(context(lockedEvent, speakerAccessFields('open')))).toBe(true)
    expect(isSpeakerTokenAvailable(context(openEvent, ownSpeaker))).toBe(false)
  })

  it('tells installed apps the answer for this channel, not for the event', () => {
    const open = toPublicChannelResponse(
      context(lockedEvent, { ...listenerAccessFields('open'), ...speakerAccessFields('open') }),
      '/api/livekit/listener-token',
    )
    expect(open.access.listenerPasswordRequired).toBe(false)
    expect(open.event.speakerPasswordEnabled || open.channel.speakerPasswordEnabled).toBe(false)

    const locked = toPublicChannelResponse(context(openEvent, { ...own, ...ownSpeaker }), '/api/livekit/listener-token')
    expect(locked.access).toMatchObject({ listenerPasswordMissing: false, listenerPasswordRequired: true })
    expect(locked.channel).toMatchObject({ listenerTokenMode: 'password', speakerPasswordEnabled: true })
    expect(JSON.stringify(locked)).not.toContain('own-')
    expect(effectiveListenerTokenMode(lockedEvent, { listenerTokenMode: 'public' })).toBe('password')
  })

  it('asks for the event password on the channel list only when it opens every channel', () => {
    const inherits = context(lockedEvent).channel
    expect(eventDirectoryPasswordRequired(lockedEvent, [inherits])).toBe(true)
    expect(eventDirectoryPasswordRequired(lockedEvent, [inherits, context(lockedEvent, own).channel])).toBe(false)
    expect(
      eventDirectoryPasswordRequired(lockedEvent, [inherits, context(lockedEvent, listenerAccessFields('open')).channel]),
    ).toBe(false)
    expect(eventDirectoryPasswordRequired(openEvent, [inherits])).toBe(false)
  })
})

describe('channel password sessions', () => {
  const opens = (ctx: PublicChannelContext, channel?: string, event?: string) =>
    hasListenerSession(ctx, 'ev', 'ch', { channel: [channel], event: [event] })

  it('accepts an event session only where the event password applies', () => {
    const session = createEventListenerSessionToken(lockedEvent, 'ev')
    expect(opens(context(lockedEvent), undefined, session)).toBe(true)
    expect(opens(context(lockedEvent, own), undefined, session)).toBe(false)
  })

  it('ends a session when the password is added or changed', () => {
    const whileOpen = createListenerSessionToken(context(openEvent), 'ev', 'ch')
    const withOwn = createListenerSessionToken(context(openEvent, own), 'ev', 'ch')
    expect(opens(context(openEvent, own), withOwn)).toBe(true)
    expect(opens(context(openEvent, own), whileOpen)).toBe(false)
    expect(opens(context(openEvent, { ...own, listenerPasswordHash: 'new' }), withOwn)).toBe(false)
    expect(
      opens(context({ ...openEvent, listenerPasswordHash: null }, listenerAccessFields('event-password')), whileOpen),
    ).toBe(false)
  })

  it('never lets a listener session act as a speaker session', () => {
    const ctx = context(openEvent, { ...own, ...speakerAccessFields('open') })
    expect(verifySpeakerSessionToken(ctx, 'ev', 'ch', createListenerSessionToken(ctx, 'ev', 'ch'))).toBe(false)
    expect(verifySpeakerSessionToken(ctx, 'ev', 'ch', createSpeakerSessionToken(ctx, 'ev', 'ch'))).toBe(true)
  })

  it('lets only a password-checked speaker monitor another password channel', () => {
    const target = context(openEvent, own)
    expect(canIssueListenerTokenForSpeakerCrossMonitor(target, context(openEvent), true)).toBe(false)
    expect(canIssueListenerTokenForSpeakerCrossMonitor(target, context(openEvent, ownSpeaker), true)).toBe(true)
    expect(canIssueListenerTokenForSpeakerCrossMonitor(context(openEvent), context(openEvent), true)).toBe(true)
  })
})
