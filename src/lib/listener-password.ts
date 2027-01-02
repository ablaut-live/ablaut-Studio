import { effectiveListenerTokenMode, passwordRuleKey, resolveListenerRule } from '@/lib/channel-access'
import type { PublicChannelContext } from '@/lib/public-channel'
import {
  createPasswordSessionToken,
  hashSpeakerPassword,
  speakerSessionMaxAgeSeconds,
  verifyPasswordSessionToken,
  verifySpeakerPassword,
  type PasswordSessionScope,
} from '@/lib/speaker-password'
import type { Event } from '@/payload-types'

export { hashSpeakerPassword as hashListenerPassword }

export function eventListenerPasswordConfigured(event: { listenerPasswordHash?: string | null } | null | undefined): boolean {
  return typeof event?.listenerPasswordHash === 'string' && event.listenerPasswordHash.length > 0
}

export function listenerPasswordRequired(context: PublicChannelContext): boolean {
  return resolveListenerRule(context.event, context.channel).required
}

/** True when the event password opens this channel, so an event-wide session is enough. */
export function listenerUsesEventPassword(context: PublicChannelContext): boolean {
  return resolveListenerRule(context.event, context.channel).source === 'event'
}

export async function verifyContextListenerPassword(
  context: PublicChannelContext,
  password: string,
): Promise<boolean> {
  const rule = resolveListenerRule(context.event, context.channel)

  return rule.required ? verifySpeakerPassword(password, rule.hash) : true
}

/** Event-wide listener session scope (directory password gate). */
export const EVENT_LISTENER_SESSION_SCOPE = '__event__'

export function getListenerSessionCookieName(eventSlug: string, channelSlug: string): string {
  return `ablaut_listener_${eventSlug}_${channelSlug}`.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 48)
}

export function getEventListenerSessionCookieName(eventSlug: string): string {
  return getListenerSessionCookieName(eventSlug, EVENT_LISTENER_SESSION_SCOPE)
}

type EventPassword = Pick<Event, 'listenerPasswordHash'>

function eventListenerSessionScope(event: EventPassword, eventSlug: string): PasswordSessionScope {
  return {
    channelSlug: EVENT_LISTENER_SESSION_SCOPE,
    eventSlug,
    passwordKey: passwordRuleKey({ hash: event.listenerPasswordHash || null, required: true, source: 'event' }),
    role: 'listener',
  }
}

export function createEventListenerSessionToken(event: EventPassword, eventSlug: string): string {
  return createPasswordSessionToken(eventListenerSessionScope(event, eventSlug))
}

export function verifyEventListenerSessionToken(
  event: EventPassword,
  eventSlug: string,
  token: string | null | undefined,
): boolean {
  return verifyPasswordSessionToken(eventListenerSessionScope(event, eventSlug), token)
}

function listenerSessionScope(context: PublicChannelContext, eventSlug: string, channelSlug: string): PasswordSessionScope {
  return {
    channelSlug,
    eventSlug,
    passwordKey: passwordRuleKey(resolveListenerRule(context.event, context.channel)),
    role: 'listener',
  }
}

export function createListenerSessionToken(
  context: PublicChannelContext,
  eventSlug: string,
  channelSlug: string,
): string {
  return createPasswordSessionToken(listenerSessionScope(context, eventSlug, channelSlug))
}

export const listenerSessionMaxAgeSeconds = speakerSessionMaxAgeSeconds

/** Header for native/mobile clients that cannot rely on browser cookies. */
export const LISTENER_SESSION_HEADER = 'x-ablaut-listener-session'

export function getListenerAccessInfo(context: PublicChannelContext) {
  const rule = resolveListenerRule(context.event, context.channel)
  const configured = rule.required ? Boolean(rule.hash) : eventListenerPasswordConfigured(context.event)
  const mode = effectiveListenerTokenMode(context.event, context.channel)

  return {
    listenerPasswordConfigured: configured,
    listenerPasswordMissing: rule.required && !configured,
    listenerPasswordRequired: rule.required,
    listenerTokenMode: mode,
    listenerUnavailable: mode === 'private',
    verifyPasswordEndpoint: '/api/listener/verify-password',
  }
}

/**
 * True when one of the tokens opens this channel. An event-wide session only counts on channels that
 * use the event password: a channel with its own password always asks for that one.
 */
export function hasListenerSession(
  context: PublicChannelContext,
  eventSlug: string,
  channelSlug: string,
  tokens: {
    channel: Array<string | null | undefined>
    event: Array<string | null | undefined>
  },
): boolean {
  const scope = listenerSessionScope(context, eventSlug, channelSlug)

  if (tokens.channel.some((token) => verifyPasswordSessionToken(scope, token))) {
    return true
  }

  return (
    listenerUsesEventPassword(context) &&
    tokens.event.some((token) => verifyEventListenerSessionToken(context.event, eventSlug, token))
  )
}
