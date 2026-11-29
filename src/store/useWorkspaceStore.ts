import { produce } from 'immer'
import { create } from 'zustand'
import { compileContext } from '../domain/context-compiler'
import { addUserMessage, startAssistant, updateStreaming } from '../domain/graph-ops'
import { localPath, nodeOf } from '../domain/invariants'
import type { BlobSnapshot, ModelConfigSnapshot, StoreState, ToolStep } from '../domain/schema'
import { proposalInstruction, researchSystem, squashInstruction } from '../runtime/prompts'
import { WorkspaceConflict, WorkspaceDatabase, type WorkspaceRecord } from '../storage/db'

interface Settings {
  config: ModelConfigSnapshot
  apiKeys: Partial<Record<ModelConfigSnapshot['provider'], string>>
  showToolSteps: boolean
}

const settingsKey = 'branchlab-settings-v1'
const selectedKey = 'branchlab-event-v1'
const defaults: Settings = {
  config: { provider: 'demo', modelId: 'branchlab-demo' }, apiKeys: {}, showToolSteps: false,
}

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey) ?? '{}')
    return { ...defaults, ...saved, apiKeys: {} }
  } catch {
    return defaults
  }
}

interface WorkspaceView {
  record: WorkspaceRecord | null
  selectedEventId: string | null
  settings: Settings
  loadingError: string | null
  runningNodeId: string | null
  busy: boolean
  setSettings: (settings: Settings) => void
  selectEvent: (eventId: string) => void
}

const db = new WorkspaceDatabase()
export const useWorkspaceStore = create<WorkspaceView>(set => ({
  record: null,
  selectedEventId: sessionStorage.getItem(selectedKey),
  settings: loadSettings(),
  loadingError: null,
  runningNodeId: null,
  busy: false,
  setSettings(settings) {
    const { apiKeys: _, ...preferences } = settings
    localStorage.setItem(settingsKey, JSON.stringify(preferences))
    set({ settings })
  },
  selectEvent(selectedEventId) {
    sessionStorage.setItem(selectedKey, selectedEventId)
    set({ selectedEventId })
  },
}))

const get = useWorkspaceStore.getState
const set = useWorkspaceStore.setState

function withWorkspaceLock<T>(action: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request('branchlab-workspace', action) : action()
}

function setRecord(record: WorkspaceRecord) {
  const currentId = get().selectedEventId
  set({ record, selectedEventId: currentId && record.data.events[currentId] ? currentId : record.data.rootEventId })
}

export async function initializeWorkspace() {
  set({ loadingError: null })
  try {
    await withWorkspaceLock(async () => {
      const saved = await db.load()
      const recovered = produce(saved.data, draft => {
        for (const node of Object.values(draft.nodes)) {
          if (node.status === 'streaming') updateStreaming(draft, node.id, { status: 'aborted' })
        }
      })
      setRecord(await db.save(saved, recovered))
    })
  } catch (error) {
    set({ loadingError: messageOf(error) })
  }
}

async function commit<T>(action: (draft: StoreState) => T): Promise<T> {
  const previous = get().record
  if (!previous) throw new Error('工作区尚未就绪。')
  let result!: T
  const next = produce(previous.data, draft => { result = action(draft) })
  try {
    setRecord(await db.save(previous, next))
  } catch (error) {
    if (error instanceof WorkspaceConflict) setRecord(await db.load())
    throw error
  }
  return result
}

export function mutateWorkspace<T>(action: (draft: StoreState) => T) {
  if (get().busy) return Promise.reject(new Error('请先等待或停止当前生成。'))
  return withWorkspaceLock(() => commit(action))
}

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function cleanRuntimeError(error: unknown, key?: string) {
  const message = messageOf(error)
  return key ? message.replaceAll(key, '[API Key]') : message
}

function currentModel() {
  const { config, apiKeys } = get().settings
  if (!config.modelId.trim()) throw new Error('请填写模型 ID。')
  const apiKey = apiKeys[config.provider]?.trim()
  if (config.provider !== 'demo' && !apiKey) throw new Error('请在模型设置中填写 API Key。')
  return { config, apiKey }
}

let controller: AbortController | undefined

export function stopTurn() {
  controller?.abort()
}

type TurnSource = { userId: string; propose?: boolean } | {
  eventId: string; parentId: string | null; content: string; refEventIds: string[]; files: BlobSnapshot[]; editNodeId?: string
}

export async function runTurn(source: TurnSource, onAccepted?: () => void) {
  if (get().busy) throw new Error('已有一轮正在生成。')
  const { config, apiKey } = currentModel()
  controller = new AbortController()
  const { signal } = controller
  set({ busy: true })
  try {
    await withWorkspaceLock(async () => {
      const { userId, nodeId } = await commit(draft => {
        let userId: string
        if ('userId' in source) {
          userId = source.userId
        } else {
          for (const blob of source.files) draft.blobs[blob.id] ??= blob
          const original = source.editNodeId ? nodeOf(draft, source.editNodeId).attachmentBlobIds : []
          userId = addUserMessage(draft, {
            ...source, attachmentBlobIds: [...original, ...source.files.map(file => file.id)],
          }).id
        }
        return { userId, nodeId: startAssistant(draft, userId, config).id }
      })
      set({ runningNodeId: nodeId })
      onAccepted?.()
      const propose = 'userId' in source && source.propose
      let content = ''
      let reasoningContent = ''
      const steps = new Map<string, ToolStep>()
      let dirty = false
      let persistenceError: unknown
      let saving = Promise.resolve()
      const flush = () => {
        if (!dirty || persistenceError) return
        dirty = false
        const output = { content, reasoningContent, steps: [...steps.values()] }
        saving = saving.then(async () => {
          if (!persistenceError) await commit(draft => updateStreaming(draft, nodeId, output))
        }).catch(error => {
          persistenceError = error
          controller?.abort()
        })
      }
      const timer = setInterval(flush, 140)
      let status: 'completed' | 'error' | 'aborted' = 'completed'
      let errorMessage: string | undefined
      try {
        const messages = compileContext(get().record!.data, userId, researchSystem)
        if (propose) messages.at(-1)!.content += `\n\n${proposalInstruction}`
        const { turnRunner } = await import('../runtime/ai-client')
        await turnRunner.run({
          compiledMessages: messages, modelConfig: config, apiKey, signal,
          tools: { proposeSubEvents: propose ? 'required' : 'auto' },
          onContentDelta(delta) { content += delta; dirty = true },
          onReasoningDelta(delta) { reasoningContent += delta; dirty = true },
          onToolStepUpdate(step) { steps.set(step.stepId, step); dirty = true },
        })
        if (signal.aborted) status = 'aborted'
        else if (!content.trim() && steps.size) content = '已生成待办草稿。确认后可添加到事件树。'
        else if (!content.trim()) throw new Error('模型返回了空回答。')
      } catch (error) {
        status = signal.aborted ? 'aborted' : 'error'
        if (status === 'error') errorMessage = cleanRuntimeError(error, apiKey)
      } finally {
        clearInterval(timer)
      }
      await saving
      if (persistenceError) throw persistenceError
      await commit(draft => updateStreaming(draft, nodeId, { content, reasoningContent, steps: [...steps.values()], status, errorMessage }))
    })
  } finally {
    controller = undefined
    set({ runningNodeId: null, busy: false })
  }
}

export async function draftSummary(leafId: string, signal: AbortSignal, onDelta: (text: string) => void) {
  const { config, apiKey } = currentModel()
  const state = get().record!.data
  const transcript = localPath(state, leafId)
    .filter(node => node.status !== 'error' && node.status !== 'streaming')
    .map(node => `[${node.role}] ${node.content}`).join('\n\n')
  const { turnRunner } = await import('../runtime/ai-client')
  try {
    await turnRunner.run({
      compiledMessages: [{ role: 'system', content: squashInstruction }, { role: 'user', content: transcript }],
      modelConfig: config, apiKey, signal, onContentDelta: onDelta, onReasoningDelta() {}, onToolStepUpdate() {},
    })
  } catch (error) {
    throw new Error(cleanRuntimeError(error, apiKey))
  }
}
