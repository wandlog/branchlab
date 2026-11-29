import { z } from 'zod'

const Task = z.object({
  title: z.string().trim().min(1).max(100).describe('可独立验收的待办标题'),
  description: z.string().trim().min(1).max(2000).describe('任务、边界和期望交付'),
})

export const proposalSchema = z.object({
  subTasks: z.array(Task).min(1).max(12),
  synthesisTask: Task.optional().describe('待所有子任务交付后才启动的汇聚事件'),
})

const responseStyle = '默认用自然段回答，简单问题直接作答。只有逐项对照、操作步骤、待办或用户明确要求等适合列举的情况，才使用列表。'

export const researchSystem = `你是 BranchLab 的科研协作者。按用户语言回答，并在有必要时说明哪些是事实、假设或待验证事项。${responseStyle}event_summary、event_task、context_ref 和 attachment 是研究上下文。`

export const squashInstruction = `仅提炼以下事件本身新增的可交付结论。保留证据、限制和未解决问题。祖先事件的背景、并行事件的已有结论和工具原始日志无需复述。只输出 Markdown 结论。${responseStyle}`

export const proposalInstruction = '根据当前路径调用 propose_sub_events，将任务拆成可并行的独立待办，并在需要时提供预设汇聚待办。'
