import { describe, expect, it } from 'vitest'
import { compileContext } from '../src/domain/context-compiler'
import { addUserMessage, createWorkspace, splitMacroEvent, startAssistant, updateStreaming } from '../src/domain/graph-ops'
import type { BlobSnapshot } from '../src/domain/schema'
import { finish, model, turn } from './fixtures'

const task = (title: string, description = '') => ({ title, description })

describe('context compiler', () => {
  it('preserves raw ancestors across squash, packs refs before the user, and collapses the diamond by event ID', () => {
    const state = createWorkspace()
    const root = state.rootEventId
    turn(state, root, 'ROOT_QUESTION', 'ROOT_ANSWER')
    const [summaryEvent, separate, synthesis] = splitMacroEvent(state, {
      sourceEventId: root, sourceDeliveryMode: 'raw',
      subTasks: [task('固定结论'), task('另一方向')], synthesisTask: task('汇聚', '整合证据'), createdBy: 'human',
    })
    turn(state, summaryEvent.id, 'SQUASH_QUESTION', 'SQUASH_ANSWER')
    finish(state, summaryEvent.id, 'squash', 'INCREMENT < & > "')
    turn(state, separate.id, 'PARALLEL_QUESTION', 'PARALLEL_ANSWER', [summaryEvent.id, root])
    finish(state, separate.id)
    const had = turn(state, synthesis.id, 'MERGE_FIRST', 'MERGE_ANSWER')
    const latest = addUserMessage(state, {
      eventId: synthesis.id, parentId: had.assistant.id, content: 'MERGE_NEXT', refEventIds: [separate.id, root],
    })
    const messages = compileContext(state, latest.id, 'system prompt')
    expect(messages.map(message => message.role)).toEqual(['system', 'user', 'assistant', 'user', 'assistant', 'user'])
    const output = messages.map(message => message.content).join('\n')
    for (const marker of ['ROOT_QUESTION', 'ROOT_ANSWER', 'INCREMENT', 'PARALLEL_QUESTION', 'PARALLEL_ANSWER']) {
      expect(output.split(marker)).toHaveLength(2)
    }
    expect(messages[3].content).toContain('<event_task title="汇聚">')
    expect(messages[3].content).toContain('<context_ref title="另一方向">')
    expect(messages[3].content).toContain('INCREMENT &lt; &amp; &gt; &quot;')
    expect(messages[5].content).toBe('MERGE_NEXT')
    expect(output).not.toMatch(/PRIVATE_REASONING|RAW_TOOL_LOG|SQUASH_QUESTION|SQUASH_ANSWER/)

    const [descendant] = splitMacroEvent(state, {
      sourceEventId: summaryEvent.id, sourceDeliveryMode: 'raw', subTasks: [task('使用增量')], createdBy: 'human',
    })
    const followup = turn(state, descendant.id, 'FOLLOWUP', 'ANSWER')
    const inherited = compileContext(state, followup.user.id)
    expect(inherited.map(message => message.role)).toEqual(['user', 'assistant', 'user'])
    expect(inherited[2].content).toMatch(/^<event_summary title="固定结论">[\s\S]*FOLLOWUP$/)
  })

  it('serializes nested raw dependencies and keeps original text and images attached to user messages', () => {
    const state = createWorkspace()
    const root = state.rootEventId
    turn(state, root, 'BASELINE', 'BASELINE_RESPONSE')
    const [a, b, c] = splitMacroEvent(state, {
      sourceEventId: root, sourceDeliveryMode: 'raw',
      subTasks: [task('A'), task('B'), task('C')], createdBy: 'human',
    })
    const bytes = (text: string) => new TextEncoder().encode(text).buffer
    const files: [string, string, ArrayBuffer | string][] = [
      ['data.csv', 'text/csv', bytes('x,y\n1,2')],
      ['trace.log', 'application/octet-stream', bytes('trace')],
      ['image.png', 'image/png', bytes('image')],
      ['object.zip', 'application/zip', bytes('archive')],
      ['direct.txt', 'text/plain', 'text payload'],
    ]
    for (const [file, mimeType, data] of files) {
      const blob: BlobSnapshot = { id: file, filename: file, contentHash: file, data, mimeType, createdAt: 1 }
      state.blobs[blob.id] = blob
    }
    turn(state, a.id, 'INPUT_A', 'ANSWER_A', [], files.map(([name]) => name))
    finish(state, a.id)
    const [aChild] = splitMacroEvent(state, { sourceEventId: a.id, sourceDeliveryMode: 'raw', subTasks: [task('A2')], createdBy: 'human' })
    turn(state, aChild.id, 'INPUT_A_CHILD', 'ANSWER_A_CHILD')
    finish(state, aChild.id, 'squash', 'A_CHILD_SUMMARY')
    turn(state, b.id, 'INPUT_B', 'ANSWER_B', [aChild.id, a.id])
    finish(state, b.id)
    const target = turn(state, c.id, 'INPUT_C', 'ANSWER_C', [b.id, a.id])
    const user = compileContext(state, target.user.id).at(-1)!
    expect(user.content).toContain('<context_ref title="A2">')
    expect(user.content).toContain('<event_history title="A">')
    expect(user.content).toContain('A_CHILD_SUMMARY')
    expect(user.content).toContain('x,y\n1,2')
    expect(user.content).toContain('trace')
    expect(user.content).toContain('text payload')
    expect(user.content).toContain('application/zip')
    expect(user.content.split('ANSWER_A')).toHaveLength(2)
    expect(user.images).toEqual([{ mimeType: 'image/png', data: state.blobs['image.png'].data }])
  })

  it('coalesces adjacent user inputs and keeps images from either input', () => {
    const state = createWorkspace()
    const root = state.rootEventId
    const tinyImage = new Uint8Array([1]).buffer
    state.blobs.img = { id: 'img', filename: 'img.png', contentHash: 'img', mimeType: 'image/png', data: tinyImage, createdAt: 1 }
    const user = addUserMessage(state, { eventId: root, parentId: null, content: 'UPSTREAM', attachmentBlobIds: ['img'] })
    const [child] = splitMacroEvent(state, {
      sourceEventId: root, sourceDeliveryMode: 'raw', subTasks: [task('子事件')], createdBy: 'human',
    })
    const downstream = addUserMessage(state, { eventId: child.id, parentId: null, content: '', attachmentBlobIds: ['img'] })
    const normal = compileContext(state, downstream.id)
    expect(normal.map(item => item.role)).toEqual(['user'])
    expect(normal[0].content).toContain('UPSTREAM')
    expect(normal[0].images).toHaveLength(2)
    user.attachmentBlobIds = []
    expect(compileContext(state, downstream.id)[0].images).toHaveLength(1)
    const previous = downstream.attachmentBlobIds
    downstream.attachmentBlobIds = []
    expect(compileContext(state, downstream.id)[0].images).toBeUndefined()
    user.attachmentBlobIds = ['img']
    downstream.attachmentBlobIds = previous
    const one = startAssistant(state, downstream.id, model)
    expect(compileContext(state, one.id)).toEqual(normal)
    updateStreaming(state, one.id, { status: 'error', content: 'ERROR_NOT_PROJECTED' })
    expect(compileContext(state, one.id)).toEqual(normal)
    const empty = startAssistant(state, downstream.id, model)
    updateStreaming(state, empty.id, { status: 'aborted' })
    expect(compileContext(state, empty.id)).toEqual(normal)
    expect(state.snapshots[state.events[root].activeSnapshotId!].mainLeafId).toBe(user.id)
  })

  it('detects broken snapshot lineage and missing payloads', () => {
    const state = createWorkspace()
    const root = state.rootEventId
    turn(state, root, '根', '答')
    const [child] = splitMacroEvent(state, {
      sourceEventId: root, sourceDeliveryMode: 'squash', sourceSquashSummary: '增量', subTasks: [task('子事件')], createdBy: 'human',
    })
    const { user } = turn(state, child.id, '问', '答')
    const id = child.parentSnapshotId!
    state.events[root].parentSnapshotId = id
    expect(() => compileContext(state, user.id)).toThrow('循环')
    state.events[root].parentSnapshotId = null
    const summary = state.snapshots[id].squashSummary
    state.snapshots[id].squashSummary = undefined
    expect(() => compileContext(state, user.id)).toThrow('缺少增量')
    state.snapshots[id].squashSummary = summary
    user.attachmentBlobIds = ['missing']
    expect(() => compileContext(state, user.id)).toThrow('缺少附件')
  })
})
