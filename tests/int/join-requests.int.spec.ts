import type { Payload } from 'payload'
import { describe, expect, it } from 'vitest'

import { countPendingJoinRequestsForUser, findPendingJoinRequestsForUser } from '@/lib/organizations'
import type { User } from '@/payload-types'

type Query = { collection: string; overrideAccess?: boolean; where?: unknown }

/** Records the queries; the user manages `managedOrganizationIDs`. */
function fakePayload(managedOrganizationIDs: number[]) {
  const counts: Query[] = []
  const finds: Query[] = []
  const memberships = managedOrganizationIDs.map((organization) => ({ organization, roleInOrganization: 'owner' }))

  const payload = {
    count: async (query: Query) => {
      counts.push(query)
      return { totalDocs: 1 }
    },
    find: async (query: Query) => {
      if (JSON.stringify(query.where).includes('requestedBy')) {
        finds.push(query)
        return { docs: [{ id: 7 }] }
      }

      return { docs: memberships }
    },
  } as unknown as Payload

  return { counts, finds, payload }
}

const manager = { id: 1, role: 'moderator' } as User
const superAdmin = { id: 2, role: 'super_admin' } as User

describe('pending join requests', () => {
  it('lists exactly what the badge counts, across every managed organization', async () => {
    for (const user of [manager, superAdmin]) {
      const { counts, finds, payload } = fakePayload([10, 20])

      await countPendingJoinRequestsForUser(payload, user)
      await findPendingJoinRequestsForUser(payload, user)

      expect(counts).toHaveLength(1)
      expect(finds[0].where).toEqual(counts[0].where)
    }
  })

  it('limits managers to their own organizations', async () => {
    const { finds, payload } = fakePayload([10, 20])

    await findPendingJoinRequestsForUser(payload, manager, 20)

    expect(JSON.stringify(finds[0].where)).toContain('{"organization":{"in":[10,20]}}')
    expect(JSON.stringify(finds[0].where)).toContain('{"organization":{"equals":20}}')
  })

  it('asks for nothing when the user manages no organization', async () => {
    const { counts, finds, payload } = fakePayload([])

    expect(await countPendingJoinRequestsForUser(payload, manager)).toBe(0)
    expect(await findPendingJoinRequestsForUser(payload, manager)).toEqual([])
    expect([...counts, ...finds]).toHaveLength(0)
  })
})
