// Builds the handoff prompt from an OpenCode session's messages.
// Pure module: no host APIs, so it can be unit-tested with plain Node.

export interface HandoffMessage {
  type: string
  text?: string
  summary?: string
  status?: string
  content?: ReadonlyArray<{ type: string; text?: string; name?: string; tool?: string }>
  snapshot?: { files?: ReadonlyArray<string> }
}

export interface HandoffInput {
  sessionID: string
  title?: string
  directory: string
  messages: ReadonlyArray<HandoffMessage>
}

export const LIMITS = {
  /** Upper bound of the prompt; one argv string on Linux may not exceed 128 KiB. */
  total: 48_000,
  userMessages: 8,
  userMessage: 2_000,
  firstRequest: 4_000,
  compaction: 12_000,
  lastAnswer: 6_000,
  files: 40,
}

const clip = (text: string, max: number) => {
  const value = text.trim()
  return value.length <= max ? value : `${value.slice(0, max).trimEnd()}\n…[обрезано]`
}

const assistantText = (message: HandoffMessage) =>
  (message.content ?? [])
    .filter((part) => part.type === "text" && part.text?.trim())
    .map((part) => part.text!.trim())
    .join("\n\n")

export function buildHandoffPrompt(input: HandoffInput): string {
  const messages = input.messages
  const users = messages.filter((m) => m.type === "user" && m.text?.trim())

  // The latest completed compaction already summarizes everything before it.
  let compactionIndex = -1
  messages.forEach((m, i) => {
    if (m.type === "compaction" && m.status === "completed" && m.summary?.trim()) compactionIndex = i
  })
  const compaction = compactionIndex >= 0 ? messages[compactionIndex].summary! : undefined
  const recent = messages.slice(compactionIndex + 1)
  const recentUsers = recent.filter((m) => m.type === "user" && m.text?.trim())

  const lastAnswer = [...messages]
    .reverse()
    .map(assistantText)
    .find((text) => text.length > 0)

  const files = [
    ...new Set(messages.flatMap((m) => (m.type === "assistant" ? (m.snapshot?.files ?? []) : []))),
  ]

  const out: string[] = []
  out.push(
    `Ты продолжаешь работу, начатую в сессии OpenCode${input.title ? ` «${input.title}»` : ""} (ID: ${input.sessionID}).`,
    `Рабочая папка: ${input.directory}`,
    `Полную историю можно получить командой: opencode session export ${input.sessionID}`,
  )

  if (compaction) {
    out.push("", "## Сводка предыдущей части сессии", clip(compaction, LIMITS.compaction))
  } else if (users[0]) {
    out.push("", "## Исходная задача", clip(users[0].text!, LIMITS.firstRequest))
  }

  const tail = (compaction ? recentUsers : users.slice(1)).slice(-LIMITS.userMessages)
  if (tail.length) {
    out.push("", "## Последующие сообщения пользователя")
    tail.forEach((m, i) => out.push(`${i + 1}. ${clip(m.text!, LIMITS.userMessage).replace(/\n/g, "\n   ")}`))
  }

  if (lastAnswer) out.push("", "## Последний ответ агента OpenCode", clip(lastAnswer, LIMITS.lastAnswer))

  if (files.length) {
    out.push("", "## Изменённые в сессии файлы")
    files.slice(0, LIMITS.files).forEach((f) => out.push(`- ${f}`))
    if (files.length > LIMITS.files) out.push(`- …и ещё ${files.length - LIMITS.files}`)
  }

  out.push(
    "",
    "## Что сделать",
    "Изучи контекст, кратко подтверди своё понимание задачи и следующего шага, затем жди указаний пользователя.",
  )

  return clip(out.join("\n"), LIMITS.total)
}
