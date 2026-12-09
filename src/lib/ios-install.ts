/**
 * Where an iOS install link actually sends people, and what to call it.
 *
 * The same setting holds a TestFlight public link while the app is in beta and
 * an App Store link once it is released. Those are very different experiences —
 * TestFlight needs its own app installed first — so the wording has to follow
 * the URL rather than be fixed in the markup. Swapping the setting then
 * relabels the footer, the listener page, the QR cards and the printed sheets
 * at once, with no code change.
 */

export type IosInstallChannel = 'appStore' | 'other' | 'testFlight'

export type IosInstallCopy = {
  /** Primary button on the footer card. */
  action: string
  /** Alt text for the QR image. */
  qrAlt: string
  /** Small label printed under the QR on the card. */
  qrFooterLabel: string
  /** Title on the QR card itself. */
  qrTitle: string
  /** What the listener page button says. */
  listenerAction: string
  /** Heading in the footer modal. */
  heading: string
  /** The line under the QR explaining what scanning does. */
  scan: string
}

export function iosInstallChannel(url: null | string | undefined): IosInstallChannel {
  const value = url?.trim().toLowerCase()

  if (!value) {
    return 'other'
  }

  if (value.includes('testflight.apple.com')) {
    return 'testFlight'
  }

  if (value.includes('apps.apple.com') || value.includes('itunes.apple.com')) {
    return 'appStore'
  }

  return 'other'
}

const COPY: Record<IosInstallChannel, IosInstallCopy> = {
  appStore: {
    action: 'View on the App Store',
    heading: 'Install on iPhone',
    listenerAction: 'Get it on the App Store',
    qrAlt: 'QR code to install the ablaut iPhone app from the App Store',
    qrFooterLabel: 'iphone ablaut-app · app store',
    qrTitle: 'Install on iPhone',
    scan: 'Scan to install the iOS app from the App Store.',
  },
  // Deliberately says TestFlight is needed first: it is a separate free app,
  // and someone who scans this in a hall without being told will give up.
  testFlight: {
    action: 'Open in TestFlight',
    heading: 'Install on iPhone via TestFlight',
    listenerAction: 'Install via TestFlight',
    qrAlt: 'QR code to install the ablaut iPhone app via TestFlight',
    qrFooterLabel: 'iphone ablaut-app · testflight',
    qrTitle: 'Install on iPhone · TestFlight',
    scan: 'Scan to install the iOS app. You need Apple’s free TestFlight app first — the link offers it.',
  },
  other: {
    action: 'Open the install page',
    heading: 'Install on iPhone',
    listenerAction: 'Install on iPhone',
    qrAlt: 'QR code to install the ablaut iPhone app',
    qrFooterLabel: 'iphone ablaut-app',
    qrTitle: 'Install on iPhone',
    scan: 'Scan to install the iOS app.',
  },
}

export function iosInstallCopy(url: null | string | undefined): IosInstallCopy {
  return COPY[iosInstallChannel(url)]
}
