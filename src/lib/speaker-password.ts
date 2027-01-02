import { createHash, createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

import { passwordRuleKey, resolveSpeakerRule } from '@/lib/channel-access'
import type { PublicChannelContext } from '@/lib/public-channel'

const scrypt = promisify(scryptCallback)
const HASH_PREFIX = 'scrypt'
const KEY_LENGTH = 64
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 12

function getSecret(): string {
  const secret = process.env.PAYLOAD_SECRET?.trim()

  if (!secret) {
    throw new Error('PAYLOAD_SECRET is required for speaker password sessions.')
  }

  return secret
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function sign(value: string): string {
  return createHmac('sha256', getSecret()).update(value).digest('hex')
}

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left)
  const rightBuffer = Buffer.from(right)

  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer)
}

export function getSpeakerSessionCookieName(eventSlug: string, channelSlug: string): string {
  return `ablaut_speaker_${digest(`${eventSlug}:${channelSlug}`).slice(0, 24)}`
}

export function speakerPasswordRequired(context: PublicChannelContext): boolean {
  return resolveSpeakerRule(context.event, context.channel).required
}

export async function hashSpeakerPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  const key = (await scrypt(password, salt, KEY_LENGTH)) as Buffer

  return `${HASH_PREFIX}$${salt}$${key.toString('hex')}`
}

export async function verifySpeakerPassword(password: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash) {
    return false
  }

  const [prefix, salt, storedKey] = hash.split('$')

  if (prefix !== HASH_PREFIX || !salt || !storedKey) {
    return false
  }

  const key = (await scrypt(password, salt, KEY_LENGTH)) as Buffer

  return safeEqual(key.toString('hex'), storedKey)
}

export async function verifyContextSpeakerPassword(context: PublicChannelContext, password: string): Promise<boolean> {
  const rule = resolveSpeakerRule(context.event, context.channel)

  return rule.required ? verifySpeakerPassword(password, rule.hash) : true
}

export type PasswordSessionScope = {
  channelSlug: string
  eventSlug: string
  /** From `passwordRuleKey`: a session ends when its password is changed, added or removed. */
  passwordKey: string
  role: 'listener' | 'speaker'
}

function signSession(scope: PasswordSessionScope, expiresAt: number): string {
  return sign(JSON.stringify([scope.role, scope.eventSlug, scope.channelSlug, scope.passwordKey, expiresAt]))
}

export function createPasswordSessionToken(scope: PasswordSessionScope): string {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS

  return `${expiresAt}.${signSession(scope, expiresAt)}`
}

export function verifyPasswordSessionToken(scope: PasswordSessionScope, token: string | null | undefined): boolean {
  if (!token) {
    return false
  }

  const [expiresAtValue, signature] = token.split('.')
  const expiresAt = Number(expiresAtValue)

  if (!Number.isFinite(expiresAt) || !signature || expiresAt <= Math.floor(Date.now() / 1000)) {
    return false
  }

  return safeEqual(signSession(scope, expiresAt), signature)
}

function speakerSessionScope(context: PublicChannelContext, eventSlug: string, channelSlug: string): PasswordSessionScope {
  return {
    channelSlug,
    eventSlug,
    passwordKey: passwordRuleKey(resolveSpeakerRule(context.event, context.channel)),
    role: 'speaker',
  }
}

export function createSpeakerSessionToken(
  context: PublicChannelContext,
  eventSlug: string,
  channelSlug: string,
): string {
  return createPasswordSessionToken(speakerSessionScope(context, eventSlug, channelSlug))
}

export function verifySpeakerSessionToken(
  context: PublicChannelContext,
  eventSlug: string,
  channelSlug: string,
  token: string | undefined,
): boolean {
  return verifyPasswordSessionToken(speakerSessionScope(context, eventSlug, channelSlug), token)
}

export const speakerSessionMaxAgeSeconds = SESSION_MAX_AGE_SECONDS
