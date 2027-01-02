import { getListenerAccess, getSpeakerAccess, type EventPasswords } from '@/lib/channel-access'
import type { Channel } from '@/payload-types'

export type StatusChip = {
  className: string
  label: string
}

export function eventStatusChip(status?: string | null): StatusChip {
  if (status === 'active') {
    return { className: 'us-chip-active', label: 'Active' }
  }

  if (status === 'archived') {
    return { className: 'us-chip-muted', label: 'Archived' }
  }

  return { className: 'us-chip-inactive', label: 'Inactive' }
}

export function channelEnabledChip(enabled?: boolean | null): StatusChip {
  if (enabled === false) {
    return { className: 'us-chip-inactive', label: 'Inactive' }
  }

  return { className: 'us-chip-active', label: 'Active' }
}

/** Which passwords a channel asks for. Nothing is shown for an open channel. */
export function channelAccessChips(channel: Channel, eventPasswords: EventPasswords): StatusChip[] {
  const chips: StatusChip[] = []
  const listener = getListenerAccess(channel)
  const speaker = getSpeakerAccess(channel)

  if (listener === 'closed') {
    chips.push({ className: 'us-chip-warning', label: 'Closed to listeners' })
  } else if (
    listener === 'own' ||
    listener === 'event-password' ||
    (listener === 'event' && eventPasswords.listenerPasswordEnabled)
  ) {
    chips.push({ className: 'us-chip-blue', label: 'Listener password' })
  }

  if (speaker === 'own' || (speaker === 'event' && eventPasswords.speakerPasswordEnabled)) {
    chips.push({ className: 'us-chip-muted', label: 'Speaker password' })
  }

  return chips
}
