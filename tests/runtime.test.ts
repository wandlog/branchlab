import { afterEach, describe, expect, it, vi } from 'vitest'
import { turnRunner } from '../src/runtime/ai-client'
import type { TurnParams } from '../src/runtime/turn-runner'

const proposal = {
  subTasks: [{ title: '核对样本', description: '逐个检查标注与来源。' }],
  synthesisTask: { title: '提交核对结果', description: '归纳差异。' },
}

function eventStream(...events: (object | string)[]) {
  return new Response(events.map(event => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

function params(provider: TurnParams['modelConfig']['provider'], modelId: string): TurnParams {
  return {
    modelConfig: { provider, modelId },
    apiKey: 'test-only',
    compiledMessages: [{ role: 'system', content: '仅供测试' }, { role: 'user', content: '研究问题' }],
    signal: new AbortController().signal,
    onContentDelta: vi.fn(), onReasoningDelta: vi.fn(), onToolStepUpdate: vi.fn(),
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('provider turn runner', () => {
  it('streams DeepSeek reasoning separately from final text', async () => {
    const fetcher = vi.fn(async (_input: unknown, _init: RequestInit) => eventStream(
      { choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: '推理' } }] },
      { choices: [{ index: 0, delta: { content: '答案' }, finish_reason: 'stop' }] },
      '[DONE]',
    ))
    vi.stubGlobal('fetch', fetcher)
    const turn = params('deepseek', 'deepseek-flash')
    await turnRunner.run(turn)
    expect(turn.onReasoningDelta).toHaveBeenCalledWith('推理')
    expect(turn.onContentDelta).toHaveBeenCalledWith('答案')
    const [requestUrl, init] = fetcher.mock.calls[0]
    expect(requestUrl).toBe('https://api.deepseek.com/chat/completions')
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer test-only')
    expect(JSON.parse(init.body as string).messages.map((message: { role: string }) => message.role)).toEqual(['system', 'user'])
  })

  it('accepts a validated Gemini tool draft and only sends the supported browser headers', async () => {
    const fetcher = vi.fn(async (_input: unknown, _init: RequestInit) => eventStream({
      candidates: [{
        index: 0, content: { role: 'model', parts: [{ functionCall: { name: 'propose_sub_events', args: proposal } }] },
        finishReason: 'STOP',
      }],
    }))
    vi.stubGlobal('fetch', fetcher)
    const turn = { ...params('google', 'gemini-2.5-flash'), tools: { proposeSubEvents: 'required' as const } }
    await turnRunner.run(turn)
    expect(turn.onToolStepUpdate).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'propose_sub_events', args: proposal, status: 'success',
    }))
    const [requestUrl, init] = fetcher.mock.calls[0]
    expect(String(requestUrl)).toContain('generativelanguage.googleapis.com')
    expect([...new Headers(init.headers).keys()].sort()).toEqual(['content-type', 'x-goog-api-key'])
    expect(JSON.parse(init.body as string).tools[0].functionDeclarations[0].name).toBe('propose_sub_events')
  })

  it('propagates provider errors and honors cancellation', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'unavailable' } }), {
      status: 503, headers: { 'Content-Type': 'application/json' },
    })))
    await expect(turnRunner.run(params('openai', 'gpt-4.1-mini'))).rejects.toThrow('unavailable')
    const controller = new AbortController()
    const turn = { ...params('demo', 'branchlab-demo'), signal: controller.signal }
    const run = turnRunner.run(turn)
    controller.abort()
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
    expect(turn.onContentDelta).not.toHaveBeenCalled()
  })
})
