import { createDeepSeek } from '@ai-sdk/deepseek'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { streamText, tool, type ModelMessage } from 'ai'
import { proposalSchema, squashInstruction } from './prompts'
import { supportsImageInput, type TurnParams, type TurnRunner } from './turn-runner'

const browserFetch: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers)
  // Google only accepts the API and content-type headers in browser preflight.
  headers.delete('x-vercel-ai-sdk-user-agent')
  headers.delete('user-agent')
  return fetch(input, { ...init, headers })
}

function resolveModel(params: TurnParams) {
  const { modelId, provider } = params.modelConfig
  if (!params.apiKey?.trim()) throw new Error('请在模型设置中填写 API Key。')
  const options = { apiKey: params.apiKey.trim(), fetch: browserFetch }
  switch (provider) {
    case 'deepseek': return createDeepSeek(options)(modelId)
    case 'google': return createGoogleGenerativeAI(options)(modelId)
    case 'openai': return createOpenAI(options).chat(modelId)
    default: throw new Error('请选择在线模型。')
  }
}

function modelMessages(params: TurnParams): ModelMessage[] {
  return params.compiledMessages.filter(message => message.role !== 'system').map(message => {
    const { role, content, images } = message
    if (role !== 'user' || !images?.length || !supportsImageInput(params.modelConfig)) return { role, content }
    return {
      role,
      content: [
        { type: 'text', text: content },
        ...images.map(image => ({ type: 'image' as const, image: new Uint8Array(image.data), mediaType: image.mimeType })),
      ],
    }
  })
}

async function runOnline(params: TurnParams) {
  const proposalTool = params.tools?.proposeSubEvents
  const result = streamText({
    model: resolveModel(params),
    system: params.compiledMessages[0]?.role === 'system' ? params.compiledMessages[0].content : undefined,
    messages: modelMessages(params),
    temperature: params.modelConfig.temperature,
    maxOutputTokens: params.modelConfig.maxTokens,
    abortSignal: params.signal,
    maxRetries: 0,
    ...(proposalTool && {
      tools: { propose_sub_events: tool({ description: '建议并行待办及其汇聚任务，等待用户确认。', inputSchema: proposalSchema }) },
      toolChoice: params.modelConfig.provider === 'deepseek' ? 'auto' : proposalTool,
    }),
  })
  let hadProposal = false
  for await (const part of result.fullStream) {
    if (part.type === 'text-delta') params.onContentDelta(part.text)
    if (part.type === 'reasoning-delta') params.onReasoningDelta(part.text)
    if (part.type === 'tool-call' && !part.invalid) {
      const proposal = proposalSchema.parse(part.input)
      params.onToolStepUpdate({ stepId: part.toolCallId, toolName: part.toolName, args: proposal, status: 'success' })
      hadProposal = true
    }
    if (part.type === 'error') throw part.error
    if (part.type === 'finish' && (part.finishReason === 'error' || part.finishReason === 'content-filter')) {
      throw new Error('模型提前终止了本轮回答。')
    }
  }
  params.signal.throwIfAborted()
  if (proposalTool === 'required' && !hadProposal) throw new Error('模型未返回待办结构。可重试或切换模型。')
}

async function runDemo(params: TurnParams) {
  const last = params.compiledMessages.at(-1)?.content ?? ''
  if (params.tools?.proposeSubEvents === 'required') {
    params.onToolStepUpdate({
      stepId: crypto.randomUUID(), toolName: 'propose_sub_events', status: 'success', args: {
        subTasks: [
          { title: '核对实验基线', description: '复核数据划分、指标口径和基线配置，整理可对照的记录。' },
          { title: '排查误差来源', description: '按样本和条件拆分误差，定位最可能影响结论的因素。' },
          { title: '设计最小验证实验', description: '明确单一变量、对照组与可接受的判定阈值。' },
        ],
        synthesisTask: { title: '汇总证据与后续计划', description: '引用三个已完成待办的交付，整理共识、分歧和下一步。' },
      },
    })
  }
  const isSummary = params.compiledMessages[0]?.content === squashInstruction
  const isSynthesis = last.includes('<context_ref') || last.includes('<event_summary')
  const text = isSummary
    ? '**本事件增量结论（演示草稿）**\n\n先统一样本范围、指标和重复次数，再比较结果。优先用单变量对照验证最可能的误差来源。实验数据和判定阈值有待补充。'
    : isSynthesis
      ? '## 汇聚记录（演示）\n\n汇总证据时，先确认各事件使用的样本和指标定义一致。能够相互印证的结论可以合并，并注明适用范围。对于证据不足的分歧，可以据此设计下一轮对照实验。'
      : '## 研究路径（演示）\n\n建议先核对数据集、评估口径和实验配置，确认基线具备可比性。接着把总体指标按样本或条件拆开，找出变化最大的地方，再用单变量对照验证最可能的原因。'
  if (!isSummary) params.onReasoningDelta('本地演示记录了准备基线、误差和验证三个分析方向。')
  for (const chunk of text.match(/.{1,9}|\n/gu) ?? []) {
    await new Promise(resolve => setTimeout(resolve, 24))
    params.signal.throwIfAborted()
    params.onContentDelta(chunk)
  }
}

export const turnRunner: TurnRunner = {
  run(params) {
    return params.modelConfig.provider === 'demo' ? runDemo(params) : runOnline(params)
  },
}
