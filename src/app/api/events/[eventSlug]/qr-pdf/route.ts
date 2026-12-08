import configPromise from '@payload-config'
import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import { requireAppUser } from '@/lib/app-auth'
import {
  buildUnifiedEventListenerQr,
  dataUrlToPngBuffer,
  getEventSharePayload,
} from '@/lib/event-share'
import { buildImagePdf } from '@/lib/image-pdf'
import { loadIosTestflightUrl, loadPublicMobileAppRelease } from '@/lib/mobile-app-release'
import { effectiveEventSegment } from '@/lib/private-links'
import { generateBrandedDownloadQrDataUrl } from '@/lib/qrcode'

type RouteContext = {
  params: Promise<{ eventSlug: string }>
}

export const dynamic = 'force-dynamic'

type PdfKind = 'all' | 'listener' | 'speaker'

function parseKind(value: null | string): PdfKind {
  return value === 'listener' || value === 'speaker' ? value : 'all'
}

/**
 * One QR per A4 page. `?kind=listener`: the event-wide QR (if enabled), each channel's listener QR,
 * then the app QRs last — Android, then iPhone, whichever are configured.
 * `?kind=speaker`: each channel's speaker QR. No `kind`: everything.
 * Opens in the browser's PDF viewer, where the printer dialog decides how many pages go on a sheet.
 */
export async function GET(request: Request, context: RouteContext) {
  const { eventSlug } = await context.params
  const kind = parseKind(new URL(request.url).searchParams.get('kind'))
  const wantsListener = kind !== 'speaker'
  const wantsSpeaker = kind !== 'listener'
  const user = await requireAppUser()
  const payload = await getPayload({ config: configPromise })

  const [share, eventRecord] = await Promise.all([
    getEventSharePayload(eventSlug),
    payload.find({
      collection: 'events',
      depth: 0,
      limit: 1,
      overrideAccess: false,
      pagination: false,
      user,
      where: { slug: { equals: eventSlug } },
    }),
  ])

  if (!share) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 })
  }

  const eventSegment = effectiveEventSegment(share.event)
  const items = share.items.filter((item) => (item.kind === 'speaker' ? wantsSpeaker : wantsListener))

  if (wantsListener && eventRecord.docs[0]?.unifiedListenerQrEnabled === true) {
    items.unshift(
      await buildUnifiedEventListenerQr({
        eventSlug: eventSegment,
        eventTitle: share.event.title,
        organizationTitle: share.event.organizationTitle,
        publicBaseUrl: share.publicBaseUrl,
        qrStyle: share.qrStyle,
      }),
    )
  }

  const pages = items.map((item) => dataUrlToPngBuffer(item.qrDataUrl)).filter((png): png is Buffer => png !== null)
  const release = wantsListener ? await loadPublicMobileAppRelease(payload, share.publicBaseUrl) : null

  if (release?.latestVersion && release.downloadPageUrl) {
    const appQr = dataUrlToPngBuffer(
      await generateBrandedDownloadQrDataUrl({
        platform: 'android',
        style: share.qrStyle,
        url: release.downloadPageUrl,
        version: release.latestVersion,
      }),
    )

    if (appQr) {
      pages.push(appQr)
    }
  }

  // iPhone listeners get their own page. It is independent of the Android
  // release above: the TestFlight link is entered by hand and can be set up
  // before, after or without an Android release ever being synced.
  const iosTestflightUrl = wantsListener ? await loadIosTestflightUrl(payload) : null

  if (iosTestflightUrl) {
    const iosQr = dataUrlToPngBuffer(
      await generateBrandedDownloadQrDataUrl({
        platform: 'ios',
        style: share.qrStyle,
        url: iosTestflightUrl,
      }),
    )

    if (iosQr) {
      pages.push(iosQr)
    }
  }

  if (pages.length === 0) {
    return NextResponse.json({ error: 'No QR codes available for this event' }, { status: 404 })
  }

  const pdf = await buildImagePdf(pages)

  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      'Cache-Control': 'no-store',
      'Content-Disposition': `inline; filename="${eventSegment}-${kind === 'all' ? '' : `${kind}-`}qrs.pdf"`,
      'Content-Type': 'application/pdf',
    },
  })
}
