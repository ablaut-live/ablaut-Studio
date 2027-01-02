import type { Channel, Event } from '@/payload-types'

/**
 * Who may listen to or speak on a channel. Every channel follows the event unless it has its own setting.
 *
 * Listener: `event` same as the event, `open` never a password, `event-password` always the event's
 * password (even when the event does not ask for it by default), `own` its own password, `closed` nobody.
 * Speaker: `event`, `open` or `own`, with the same meaning.
 */
export const LISTENER_ACCESS_VALUES = ['event', 'open', 'event-password', 'own', 'closed'] as const
export const SPEAKER_ACCESS_VALUES = ['event', 'open', 'own'] as const

export type ListenerAccess = (typeof LISTENER_ACCESS_VALUES)[number]
export type SpeakerAccess = (typeof SPEAKER_ACCESS_VALUES)[number]

type ListenerFields = Pick<Channel, 'listenerOwnPasswordEnabled' | 'listenerPasswordExempt' | 'listenerTokenMode'>
type SpeakerFields = Pick<Channel, 'speakerPasswordEnabled' | 'speakerPasswordExempt'>

export type PasswordRule = {
  hash: string | null
  required: boolean
  /** Whose password opens the channel; null when none is needed. */
  source: 'channel' | 'event' | null
}

const NO_PASSWORD: PasswordRule = { hash: null, required: false, source: null }

export function isListenerAccess(value: unknown): value is ListenerAccess {
  return LISTENER_ACCESS_VALUES.includes(value as ListenerAccess)
}

export function isSpeakerAccess(value: unknown): value is SpeakerAccess {
  return SPEAKER_ACCESS_VALUES.includes(value as SpeakerAccess)
}

export function getListenerAccess(channel: ListenerFields): ListenerAccess {
  if (channel.listenerTokenMode === 'private') {
    return 'closed'
  }

  if (channel.listenerTokenMode === 'password') {
    return channel.listenerOwnPasswordEnabled === true ? 'own' : 'event-password'
  }

  return channel.listenerPasswordExempt === true ? 'open' : 'event'
}

export function listenerAccessFields(access: ListenerAccess) {
  const listenerTokenMode: 'password' | 'private' | 'public' =
    access === 'closed' ? 'private' : access === 'own' || access === 'event-password' ? 'password' : 'public'

  return {
    listenerOwnPasswordEnabled: access === 'own',
    listenerPasswordExempt: access === 'open',
    listenerTokenMode,
  }
}

export function getSpeakerAccess(channel: SpeakerFields): SpeakerAccess {
  if (channel.speakerPasswordEnabled === true) {
    return 'own'
  }

  return channel.speakerPasswordExempt === true ? 'open' : 'event'
}

export function speakerAccessFields(access: SpeakerAccess) {
  return {
    speakerPasswordEnabled: access === 'own',
    speakerPasswordExempt: access === 'open',
  }
}

/** A required rule without a hash stays locked: nobody gets in until a password is set. */
export function resolveListenerRule(
  event: Pick<Event, 'listenerPasswordEnabled' | 'listenerPasswordHash'>,
  channel: ListenerFields & Pick<Channel, 'listenerPasswordHash'>,
): PasswordRule {
  const access = getListenerAccess(channel)

  if (access === 'own') {
    return { hash: channel.listenerPasswordHash || null, required: true, source: 'channel' }
  }

  if (access === 'event-password' || (access !== 'open' && event.listenerPasswordEnabled === true)) {
    return { hash: event.listenerPasswordHash || null, required: true, source: 'event' }
  }

  return NO_PASSWORD
}

export function resolveSpeakerRule(
  event: Pick<Event, 'speakerPasswordEnabled' | 'speakerPasswordHash'>,
  channel: SpeakerFields & Pick<Channel, 'speakerPasswordHash'>,
): PasswordRule {
  const access = getSpeakerAccess(channel)

  if (access === 'own') {
    return { hash: channel.speakerPasswordHash || null, required: true, source: 'channel' }
  }

  if (access === 'event' && event.speakerPasswordEnabled === true) {
    return { hash: event.speakerPasswordHash || null, required: true, source: 'event' }
  }

  return NO_PASSWORD
}

/** Ties a session to the password it was given for; changes whenever the password or the rule does. */
export function passwordRuleKey(rule: PasswordRule): string {
  return rule.required ? `${rule.source}:${rule.hash ?? 'missing'}` : 'open'
}

/** What apps and the directory should see: a channel that asks for a password says so, whoever set it. */
export function effectiveListenerTokenMode(
  event: Parameters<typeof resolveListenerRule>[0],
  channel: Parameters<typeof resolveListenerRule>[1],
): 'password' | 'private' | 'public' {
  if (getListenerAccess(channel) === 'closed') {
    return 'private'
  }

  return resolveListenerRule(event, channel).required ? 'password' : 'public'
}

/** What the channel form needs to know about the event's passwords. Never carries a hash. */
export type EventPasswords = {
  listenerPasswordEnabled: boolean
  listenerPasswordSet: boolean
  speakerPasswordEnabled: boolean
  speakerPasswordSet: boolean
}

export function eventPasswordsFor(
  event:
    | Pick<Event, 'listenerPasswordEnabled' | 'listenerPasswordHash' | 'speakerPasswordEnabled' | 'speakerPasswordHash'>
    | null
    | undefined,
): EventPasswords {
  return {
    listenerPasswordEnabled: event?.listenerPasswordEnabled === true,
    listenerPasswordSet: Boolean(event?.listenerPasswordHash),
    speakerPasswordEnabled: event?.speakerPasswordEnabled === true,
    speakerPasswordSet: Boolean(event?.speakerPasswordHash),
  }
}
