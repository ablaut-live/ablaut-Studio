import { NextResponse } from 'next/server'

import { shouldUseSecureCookies } from '@/lib/cookies'
import {
  createEventListenerSessionToken,
  createListenerSessionToken,
  getEventListenerSessionCookieName,
  getListenerSessionCookieName,
  listenerPasswordRequired,
  listenerSessionMaxAgeSeconds,
  listenerUsesEventPassword,
  verifyContextListenerPassword,
} from '@/lib/listener-password'
import {
  buildPublicEventDirectoryResponse,
  getPublicChannelContext,
  getPublicEventBySlug,
  isListenerPubliclyAvailable,
} from '@/lib/public-channel'
import { getRequestBaseUrl } from '@/lib/links'
import { verifySpeakerPassword } from '@/lib/speaker-password'
import { rateLimitRequest } from '@/lib/rate-limit'

type VerifyListenerPasswordBody = {
  channelSlug?: unknown
  directory?: unknown
  eventSlug?: unknown
  password?: unknown
}

function parseString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function parseBoolean(value: unknown): boolean {
  return value === true || value === 'true' || value === 'on'
}

async function readBody(request: Request): Promise<VerifyListenerPasswordBody> {
  try {
    return (await request.json()) as VerifyListenerPasswordBody
  } catch {
    return {}
  }
}

function channelSessionPayload(listenerSessionToken: string, required: boolean) {
  return {
    expiresIn: listenerSessionMaxAgeSeconds,
    listenerSessionToken,
    ok: true,
    required,
    scope: 'channel' as const,
  }
}

function eventSessionPayload(listenerSessionToken: string, required: boolean) {
  return {
    expiresIn: listenerSessionMaxAgeSeconds,
    listenerSessionToken,
    ok: true,
    required,
    scope: 'event' as const,
  }
}

function setSessionCookie(response: NextResponse, name: string, value: string) {
  response.cookies.set({
    httpOnly: true,
    maxAge: listenerSessionMaxAgeSeconds,
    name,
    path: '/',
    sameSite: 'lax',
    secure: shouldUseSecureCookies(),
    value,
  })
}

export async function POST(request: Request) {
  const rateLimited = rateLimitRequest(request, 'listener-password', {
    limit: 10,
    windowMs: 60_000,
  })

  if (rateLimited) {
    return rateLimited
  }

  const body = await readBody(request)
  const eventSlug = parseString(body.eventSlug)
  const channelSlug = parseString(body.channelSlug)
  const directory = parseBoolean(body.directory)

  if (!eventSlug) {
    return NextResponse.json({ error: 'eventSlug is required' }, { status: 400 })
  }

  if (directory) {
    const publicBaseUrl = await getRequestBaseUrl()
    const eventDirectory = await buildPublicEventDirectoryResponse(eventSlug, publicBaseUrl)

    const event = eventDirectory ? await getPublicEventBySlug(eventSlug) : null

    if (!eventDirectory || !event) {
      return NextResponse.json({ error: 'Event listener directory not found' }, { status: 404 })
    }

    // No event-wide token here: some channels may still ask for a password of their own or the event's.
    if (!eventDirectory.access.listenerPasswordRequired) {
      return NextResponse.json(eventSessionPayload('', false))
    }

    const password = parseString(body.password)

    if (!password) {
      return NextResponse.json({ error: 'Listener password is required' }, { status: 400 })
    }

    const directoryVerified = await verifySpeakerPassword(password, event.listenerPasswordHash)

    if (!directoryVerified) {
      return NextResponse.json({ error: 'Invalid listener password' }, { status: 401 })
    }

    const sessionToken = createEventListenerSessionToken(event, eventSlug)
    const response = NextResponse.json(eventSessionPayload(sessionToken, true))
    setSessionCookie(response, getEventListenerSessionCookieName(eventSlug), sessionToken)

    return response
  }

  if (!channelSlug) {
    return NextResponse.json({ error: 'channelSlug is required' }, { status: 400 })
  }

  const context = await getPublicChannelContext(eventSlug, channelSlug)

  if (!context || !isListenerPubliclyAvailable(context)) {
    return NextResponse.json({ error: 'Listener channel not found' }, { status: 404 })
  }

  const sessionToken = createListenerSessionToken(context, eventSlug, channelSlug)

  if (!listenerPasswordRequired(context)) {
    return NextResponse.json(channelSessionPayload(sessionToken, false))
  }

  const password = parseString(body.password)

  if (!password) {
    return NextResponse.json({ error: 'Listener password is required' }, { status: 400 })
  }

  const verified = await verifyContextListenerPassword(context, password)

  if (!verified) {
    return NextResponse.json({ error: 'Invalid listener password' }, { status: 401 })
  }

  const response = NextResponse.json(channelSessionPayload(sessionToken, true))
  setSessionCookie(response, getListenerSessionCookieName(eventSlug, channelSlug), sessionToken)

  // The event password opens every other channel that uses it, so it is asked for once.
  if (listenerUsesEventPassword(context)) {
    setSessionCookie(
      response,
      getEventListenerSessionCookieName(eventSlug),
      createEventListenerSessionToken(context.event, eventSlug),
    )
  }

  return response
}
