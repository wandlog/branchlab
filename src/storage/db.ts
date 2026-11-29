import Dexie, { type Table } from 'dexie'
import { createWorkspace } from '../domain/graph-ops'
import type { BlobSnapshot, DeliverySnapshot, MacroEvent, MicroNode, StoreState } from '../domain/schema'

interface WorkspaceHead {
  id: 'current'
  workspaceId: string
  rootEventId: string
  revision: number
}

export interface WorkspaceRecord {
  data: StoreState
  revision: number
}

export interface WorkspaceStorage {
  load(): Promise<WorkspaceRecord>
  save(previous: WorkspaceRecord, data: StoreState): Promise<WorkspaceRecord>
}

export class WorkspaceConflict extends Error {
  constructor() {
    super('另一窗口更新了工作区。已载入最新记录，请重试。')
  }
}

export class WorkspaceDatabase extends Dexie implements WorkspaceStorage {
  heads!: Table<WorkspaceHead, string>
  events!: Table<MacroEvent, string>
  nodes!: Table<MicroNode, string>
  snapshots!: Table<DeliverySnapshot, string>
  blobs!: Table<BlobSnapshot, string>

  constructor(name = 'branchlab') {
    super(name)
    this.version(1).stores({
      heads: 'id',
      events: 'id, parentEventId, parentSnapshotId, status',
      nodes: 'id, eventId, parentMicroNodeId, *refSnapshotIds',
      snapshots: 'id, eventId',
      blobs: 'id, contentHash',
    })
  }

  async load(): Promise<WorkspaceRecord> {
    return this.transaction('rw', this.heads, this.events, this.nodes, this.snapshots, this.blobs, async () => {
      const head = await this.heads.get('current')
      if (!head) {
        const data = createWorkspace()
        await this.events.add(data.events[data.rootEventId])
        await this.heads.add({ id: 'current', workspaceId: data.workspaceId, rootEventId: data.rootEventId, revision: 0 })
        return { data, revision: 0 }
      }
      const [events, nodes, snapshots, blobs] = await Promise.all([
        this.events.toArray(), this.nodes.toArray(), this.snapshots.toArray(), this.blobs.toArray(),
      ])
      return {
        revision: head.revision,
        data: {
          workspaceId: head.workspaceId, rootEventId: head.rootEventId,
          events: byId(events), nodes: byId(nodes), snapshots: byId(snapshots), blobs: byId(blobs),
        },
      }
    })
  }

  async save(previous: WorkspaceRecord, data: StoreState): Promise<WorkspaceRecord> {
    if (previous.data === data) return previous
    const revision = previous.revision + 1
    await this.transaction('rw', this.heads, this.events, this.nodes, this.snapshots, this.blobs, async () => {
      const head = await this.heads.get('current')
      if (head?.revision !== previous.revision) throw new WorkspaceConflict()
      await Promise.all([
        this.events.bulkPut(changed(previous.data.events, data.events)),
        this.nodes.bulkPut(changed(previous.data.nodes, data.nodes)),
        this.snapshots.bulkAdd(changed(previous.data.snapshots, data.snapshots)),
        this.blobs.bulkAdd(changed(previous.data.blobs, data.blobs)),
        this.heads.put({ ...head, revision }),
      ])
    })
    return { data, revision }
  }
}

function byId<T extends { id: string }>(items: T[]): Record<string, T> {
  return Object.fromEntries(items.map(item => [item.id, item]))
}

function changed<T>(before: Record<string, T>, after: Record<string, T>) {
  if (before === after) return []
  return Object.entries(after).filter(([id, item]) => item !== before[id]).map(([, item]) => item)
}

export async function snapshotFile(file: File): Promise<BlobSnapshot> {
  const data = await file.arrayBuffer()
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  const contentHash = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  const mimeType = file.type || 'application/octet-stream'
  return {
    id: JSON.stringify([contentHash, mimeType, file.name]), contentHash,
    mimeType, filename: file.name, data, createdAt: Date.now(),
  }
}
