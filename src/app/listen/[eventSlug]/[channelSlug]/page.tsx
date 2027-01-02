import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'

import { Layout } from '@/components/Layout'
import { ListenerConnectPanel } from '@/components/ListenerConnectPanel'
import {
  getEventListenerSessionCookieName,
  getListenerSessionCookieName,
  hasListenerSession as contextHasListenerSession,
  listenerPasswordRequired,
} from '@/lib/listener-password'
import { formatEventChannelTitle } from '@/lib/branding'
import { iosTestflightUrlFromSettings } from '@/lib/mobile-app-release'
import { getPublicChannelContext, isListenerPubliclyAvailable } from '@/lib/public-channel'
import { resolveChannelStreamInfo } from '@/lib/streaming/resolve-channel-stream'

type PageProps = {
  params: Promise<{ eventSlug: string; channelSlug: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { eventSlug, channelSlug } = await params
  const context = await getPublicChannelContext(eventSlug, channelSlug)
  const eventTitle = context?.event.title ?? eventSlug
  const channelName = context?.channel.name ?? channelSlug

  return {
    title: formatEventChannelTitle(eventTitle, channelName),
  }
}

export default async function ListenPage({ params }: PageProps) {
  const { eventSlug, channelSlug } = await params
  const context = await getPublicChannelContext(eventSlug, channelSlug)

  if (!context) {
    notFound()
  }

  const listenerAvailable = isListenerPubliclyAvailable(context)
  const eventTitle = context.event.title
  const channelName = context.channel.name
  const cookieStore = await cookies()
  const hasListenerSession = contextHasListenerSession(context, eventSlug, channelSlug, {
    channel: [cookieStore.get(getListenerSessionCookieName(eventSlug, channelSlug))?.value],
    event: [cookieStore.get(getEventListenerSessionCookieName(eventSlug))?.value],
  })
  const streamInfo = resolveChannelStreamInfo({ channel: context.channel })

  return (
    <Layout hideHeader requireAuth={false} title="Listen">
      <section className="mx-auto max-w-2xl">
        <div className="us-panel us-hero-glow relative overflow-hidden px-6 py-8 text-center md:px-8">
          {/* No z-index here: it would trap the full-browser video underneath the footer. */}
          <div>
            <span className={`us-chip ${listenerAvailable ? 'us-chip-blue' : 'us-chip-warning'}`}>
              {listenerAvailable ? 'Public listener route' : 'Listener route unavailable'}
            </span>
            <div className="mt-5">
              <p className="text-sm font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--us-blue-dark)' }}>
                {eventTitle}
              </p>
              <h2 className="mt-2 text-4xl font-semibold tracking-tight md:text-5xl" style={{ color: 'var(--us-green-dark)' }}>
                {channelName}
              </h2>
            </div>
            <h3 className="mt-4 text-xl font-semibold tracking-tight" style={{ color: 'var(--us-green-dark)' }}>
              Choose how to listen
            </h3>
            {listenerAvailable ? (
              <ListenerConnectPanel
                channelName={channelName}
                iosTestflightUrl={iosTestflightUrlFromSettings(context.settings)}
                channelSlug={channelSlug}
                eventSlug={eventSlug}
                eventTitle={eventTitle}
                fallbackUrl={streamInfo?.fallbackUrl}
                hasListenerSession={hasListenerSession}
                listenerPasswordRequired={listenerPasswordRequired(context)}
                listenerTokenMode={context?.channel.listenerTokenMode}
                videoEnabled={context.channel.videoEnabled === true}
                webrtcEnabled={context?.channel.webrtcEnabled}
              />
            ) : (
              <p className="mt-6 rounded-2xl border px-4 py-4 text-sm" style={{ borderColor: 'var(--us-border)', color: 'var(--us-muted)' }}>
                This listener channel is disabled or the event is not active.
              </p>
            )}
          </div>
        </div>
      </section>
    </Layout>
  )
}
