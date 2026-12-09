'use client'

import { useState } from 'react'

import { AndroidIcon, AppleIcon, DownloadIcon, OpenLinkIcon, QRCodeIcon } from '@/components/ActionIcons'
import { ModalPortal } from '@/components/ModalPortal'
import { QrCardPreview } from '@/components/QrCardPreview'
import { iosInstallCopy } from '@/lib/ios-install'

export type AppPlatform = 'android' | 'ios'

type AppDownloadFooterLinkProps = {
  /** APK download page for Android; the TestFlight or App Store link for iOS. */
  downloadPageUrl: string
  /** Android only: the synced release version. An iOS install link carries no
   *  version, because neither a TestFlight nor an App Store link changes
   *  between builds. */
  latestVersion?: string
  platform: AppPlatform
  qrDataUrl: string
}

const COPY = {
  android: {
    action: 'Download Android app',
    dialogLabel: 'Android app download',
    heading: 'Latest version for Android',
    scan: 'Scan to download the Android app.',
    trigger: 'ablaut-app: Android',
  },
} as const

export function AppDownloadFooterLink({
  downloadPageUrl,
  latestVersion,
  platform,
  qrDataUrl,
}: AppDownloadFooterLinkProps) {
  const [open, setOpen] = useState(false)
  const isAndroid = platform === 'android'
  // iOS wording depends on where the link actually goes, so that swapping a
  // TestFlight link for an App Store one relabels everything by itself.
  const ios = iosInstallCopy(downloadPageUrl)
  const copy = isAndroid
    ? COPY.android
    : {
        action: ios.action,
        dialogLabel: 'iOS app install',
        heading: ios.heading,
        scan: ios.scan,
        trigger: 'ablaut-app: iPhone',
      }
  const fileSuffix = isAndroid && latestVersion ? `-v${latestVersion}` : ''

  return (
    <>
      <button
        className="inline-flex items-center gap-1.5 font-medium"
        onClick={() => setOpen(true)}
        style={{ color: 'var(--us-blue-dark)' }}
        type="button"
      >
        {isAndroid ? <AndroidIcon /> : <AppleIcon />}
        {copy.trigger}
      </button>

      {open ? (
        <ModalPortal>
          <div
            aria-label={copy.dialogLabel}
            aria-modal="true"
            className="us-scrim fixed inset-0 z-50 flex items-center justify-center px-4 py-6"
            onClick={() => setOpen(false)}
            role="dialog"
          >
            <div
              className="us-modal-card w-full max-w-[min(96vw,560px)] p-5"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p
                    className="text-xs font-semibold uppercase tracking-[0.16em]"
                    style={{ color: 'var(--us-blue-dark)' }}
                  >
                    ablaut-app
                  </p>
                  <h2 className="mt-1 text-lg font-semibold" style={{ color: 'var(--us-green-dark)' }}>
                    {copy.heading}
                  </h2>
                </div>
                <span
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--us-green) 12%, white 88%)',
                    color: 'var(--us-green-dark)',
                  }}
                >
                  <QRCodeIcon />
                </span>
              </div>

              <div className="mt-4">
                <QrCardPreview
                  alt={
                    isAndroid
                      ? `QR code to download ablaut Android app v${latestVersion ?? ''}`
                      : ios.qrAlt
                  }
                  qrDataUrl={qrDataUrl}
                />
              </div>

              <p className="mt-4 text-sm leading-6" style={{ color: 'var(--us-muted)' }}>
                {copy.scan}
              </p>

              <div className="mt-4 flex flex-wrap gap-2">
                <a
                  className="us-button-secondary inline-flex items-center gap-2 px-3 py-2 text-sm font-medium"
                  download={`ablaut-${platform}${fileSuffix}.png`}
                  href={qrDataUrl}
                >
                  <DownloadIcon />
                  PNG card
                </a>
                <a
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold text-white"
                  href={downloadPageUrl}
                  rel={isAndroid ? undefined : 'noreferrer'}
                  style={{ backgroundColor: 'var(--us-green-dark)' }}
                  target={isAndroid ? undefined : '_blank'}
                >
                  {isAndroid ? <DownloadIcon /> : <OpenLinkIcon />}
                  {copy.action}
                </a>
                <button
                  className="rounded-2xl border px-4 py-3 text-sm font-medium"
                  onClick={() => setOpen(false)}
                  style={{ borderColor: 'var(--us-border)', color: 'var(--us-green-dark)' }}
                  type="button"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      ) : null}
    </>
  )
}
