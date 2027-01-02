'use client'

import { useState } from 'react'

import { Field } from '@/components/FormFields'
import Link from '@/components/OrgLink'
import type { EventPasswords, ListenerAccess, SpeakerAccess } from '@/lib/channel-access'

type ChannelPasswordFieldsProps = {
  eventPasswords: EventPasswords
  eventSlug: string
  listenerAccess: ListenerAccess
  listenerPasswordSet: boolean
  speakerAccess: SpeakerAccess
  speakerPasswordSet: boolean
}

type NewPasswordFieldProps = {
  alreadySet: boolean
  label: string
  name: string
}

function NewPasswordField({ alreadySet, label, name }: NewPasswordFieldProps) {
  return (
    <Field label={label}>
      <input
        autoComplete="new-password"
        className="us-input"
        name={name}
        placeholder={alreadySet ? 'Leave blank to keep the current one' : 'Set a password'}
        required={!alreadySet}
        type="password"
      />
    </Field>
  )
}

function MissingEventPassword({ eventSlug, kind }: { eventSlug: string; kind: 'listener' | 'speaker' }) {
  return (
    <p className="text-xs leading-5" role="status" style={{ color: 'var(--us-warning-ink)' }}>
      The event has no {kind} password yet, so nobody can get in.{' '}
      <Link className="font-medium underline" href={`/events/${eventSlug}/settings`}>
        Set it in event Settings
      </Link>
    </p>
  )
}

/** Per channel: follow the event, no password, or a password of its own. Separate for listeners and speakers. */
export function ChannelPasswordFields({
  eventPasswords,
  eventSlug,
  listenerAccess,
  listenerPasswordSet,
  speakerAccess,
  speakerPasswordSet,
}: ChannelPasswordFieldsProps) {
  const [listener, setListener] = useState(listenerAccess)
  const [speaker, setSpeaker] = useState(speakerAccess)
  const sameAsEvent = (enabled: boolean) => `Same as event (${enabled ? 'password' : 'no password'})`
  const listenerUsesEvent =
    listener === 'event-password' || (listener === 'event' && eventPasswords.listenerPasswordEnabled)
  const speakerUsesEvent = speaker === 'event' && eventPasswords.speakerPasswordEnabled
  const speakerIsOpen = speaker === 'open' || (speaker === 'event' && !eventPasswords.speakerPasswordEnabled)
  const listenerIsProtected = listenerUsesEvent || listener === 'own' || listener === 'closed'

  return (
    <div>
      <p className="us-subheading pb-1">Passwords</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-3">
          <Field label="Listeners">
            <select
              className="us-input"
              name="listenerAccess"
              onChange={(event) => setListener(event.target.value as ListenerAccess)}
              value={listener}
            >
              <option value="event">{sameAsEvent(eventPasswords.listenerPasswordEnabled)}</option>
              <option value="open">No password</option>
              <option value="own">Own password</option>
              <option value="event-password">Event password</option>
              <option value="closed">Closed, nobody can listen</option>
            </select>
          </Field>
          {listener === 'own' ? (
            <NewPasswordField alreadySet={listenerPasswordSet} label="Listener password" name="listenerPassword" />
          ) : null}
          {listenerUsesEvent && !eventPasswords.listenerPasswordSet ? (
            <MissingEventPassword eventSlug={eventSlug} kind="listener" />
          ) : null}
        </div>
        <div className="space-y-3">
          <Field label="Speakers">
            <select
              className="us-input"
              name="speakerAccess"
              onChange={(event) => setSpeaker(event.target.value as SpeakerAccess)}
              value={speaker}
            >
              <option value="event">{sameAsEvent(eventPasswords.speakerPasswordEnabled)}</option>
              <option value="open">No password</option>
              <option value="own">Own password</option>
            </select>
          </Field>
          {speaker === 'own' ? (
            <NewPasswordField alreadySet={speakerPasswordSet} label="Speaker password" name="speakerPassword" />
          ) : null}
          {speakerUsesEvent && !eventPasswords.speakerPasswordSet ? (
            <MissingEventPassword eventSlug={eventSlug} kind="speaker" />
          ) : null}
          {speakerIsOpen && listenerIsProtected ? (
            <p className="text-xs leading-5" role="status" style={{ color: 'var(--us-warning-ink)' }}>
              The speaker page can also play this channel. Add a speaker password to keep it private.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  )
}
