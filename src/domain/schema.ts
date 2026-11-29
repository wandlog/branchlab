export type EventStatus = 'todo' | 'in_progress' | 'done' | 'locked' | 'isolated'
export type DeliveryMode = 'raw' | 'squash'
export type MicroNodeRole = 'user' | 'assistant'
export type MicroNodeStatus = 'streaming' | 'completed' | 'aborted' | 'error'

export interface MacroEvent {
  id: string
  workspaceId: string
  parentEventId: string | null
  parentSnapshotId: string | null
  title: string
  description: string
  createdBy: 'human' | 'model'
  executor: 'human' | 'agent'
  workspaceRef?: string
  order?: number
  presetRefEventIds: string[]
  rootMicroNodeId: string | null
  activeLeafId: string | null
  activeSnapshotId: string | null
  viewSnapshotId?: string
  status: EventStatus
  isolatedReason?: string
  createdAt: number
  updatedAt: number
}

export interface DeliverySnapshot {
  id: string
  eventId: string
  version: number
  mainLeafId: string
  mode: DeliveryMode
  squashSummary?: string
  createdAt: number
}

export interface MicroNode {
  id: string
  eventId: string
  parentMicroNodeId: string | null
  role: MicroNodeRole
  content: string
  reasoningContent?: string
  steps: ToolStep[]
  refSnapshotIds: string[]
  attachmentBlobIds: string[]
  status: MicroNodeStatus
  modelSnapshot?: ModelConfigSnapshot
  errorMessage?: string
  hidden: boolean
  createdAt: number
}

export interface ToolStep {
  stepId: string
  toolName: string
  args: Record<string, unknown>
  resultSnapshot?: string
  status: 'pending_approval' | 'running' | 'success' | 'failed' | 'rejected'
  durationMs?: number
}

export interface BlobSnapshot {
  id: string
  contentHash: string
  mimeType: string
  filename: string
  data: ArrayBuffer | string
  createdAt: number
}

export interface ModelConfigSnapshot {
  provider: 'demo' | 'deepseek' | 'google' | 'openai'
  modelId: string
  temperature?: number
  maxTokens?: number
}

export interface StoreState {
  workspaceId: string
  rootEventId: string
  events: Record<string, MacroEvent>
  nodes: Record<string, MicroNode>
  snapshots: Record<string, DeliverySnapshot>
  blobs: Record<string, BlobSnapshot>
}

export interface TaskInput {
  title: string
  description: string
}

export interface Proposal {
  subTasks: TaskInput[]
  synthesisTask?: TaskInput
}
