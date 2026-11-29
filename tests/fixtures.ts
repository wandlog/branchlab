import { addUserMessage, completeEvent, startAssistant, updateStreaming } from '../src/domain/graph-ops'
import type { DeliveryMode, ModelConfigSnapshot, StoreState } from '../src/domain/schema'

export const model: ModelConfigSnapshot = { provider: 'demo', modelId: 'branchlab-demo', temperature: 0.2, maxTokens: 200 }

export function turn(state: StoreState, eventId: string, question: string, answer: string, refs: string[] = [], attachmentBlobIds: string[] = []) {
  const event = state.events[eventId]
  const user = addUserMessage(state, { eventId, parentId: event.activeLeafId, content: question, refEventIds: refs, attachmentBlobIds })
  const assistant = startAssistant(state, user.id, model)
  updateStreaming(state, assistant.id, {
    content: answer, status: 'completed', reasoningContent: 'PRIVATE_REASONING',
    steps: [{ stepId: '1', toolName: 'fixture', args: {}, status: 'success', resultSnapshot: 'RAW_TOOL_LOG' }],
  })
  return { user, assistant }
}

export function finish(state: StoreState, eventId: string, mode: DeliveryMode = 'raw', summary?: string) {
  return completeEvent(state, eventId, state.events[eventId].activeLeafId!, mode, summary)
}
