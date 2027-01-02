import { updateChannelSettingsAction } from '@/app/events/[eventSlug]/channels/actions'
import { ChannelForm } from '@/components/ChannelForm'
import { ActionFeedbackForm } from '@/components/ActionFeedbackForm'
import { CollapsiblePanel } from '@/components/CollapsiblePanel'
import type { EventPasswords } from '@/lib/channel-access'
import type { Channel } from '@/payload-types'

type ChannelAdvancedSettingsProps = {
  channel: Channel
  defaultOpen?: boolean
  eventPasswords: EventPasswords
  eventSlug: string
}

export function ChannelAdvancedSettings({
  channel,
  defaultOpen = false,
  eventPasswords,
  eventSlug,
}: ChannelAdvancedSettingsProps) {
  return (
    <CollapsiblePanel
      defaultOpen={defaultOpen}
      description="Access, passwords, and audio."
      title="Advanced settings"
    >
      <ActionFeedbackForm action={updateChannelSettingsAction} className="space-y-5">
        <ChannelForm
          channel={channel}
          embedded
          eventPasswords={eventPasswords}
          eventSlug={eventSlug}
          submitLabel="Save settings"
          variant="advanced"
        />
      </ActionFeedbackForm>
    </CollapsiblePanel>
  )
}
