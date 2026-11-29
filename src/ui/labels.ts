import type { EventStatus, ModelConfigSnapshot } from '../domain/schema'

export const statusLabels: Record<EventStatus, string> = {
  todo: '待开始', in_progress: '进行中', done: '已交付', locked: '已锁定', isolated: '已隔离',
}

export const modelNames: Record<ModelConfigSnapshot['provider'], string> = {
  demo: '本地演示', deepseek: 'DeepSeek', google: 'Gemini', openai: 'OpenAI',
}

export const defaultModels: Record<ModelConfigSnapshot['provider'], string> = {
  demo: 'branchlab-demo', deepseek: 'deepseek-flash', google: 'gemini-2.5-flash', openai: 'gpt-4.1-mini',
}
