import { produce } from 'immer'
import { describe, expect, it } from 'vitest'
import {
  addUserMessage, affectedEvents, branchLeaf, branchSiblings, completeEvent, createWorkspace, migrateEventHead,
  selectLeaf, splitMacroEvent, startAssistant, updateStreaming,
} from '../src/domain/graph-ops'
import { traceToRoot } from '../src/domain/invariants'
import { finish, model, turn } from './fixtures'

const task = (title: string) => ({ title, description: '研究任务' })

describe('immutable event graph', () => {
  it('locks the original path, preserves both kinds of sibling branches, and keeps terminal nodes immutable', () => {
    const state = createWorkspace()
    const root = state.rootEventId
    const original = turn(state, root, '原问题', '原答案')
    const { id: oldSnapshot } = finish(state, root)
    const [child] = splitMacroEvent(state, {
      sourceEventId: root, sourceDeliveryMode: 'raw', subTasks: [task('验证')], createdBy: 'human',
    })
    const event = state.events[root]
    expect(event.status).toBe('locked')
    expect(child.parentSnapshotId).toBe(oldSnapshot)
    expect(() => addUserMessage(state, { eventId: root, parentId: original.assistant.id, content: '回填' })).toThrow('已冻结')

    const regen = startAssistant(state, original.user.id, model)
    updateStreaming(state, regen.id, { content: '重生成答案', status: 'completed' })
    expect(() => updateStreaming(state, regen.id, { content: '覆盖' })).toThrow('已结束')
    const revised = addUserMessage(state, { eventId: root, parentId: null, editNodeId: original.user.id, content: '修订问题' })
    expect(original.user.content).toBe('原问题')
    expect(original.assistant.content).toBe('原答案')
    expect(branchSiblings(state, original.assistant).map(node => node.id)).toEqual([original.assistant.id, regen.id])
    expect(branchSiblings(state, revised).map(node => node.id)).toEqual([original.user.id, revised.id])
    expect(branchLeaf(state, original.user).id).toBe(regen.id)
    expect(event.rootMicroNodeId).toBe(original.user.id)
    selectLeaf(state, root, original.assistant.id)
    expect(event.activeSnapshotId).toBe(oldSnapshot)
    expect(() => migrateEventHead(state, root, original.user.id, 'raw')).toThrow('独立')
  })

  it('resolves synthesis presets at first input and cascades isolation through every snapshot and any reference branch', () => {
    const state = createWorkspace()
    const root = state.rootEventId
    turn(state, root, '主线', '拆分线索')
    const [a, b, c, synthesis] = splitMacroEvent(state, {
      sourceEventId: root, sourceDeliveryMode: 'raw', subTasks: [task('A'), task('B'), task('C')],
      synthesisTask: task('汇聚'), createdBy: 'model',
    })
    const rootSnapshot = state.events[root].activeSnapshotId
    expect(synthesis.presetRefEventIds).toEqual([a.id, b.id, c.id])
    expect(() => turn(state, synthesis.id, '提前汇聚', 'x')).toThrow('请先完成')
    const oldA = turn(state, a.id, 'A 问题', 'A 原始答复')
    const av1 = finish(state, a.id, 'squash', 'A 增量结论')
    const [oldDescendant] = splitMacroEvent(state, {
      sourceEventId: a.id, sourceDeliveryMode: 'raw', subTasks: [task('旧子事件')], createdBy: 'human',
    })
    const newA = startAssistant(state, oldA.user.id, model)
    updateStreaming(state, newA.id, { content: 'A 新答复', status: 'completed' })
    const av2 = migrateEventHead(state, a.id, newA.id, 'raw')
    expect(oldDescendant.status).toBe('isolated')
    expect(av1.version).toBe(1)
    expect(av2.version).toBe(2)
    expect(state.events[root].activeSnapshotId).toBe(rootSnapshot)

    turn(state, b.id, 'B 问题', 'B 答复', [a.id])
    const bSnapshot = finish(state, b.id)
    turn(state, c.id, 'C 问题', 'C 答复')
    const cSnapshot = finish(state, c.id)
    const merged = turn(state, synthesis.id, '综合', '综合结论')
    expect(merged.user.refSnapshotIds).toEqual([av2.id, bSnapshot.id, cSnapshot.id])
    const mergedSnapshot = finish(state, synthesis.id)
    const [later] = splitMacroEvent(state, {
      sourceEventId: synthesis.id, sourceDeliveryMode: 'raw', subTasks: [task('后续')], createdBy: 'human',
    })
    const laterTurn = turn(state, later.id, '后续问题', '后续答复')
    const originalPath = traceToRoot(state, laterTurn.assistant.id).map(node => node.id)
    expect(affectedEvents(state, av2.id).map(event => event.id).sort()).toEqual([b.id, synthesis.id, later.id].sort())

    const anotherA = startAssistant(state, oldA.user.id, model)
    updateStreaming(state, anotherA.id, { content: '再次修订', status: 'completed' })
    migrateEventHead(state, a.id, anotherA.id, 'raw')
    expect([b, synthesis, later].map(event => event.status)).toEqual(['isolated', 'isolated', 'isolated'])
    expect(c.status).toBe('locked')
    expect(state.snapshots[mergedSnapshot.id].mainLeafId).toBe(merged.assistant.id)
    expect(traceToRoot(state, laterTurn.assistant.id).map(node => node.id)).toEqual(originalPath)
    expect(oldDescendant.parentSnapshotId).toBe(av1.id)
    const historicalTurn = turn(state, oldDescendant.id, '回看旧结论', '历史复盘')
    expect(traceToRoot(state, historicalTurn.assistant.id)).toContain(oldA.assistant)
  })

  it('rejects reference cycles and preserves failed mutations when run in a transaction', () => {
    const state = createWorkspace()
    const root = state.rootEventId
    const initial = turn(state, root, '问题', '答复')
    const [a, b] = splitMacroEvent(state, {
      sourceEventId: root, sourceDeliveryMode: 'raw', subTasks: [task('A'), task('B')], createdBy: 'human',
    })
    turn(state, a.id, 'A', '答复')
    turn(state, b.id, 'B', '答复', [a.id])
    expect(a.status).toBe('locked')
    expect(() => produce(state, draft => {
      addUserMessage(draft, { eventId: a.id, parentId: null, content: '形成循环', refEventIds: [b.id] })
    })).toThrow('循环')
    expect(b.status).toBe('in_progress')
    expect(() => addUserMessage(state, { eventId: root, parentId: null, editNodeId: initial.user.id, content: '引用后代', refEventIds: [a.id] }))
      .toThrow('循环')
    expect(() => splitMacroEvent(state, { sourceEventId: b.id, sourceDeliveryMode: 'squash', subTasks: [task('新任务')], createdBy: 'human' }))
      .toThrow('增量结论')
    expect(b.activeSnapshotId).toBeNull()
  })

  it('keeps failed and aborted turns available with separate retry nodes', () => {
    const state = createWorkspace()
    const eventId = state.rootEventId
    const user = addUserMessage(state, { eventId, parentId: null, content: '请求' })
    const first = startAssistant(state, user.id, model)
    expect(() => finish(state, eventId)).toThrow('可交付')
    updateStreaming(state, first.id, { status: 'error', errorMessage: '连接失败' })
    expect(() => finish(state, eventId)).toThrow('可交付')
    expect(() => addUserMessage(state, { eventId, parentId: first.id, content: '继续' })).toThrow('无法')
    const retry = startAssistant(state, user.id, { ...model, modelId: 'second' })
    updateStreaming(state, retry.id, { status: 'aborted', content: '部分正文' })
    expect(first.errorMessage).toBe('连接失败')
    expect(retry.modelSnapshot?.modelId).toBe('second')
    expect(completeEvent(state, eventId, retry.id, 'raw').mainLeafId).toBe(retry.id)
  })

  it('opens the selected delivery version independently of HEAD when two versions share a leaf', () => {
    const state = createWorkspace()
    const root = state.rootEventId
    const { user, assistant } = turn(state, root, '问题', '原回复')
    const old = finish(state, root, 'squash', '旧交付')
    const fork = startAssistant(state, user.id, model)
    updateStreaming(state, fork.id, { content: '另一个答案', status: 'completed' })
    migrateEventHead(state, root, fork.id, 'raw')
    const head = migrateEventHead(state, root, assistant.id, 'squash', '新交付')
    selectLeaf(state, root, assistant.id, old.id)
    expect(state.events[root].viewSnapshotId).toBe(old.id)
    expect(state.events[root].activeSnapshotId).toBe(head.id)
    expect(state.snapshots[old.id].squashSummary).toBe('旧交付')
  })
})
