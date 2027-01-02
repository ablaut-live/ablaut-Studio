'use server'

import configPromise from '@payload-config'
import { revalidatePath } from 'next/cache'
import { getPayload, type Payload } from 'payload'

import { requireAppUser } from '@/lib/app-auth'
import { resolveChannelSlugForCreate, resolveChannelSlugForUpdate } from '@/lib/channel-identity'
import { canUserManageChannelsForEventByID } from '@/lib/permissions'
import {
  errorFeedback,
  successFeedback,
  type ActionFeedback,
} from '@/lib/action-feedback'
import { APP_NOTICES } from '@/lib/app-notices'
import {
  isListenerAccess,
  isSpeakerAccess,
  listenerAccessFields,
  speakerAccessFields,
} from '@/lib/channel-access'
import type { Channel, User } from '@/payload-types'
import { redirectInOrg } from '@/lib/org-redirect'

function stringValue(formData: FormData, key: string): string | undefined {
  const value = formData.get(key)

  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function booleanValue(formData: FormData, key: string): boolean {
  return formData.get(key) === 'on'
}

function audioQualityValue(formData: FormData) {
  return {
    autoGainControl: booleanValue(formData, 'audioQuality.autoGainControl'),
    echoCancellation: booleanValue(formData, 'audioQuality.echoCancellation'),
    noiseSuppression: booleanValue(formData, 'audioQuality.noiseSuppression'),
  }
}

/**
 * The password choices of the channel form. Anything missing or unknown leaves the stored setting alone,
 * and a channel cannot switch to its own password without having one.
 */
function accessValues(
  formData: FormData,
  existing?: Pick<Channel, 'listenerPasswordHash' | 'speakerPasswordHash'>,
) {
  const listenerAccess = formData.get('listenerAccess')
  const speakerAccess = formData.get('speakerAccess')
  const listenerPassword = listenerAccess === 'own' ? stringValue(formData, 'listenerPassword') : undefined
  const speakerPassword = speakerAccess === 'own' ? stringValue(formData, 'speakerPassword') : undefined

  if (listenerAccess === 'own' && !listenerPassword && !existing?.listenerPasswordHash) {
    throw new Error('Enter a listener password for this channel, or choose another listener option.')
  }

  if (speakerAccess === 'own' && !speakerPassword && !existing?.speakerPasswordHash) {
    throw new Error('Enter a speaker password for this channel, or choose another speaker option.')
  }

  return {
    ...(isListenerAccess(listenerAccess) ? listenerAccessFields(listenerAccess) : {}),
    ...(isSpeakerAccess(speakerAccess) ? speakerAccessFields(speakerAccess) : {}),
    listenerPassword,
    speakerPassword,
  }
}

export async function canManageChannels(payload: Payload, user: User, eventID: number | string) {
  return canUserManageChannelsForEventByID({ payload, user } as never, eventID)
}

async function getEventID(eventSlug: string) {
  const user = await requireAppUser()
  const payload = await getPayload({ config: configPromise })
  const events = await payload.find({
    collection: 'events',
    depth: 0,
    limit: 1,
    overrideAccess: false,
    pagination: false,
    user,
    where: {
      slug: {
        equals: eventSlug,
      },
    },
  })

  return { eventID: events.docs[0]?.id, payload, user }
}

async function createChannelRecord(formData: FormData) {
  const eventSlug = stringValue(formData, 'eventSlug')
  const name = stringValue(formData, 'name')

  if (!eventSlug || !name) {
    throw new Error('Event slug and channel name are required.')
  }

  const { eventID, payload, user } = await getEventID(eventSlug)

  if (!eventID) {
    throw new Error('Event not found.')
  }

  if (!(await canManageChannels(payload, user, eventID))) {
    throw new Error('You do not have permission to create channels for this event.')
  }

  const channel = await payload.create({
    collection: 'channels',
    data: {
      audioQuality: audioQualityValue(formData),
      description: stringValue(formData, 'description'),
      enabled: booleanValue(formData, 'enabled'),
      event: eventID,
      icecastFallbackUrl: stringValue(formData, 'icecastFallbackUrl'),
      listenerPageEnabled: booleanValue(formData, 'listenerPageEnabled'),
      slug: resolveChannelSlugForCreate(name),
      speakerPageEnabled: booleanValue(formData, 'speakerPageEnabled'),
      ...accessValues(formData),
      sortOrder: Number(stringValue(formData, 'sortOrder') ?? 0),
      webrtcEnabled: booleanValue(formData, 'webrtcEnabled'),
      videoEnabled: booleanValue(formData, 'videoEnabled'),
      name,
    },
    overrideAccess: true,
    user,
  })

  revalidatePath('/dashboard')
  revalidatePath(`/events/${eventSlug}`)
  revalidatePath(`/events/${eventSlug}/channels`)
  revalidatePath(`/events/${eventSlug}/channels/${channel.slug}`)

  return { channel, eventSlug }
}

export async function createChannelAction(formData: FormData) {
  const { channel, eventSlug } = await createChannelRecord(formData)

  await redirectInOrg(`/events/${eventSlug}/channels/${channel.slug}`)
}

/** For the channel drawer: stays on the list and reports back instead of redirecting. */
export async function createChannelFeedbackAction(
  _previousState: ActionFeedback,
  formData: FormData,
): Promise<ActionFeedback> {
  try {
    const { channel } = await createChannelRecord(formData)

    return successFeedback(`Channel "${channel.name}" added.`)
  } catch (error) {
    return errorFeedback(error instanceof Error ? error.message : 'The channel could not be added.')
  }
}

async function updateChannelRecord(formData: FormData) {
  const eventSlug = stringValue(formData, 'eventSlug')
  const id = stringValue(formData, 'id')
  const originalSlug = stringValue(formData, 'originalSlug')
  const name = stringValue(formData, 'name')

  if (!eventSlug || !id || !originalSlug || !name) {
    throw new Error('Event slug, channel ID, original slug, and name are required.')
  }

  const user = await requireAppUser()
  const payload = await getPayload({ config: configPromise })
  const existingChannel = await payload.findByID({
    collection: 'channels',
    id,
    overrideAccess: true,
    user,
  })
  const eventID = typeof existingChannel.event === 'object' ? existingChannel.event.id : existingChannel.event

  if (!(await canManageChannels(payload, user, eventID))) {
    throw new Error('You do not have permission to update this channel.')
  }

  const channel = await payload.update({
    id,
    collection: 'channels',
    data: {
      audioQuality: audioQualityValue(formData),
      description: stringValue(formData, 'description'),
      enabled: booleanValue(formData, 'enabled'),
      icecastFallbackUrl: stringValue(formData, 'icecastFallbackUrl'),
      listenerPageEnabled: booleanValue(formData, 'listenerPageEnabled'),
      slug: resolveChannelSlugForUpdate(stringValue(formData, 'slug'), existingChannel.slug),
      speakerPageEnabled: booleanValue(formData, 'speakerPageEnabled'),
      ...accessValues(formData, existingChannel),
      sortOrder: Number(stringValue(formData, 'sortOrder') ?? 0),
      webrtcEnabled: booleanValue(formData, 'webrtcEnabled'),
      videoEnabled: booleanValue(formData, 'videoEnabled'),
      name,
    },
    overrideAccess: true,
    user,
  })

  revalidatePath('/dashboard')
  revalidatePath(`/events/${eventSlug}`)
  revalidatePath(`/events/${eventSlug}/channels`)
  revalidatePath(`/events/${eventSlug}/channels/${originalSlug}`)
  revalidatePath(`/events/${eventSlug}/channels/${channel.slug}`)

  return { channel, eventSlug }
}

export async function updateChannelAction(formData: FormData) {
  const { channel, eventSlug } = await updateChannelRecord(formData)

  await redirectInOrg(`/events/${eventSlug}/channels/${channel.slug}`)
}

/** For the channel drawer: saves in place and reports back. */
export async function updateChannelFeedbackAction(
  _previousState: ActionFeedback,
  formData: FormData,
): Promise<ActionFeedback> {
  try {
    const { channel } = await updateChannelRecord(formData)

    return successFeedback(`Channel "${channel.name}" saved.`)
  } catch (error) {
    return errorFeedback(error instanceof Error ? error.message : 'The channel could not be saved.')
  }
}

export async function updateChannelSummaryAction(
  _previousState: ActionFeedback,
  formData: FormData,
): Promise<ActionFeedback> {
  try {
    const eventSlug = stringValue(formData, 'eventSlug')
    const channelSlug = stringValue(formData, 'channelSlug')
    const id = stringValue(formData, 'id')
    const name = stringValue(formData, 'name')
    const description = formData.get('description')

    if (!eventSlug || !channelSlug || !id) {
      return errorFeedback('Event slug, channel slug, and channel ID are required.')
    }

    const user = await requireAppUser()
    const payload = await getPayload({ config: configPromise })
    const existingChannel = await payload.findByID({
      collection: 'channels',
      id,
      overrideAccess: true,
      user,
    })
    const eventID = typeof existingChannel.event === 'object' ? existingChannel.event.id : existingChannel.event

    if (!(await canManageChannels(payload, user, eventID))) {
      return errorFeedback('You do not have permission to update this channel.')
    }

    const data: { description?: string | null; name?: string } = {}

    if (name) {
      data.name = name
    }

    if (typeof description === 'string') {
      data.description = description.trim() || null
    }

    if (!data.name && !('description' in data)) {
      return errorFeedback('Nothing changed.')
    }

    await payload.update({
      id,
      collection: 'channels',
      data,
      overrideAccess: true,
      user,
    })

    revalidatePath('/dashboard')
    revalidatePath('/channels')
    revalidatePath(`/events/${eventSlug}`)
    revalidatePath(`/events/${eventSlug}/channels/${channelSlug}`)

    return successFeedback(APP_NOTICES.channelSummarySaved)
  } catch (error) {
    return errorFeedback(error instanceof Error ? error.message : APP_NOTICES.genericError)
  }
}

export async function updateChannelSettingsAction(
  _previousState: ActionFeedback,
  formData: FormData,
): Promise<ActionFeedback> {
  try {
    const eventSlug = stringValue(formData, 'eventSlug')
    const id = stringValue(formData, 'id')
    const originalSlug = stringValue(formData, 'originalSlug')
    const name = stringValue(formData, 'name')

    if (!eventSlug || !id || !originalSlug || !name) {
      return errorFeedback('Event slug, channel ID, original slug, and name are required.')
    }

    const user = await requireAppUser()
    const payload = await getPayload({ config: configPromise })
    const existingChannel = await payload.findByID({
      collection: 'channels',
      id,
      overrideAccess: true,
      user,
    })
    const eventID = typeof existingChannel.event === 'object' ? existingChannel.event.id : existingChannel.event

    if (!(await canManageChannels(payload, user, eventID))) {
      return errorFeedback('You do not have permission to update this channel.')
    }

    const channel = await payload.update({
      id,
      collection: 'channels',
      data: {
        audioQuality: audioQualityValue(formData),
        description: stringValue(formData, 'description'),
        enabled: booleanValue(formData, 'enabled'),
        icecastFallbackUrl: stringValue(formData, 'icecastFallbackUrl'),
        listenerPageEnabled: booleanValue(formData, 'listenerPageEnabled'),
        slug: resolveChannelSlugForUpdate(stringValue(formData, 'slug'), existingChannel.slug),
        speakerPageEnabled: booleanValue(formData, 'speakerPageEnabled'),
        ...accessValues(formData, existingChannel),
        sortOrder: Number(stringValue(formData, 'sortOrder') ?? 0),
        webrtcEnabled: booleanValue(formData, 'webrtcEnabled'),
        videoEnabled: booleanValue(formData, 'videoEnabled'),
        name,
      },
      overrideAccess: true,
      user,
    })

    revalidatePath('/dashboard')
    revalidatePath('/channels')
    revalidatePath(`/events/${eventSlug}`)
    revalidatePath(`/events/${eventSlug}/channels`)
    revalidatePath(`/events/${eventSlug}/channels/${originalSlug}`)
    revalidatePath(`/events/${eventSlug}/channels/${channel.slug}`)

    return successFeedback(APP_NOTICES.channelSaved)
  } catch (error) {
    return errorFeedback(error instanceof Error ? error.message : APP_NOTICES.genericError)
  }
}

export async function setChannelPageEnabledAction(
  _previousState: ActionFeedback,
  formData: FormData,
): Promise<ActionFeedback> {
  try {
    const eventSlug = stringValue(formData, 'eventSlug')
    const channelSlug = stringValue(formData, 'channelSlug')
    const id = stringValue(formData, 'id')
    const page = stringValue(formData, 'page')
    const enabled = formData.get('enabled') === 'true'

    if (!eventSlug || !channelSlug || !id || (page !== 'listener' && page !== 'speaker')) {
      return errorFeedback('Channel, event, and page type are required.')
    }

    const user = await requireAppUser()
    const payload = await getPayload({ config: configPromise })
    const channelID = Number(id)

    if (page === 'listener') {
      await updateChannelFlags(payload, user, channelID, { listenerPageEnabled: enabled })
    } else {
      await updateChannelFlags(payload, user, channelID, { speakerPageEnabled: enabled })
    }

    revalidatePath('/dashboard')
    revalidatePath('/channels')
    revalidatePath(`/events/${eventSlug}`)
    revalidatePath(`/events/${eventSlug}/channels`)
    revalidatePath(`/events/${eventSlug}/channels/${channelSlug}`)

    return successFeedback(
      page === 'listener'
        ? APP_NOTICES.channelListenerPage(enabled)
        : APP_NOTICES.channelSpeakerPage(enabled),
    )
  } catch (error) {
    return errorFeedback(error instanceof Error ? error.message : APP_NOTICES.genericError)
  }
}

export async function deleteChannelAction(formData: FormData) {
  const eventSlug = stringValue(formData, 'eventSlug')
  const id = stringValue(formData, 'id')

  if (!eventSlug || !id) {
    throw new Error('Event slug and channel ID are required.')
  }

  const user = await requireAppUser()
  const payload = await getPayload({ config: configPromise })
  const existingChannel = await payload.findByID({
    collection: 'channels',
    id,
    overrideAccess: true,
    user,
  })
  const eventID = typeof existingChannel.event === 'object' ? existingChannel.event.id : existingChannel.event

  if (!(await canManageChannels(payload, user, eventID))) {
    throw new Error('You do not have permission to delete this channel.')
  }

  await payload.delete({
    id,
    collection: 'channels',
    overrideAccess: true,
    user,
  })

  revalidatePath('/dashboard')
  revalidatePath('/events')
  revalidatePath('/channels')
  revalidatePath(`/events/${eventSlug}`)
  revalidatePath(`/events/${eventSlug}/channels`)

  if (stringValue(formData, 'returnTo') === 'list') {
    return
  }

  await redirectInOrg(`/events/${eventSlug}/channels`)
}

function channelKeys(formData: FormData): Array<{ channelID: number; eventSlug: string }> {
  return formData
    .getAll('channelKeys')
    .map((value) => {
      if (typeof value !== 'string') {
        return null
      }

      const [eventSlug, channelIDValue] = value.split(':')
      const channelID = Number(channelIDValue)

      if (!eventSlug || !Number.isFinite(channelID)) {
        return null
      }

      return { channelID, eventSlug }
    })
    .filter((value): value is { channelID: number; eventSlug: string } => value !== null)
}

async function deleteChannelRecord(
  payload: Payload,
  user: User,
  eventSlug: string,
  channelID: number,
) {
  const existingChannel = await payload.findByID({
    collection: 'channels',
    id: channelID,
    overrideAccess: true,
    user,
  })
  const eventID = typeof existingChannel.event === 'object' ? existingChannel.event.id : existingChannel.event

  if (!(await canManageChannels(payload, user, eventID))) {
    throw new Error('You do not have permission to delete this channel.')
  }

  await payload.delete({
    id: channelID,
    collection: 'channels',
    overrideAccess: true,
    user,
  })

  revalidatePath(`/events/${eventSlug}`)
  revalidatePath(`/events/${eventSlug}/channels`)
}

async function updateChannelFlags(
  payload: Payload,
  user: User,
  channelID: number,
  data: Partial<{
    enabled: boolean
    listenerPageEnabled: boolean
    speakerPageEnabled: boolean
  }>,
) {
  const existingChannel = await payload.findByID({
    collection: 'channels',
    id: channelID,
    overrideAccess: true,
    user,
  })
  const eventID = typeof existingChannel.event === 'object' ? existingChannel.event.id : existingChannel.event

  if (!(await canManageChannels(payload, user, eventID))) {
    throw new Error('You do not have permission to update this channel.')
  }

  await payload.update({
    id: channelID,
    collection: 'channels',
    data,
    overrideAccess: true,
    user,
  })
}

export async function bulkChannelsAction(formData: FormData) {
  const user = await requireAppUser()
  const payload = await getPayload({ config: configPromise })
  const bulkAction = stringValue(formData, 'bulkAction')
  const returnPath = stringValue(formData, 'returnPath') ?? '/events'
  const keys = channelKeys(formData)

  if (!bulkAction) {
    throw new Error('Choose a bulk action.')
  }

  if (keys.length === 0) {
    throw new Error('Select at least one channel.')
  }

  for (const { channelID, eventSlug } of keys) {
    switch (bulkAction) {
      case 'enable':
        await updateChannelFlags(payload, user, channelID, { enabled: true })
        break
      case 'disable':
        await updateChannelFlags(payload, user, channelID, { enabled: false })
        break
      case 'enable-listener':
        await updateChannelFlags(payload, user, channelID, { listenerPageEnabled: true })
        break
      case 'disable-listener':
        await updateChannelFlags(payload, user, channelID, { listenerPageEnabled: false })
        break
      case 'enable-speaker':
        await updateChannelFlags(payload, user, channelID, { speakerPageEnabled: true })
        break
      case 'disable-speaker':
        await updateChannelFlags(payload, user, channelID, { speakerPageEnabled: false })
        break
      case 'delete':
        await deleteChannelRecord(payload, user, eventSlug, channelID)
        break
      default:
        throw new Error('Unsupported bulk action.')
    }
  }

  revalidatePath('/dashboard')
  revalidatePath('/events')
  revalidatePath('/channels')

  for (const { eventSlug } of keys) {
    revalidatePath(`/events/${eventSlug}`)
    revalidatePath(`/events/${eventSlug}/channels`)
  }

  await redirectInOrg(returnPath)
}
