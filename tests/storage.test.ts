import 'fake-indexeddb/auto'
import { produce } from 'immer'
import { describe, expect, it } from 'vitest'
import { addUserMessage, completeEvent, startAssistant, updateStreaming } from '../src/domain/graph-ops'
import { snapshotFile, WorkspaceConflict, WorkspaceDatabase } from '../src/storage/db'
import { model } from './fixtures'

describe('IndexedDB workspace', () => {
  it('restores message snapshots, binary attachments, model settings, and stream progress after reopening', async () => {
    const name = `branchlab-test-${crypto.randomUUID()}`
    const db = new WorkspaceDatabase(name)
    const fresh = await db.load()
    const file = new File(['loss,accuracy\n0.2,0.8'], 'metrics.csv', { type: 'text/csv' })
    const blob = await snapshotFile(file)
    expect((await snapshotFile(file)).id).toBe(blob.id)
    expect(blob.contentHash).toMatch(/^[a-f\d]{64}$/)
    let nodeId = ''
    const running = await db.save(fresh, produce(fresh.data, draft => {
      draft.blobs[blob.id] = blob
      const user = addUserMessage(draft, { eventId: draft.rootEventId, parentId: null, content: '实验数据', attachmentBlobIds: [blob.id] })
      nodeId = startAssistant(draft, user.id, model).id
      updateStreaming(draft, nodeId, { content: '部分答案', reasoningContent: '记录' })
    }))
    db.close()
    const reopened = new WorkspaceDatabase(name)
    try {
      const loaded = await reopened.load()
      expect(loaded.revision).toBe(running.revision)
      expect(loaded.data.nodes[nodeId]).toMatchObject({ status: 'streaming', content: '部分答案', modelSnapshot: model, reasoningContent: '记录' })
      expect(new TextDecoder().decode(loaded.data.blobs[blob.id].data as ArrayBuffer)).toBe('loss,accuracy\n0.2,0.8')
      const completed = await reopened.save(loaded, produce(loaded.data, draft => {
        updateStreaming(draft, nodeId, { status: 'completed', content: '最终答案' })
        completeEvent(draft, draft.rootEventId, nodeId, 'squash', '最终结论')
      }))
      expect((await reopened.load()).data).toEqual(completed.data)

      await expect(reopened.save(loaded, produce(loaded.data, draft => {
        updateStreaming(draft, nodeId, { status: 'error' })
      }))).rejects.toBeInstanceOf(WorkspaceConflict)

      await expect(reopened.save(completed, produce(completed.data, draft => {
        const snapshotId = draft.events[draft.rootEventId].activeSnapshotId!
        draft.snapshots[snapshotId].squashSummary = '尝试覆盖'
        draft.events[draft.rootEventId].title = '不得提交事务的改名'
      }))).rejects.toThrow()
      expect((await reopened.load()).data).toEqual(completed.data)
    } finally { await reopened.delete() }
  })
})
