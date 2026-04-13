import {
  BedrockRuntimeClient,
  InvokeModelWithResponseStreamCommand,
} from '@aws-sdk/client-bedrock-runtime'
import {
  fromTemporaryCredentials,
  fromNodeProviderChain,
} from '@aws-sdk/credential-providers'
import Anthropic from '@anthropic-ai/sdk'
import type { Logger } from 'pino'

// ── Configurable model IDs ────────────────────────────────────────────────────
const BEDROCK_MODEL = process.env.BEDROCK_MODEL_ID ?? 'anthropic.claude-3-5-sonnet-20241022-v2:0'
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL_ID ?? 'claude-3-5-sonnet-20241022'
const GEMINI_MODEL = process.env.GEMINI_MODEL_ID ?? 'gemini-2.0-flash'
const OPENAI_MODEL = process.env.OPENAI_MODEL_ID ?? 'gpt-4o'
const BEDROCK_REGION = process.env.AWS_REGION ?? 'us-east-1'

// ── Provider timeouts (ms) ────────────────────────────────────────────────────
const PROVIDER_TIMEOUTS: Record<string, number> = {
  bedrock: 60_000,
  anthropic: 45_000,
  gemini: 40_000,
  openai: 40_000,
}

// ── Exponential backoff ───────────────────────────────────────────────────────
const BACKOFF_MS = [100, 200, 400]

async function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function getBedrockCredentialProvider() {
  const roleArn = process.env.AWS_ROLE_ARN
  const sessionName = process.env.AWS_ROLE_SESSION_NAME ?? 'forge-bedrock-session'
  if (roleArn) {
    return fromTemporaryCredentials({
      params: { RoleArn: roleArn, RoleSessionName: sessionName, DurationSeconds: 3600 },
      masterCredentials: fromNodeProviderChain(),
    })
  }
  return fromNodeProviderChain()
}

export interface AIStreamChunk {
  type: 'text' | 'done' | 'error'
  text?: string
  error?: string
  usage?: { inputTokens: number; outputTokens: number }
  provider?: string
  costUsd?: number
}

export interface AIMessage {
  role: 'user' | 'assistant'
  content: string
}

// ── Provider cost per 1K tokens (input / output) in USD ──────────────────────
const PROVIDER_COST: Record<string, { input: number; output: number }> = {
  bedrock:   { input: 0.003,   output: 0.015 },
  anthropic: { input: 0.003,   output: 0.015 },
  gemini:    { input: 0.00015, output: 0.0006 },
  openai:    { input: 0.005,   output: 0.015 },
}

function calcCost(provider: string, inputTokens: number, outputTokens: number): number {
  const rates = PROVIDER_COST[provider] ?? { input: 0, output: 0 }
  return (inputTokens / 1000) * rates.input + (outputTokens / 1000) * rates.output
}

// ── Provider stream generators ────────────────────────────────────────────────

async function* streamBedrock(
  messages: AIMessage[],
  systemPrompt: string,
  maxTokens: number,
  signal: AbortSignal,
  logger?: Logger,
): AsyncGenerator<AIStreamChunk> {
  const client = new BedrockRuntimeClient({
    region: BEDROCK_REGION,
    credentials: getBedrockCredentialProvider(),
    requestHandler: { requestTimeout: PROVIDER_TIMEOUTS.bedrock } as any,
  })
  const body = JSON.stringify({
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: maxTokens,
    system: systemPrompt,
    messages,
  })
  const cmd = new InvokeModelWithResponseStreamCommand({
    modelId: BEDROCK_MODEL,
    contentType: 'application/json',
    accept: 'application/json',
    body: new TextEncoder().encode(body),
  })
  const response = await client.send(cmd, { abortSignal: signal })
  if (!response.body) return

  let inputTokens = 0, outputTokens = 0

  for await (const event of response.body) {
    if (signal.aborted) break
    if (event.chunk?.bytes) {
      const decoded = JSON.parse(new TextDecoder().decode(event.chunk.bytes))
      if (decoded.type === 'content_block_delta' && decoded.delta?.type === 'text_delta') {
        yield { type: 'text', text: decoded.delta.text }
      } else if (decoded.type === 'message_start' && decoded.message?.usage) {
        inputTokens = decoded.message.usage.input_tokens ?? 0
      } else if (decoded.type === 'message_delta' && decoded.usage) {
        outputTokens = decoded.usage.output_tokens ?? 0
      } else if (decoded.type === 'message_stop') {
        const costUsd = calcCost('bedrock', inputTokens, outputTokens)
        yield { type: 'done', usage: { inputTokens, outputTokens }, provider: 'bedrock', costUsd }
        return
      }
    }
  }
  const costUsd = calcCost('bedrock', inputTokens, outputTokens)
  yield { type: 'done', usage: { inputTokens, outputTokens }, provider: 'bedrock', costUsd }
}

async function* streamAnthropic(
  messages: AIMessage[],
  systemPrompt: string,
  maxTokens: number,
  signal: AbortSignal,
  logger?: Logger,
): AsyncGenerator<AIStreamChunk> {
  const client = new Anthropic({
    apiKey: process.env.ANTHROPIC_API_KEY,
    timeout: PROVIDER_TIMEOUTS.anthropic,
  })
  const stream = client.messages.stream({
    model: ANTHROPIC_MODEL,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages,
  }, { signal })

  for await (const event of stream) {
    if (signal.aborted) break
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      yield { type: 'text', text: event.delta.text }
    } else if (event.type === 'message_stop') {
      const finalMsg = await stream.finalMessage()
      const inputTokens = finalMsg.usage.input_tokens
      const outputTokens = finalMsg.usage.output_tokens
      yield {
        type: 'done',
        usage: { inputTokens, outputTokens },
        provider: 'anthropic',
        costUsd: calcCost('anthropic', inputTokens, outputTokens),
      }
      return
    }
  }
}

async function* streamGemini(
  messages: AIMessage[],
  systemPrompt: string,
  maxTokens: number,
  signal: AbortSignal,
  logger?: Logger,
): AsyncGenerator<AIStreamChunk> {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new Error('GEMINI_API_KEY not set')

  const body = {
    model: GEMINI_MODEL,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages,
    stream: true,
  }

  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    },
  )

  if (!response.ok || !response.body) throw new Error(`Gemini error: ${response.status}`)

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done || signal.aborted) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue
      const data = line.slice(6).trim()
      if (data === '[DONE]') {
        yield { type: 'done', provider: 'gemini' }
        return
      }
      try {
        const parsed = JSON.parse(data)
        const text = parsed.choices?.[0]?.delta?.content
        if (text) yield { type: 'text', text }
      } catch {}
    }
  }
  yield { type: 'done', provider: 'gemini' }
}

async function* streamOpenAI(
  messages: AIMessage[],
  systemPrompt: string,
  maxTokens: number,
  signal: AbortSignal,
  logger?: Logger,
): AsyncGenerator<AIStreamChunk> {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new Error('OPENAI_API_KEY not set')

  const chatMessages = [{ role: 'system' as const, content: systemPrompt }, ...messages]
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: OPENAI_MODEL, max_tokens: maxTokens, messages: chatMessages, stream: true }),
    signal,
  })

  if (!response.ok || !response.body) throw new Error(`OpenAI error: ${response.status}`)

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done || signal.aborted) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue
      const data = line.slice(6).trim()
      if (data === '[DONE]') { yield { type: 'done', provider: 'openai' }; return }
      try {
        const parsed = JSON.parse(data)
        const text = parsed.choices?.[0]?.delta?.content
        if (text) yield { type: 'text', text }
      } catch {}
    }
  }
  yield { type: 'done', provider: 'openai' }
}

const PROVIDERS = ['bedrock', 'anthropic', 'gemini', 'openai'] as const
type Provider = typeof PROVIDERS[number]

const PROVIDER_STREAM: Record<Provider, (...args: any[]) => AsyncGenerator<AIStreamChunk>> = {
  bedrock: streamBedrock,
  anthropic: streamAnthropic,
  gemini: streamGemini,
  openai: streamOpenAI,
}

export async function* streamAIResponse(
  messages: AIMessage[],
  systemPrompt: string,
  options?: { maxTokens?: number; signal?: AbortSignal; logger?: Logger },
): AsyncGenerator<AIStreamChunk> {
  const maxTokens = options?.maxTokens ?? 8192
  const parentSignal = options?.signal
  const logger = options?.logger

  for (const provider of PROVIDERS) {
    if (parentSignal?.aborted) {
      yield { type: 'error', error: 'Request cancelled' }
      return
    }

    // Per-provider timeout combined with parent signal
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), PROVIDER_TIMEOUTS[provider])
    if (parentSignal) {
      parentSignal.addEventListener('abort', () => controller.abort(), { once: true })
    }
    const signal = controller.signal

    let attempt = 0
    let succeeded = false

    while (attempt <= BACKOFF_MS.length) {
      try {
        if (attempt > 0) {
          logger?.warn({ msg: `[AI] Retrying ${provider} (attempt ${attempt})` })
          await delay(BACKOFF_MS[attempt - 1])
        }

        logger?.info({ msg: `[AI] Trying provider: ${provider}`, model: BEDROCK_MODEL })

        const gen = PROVIDER_STREAM[provider](messages, systemPrompt, maxTokens, signal, logger)

        for await (const chunk of gen) {
          if (parentSignal?.aborted) {
            clearTimeout(timeout)
            yield { type: 'error', error: 'Request cancelled' }
            return
          }
          yield chunk
        }

        logger?.info({ msg: `[AI] Provider ${provider} succeeded` })
        succeeded = true
        clearTimeout(timeout)
        return
      } catch (err: any) {
        attempt++
        if (signal.aborted || attempt > BACKOFF_MS.length) {
          logger?.warn({ msg: `[AI] Provider ${provider} failed permanently`, error: err.message })
          clearTimeout(timeout)
          break
        }
        logger?.warn({ msg: `[AI] Provider ${provider} failed, will retry`, error: err.message, attempt })
      }
    }

    clearTimeout(timeout)
    if (!succeeded && provider !== 'openai') {
      logger?.warn({ msg: `[AI] Falling through to next provider after ${provider}` })
    }
  }

  yield { type: 'error', error: 'All AI providers failed. Please try again.' }
}
