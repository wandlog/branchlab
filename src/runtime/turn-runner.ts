import type { ApiMessage } from '../domain/context-compiler'
import type { ModelConfigSnapshot, ToolStep } from '../domain/schema'

export interface ToolRegistry {
  proposeSubEvents?: 'auto' | 'required'
}

export function supportsImageInput(config: ModelConfigSnapshot) {
  return config.provider === 'google' || config.provider === 'openai' ||
    (config.provider === 'deepseek' && ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'].includes(config.modelId))
}

export interface TurnParams {
  compiledMessages: ApiMessage[]
  modelConfig: ModelConfigSnapshot
  apiKey?: string
  tools?: ToolRegistry
  onReasoningDelta: (delta: string) => void
  onContentDelta: (delta: string) => void
  onToolStepUpdate: (step: ToolStep) => void
  onApprovalRequired?: (step: ToolStep) => Promise<boolean>
  signal: AbortSignal
}

export interface TurnRunner {
  run(params: TurnParams): Promise<void>
}
