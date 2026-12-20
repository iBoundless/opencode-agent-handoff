// CLI agents the plugin can launch, and how each takes an initial interactive prompt.

export interface AgentSpec {
  id: string
  title: string
  /** Executable looked up in PATH of a login shell on the machine that hosts the session. */
  bin: string
  /** Arguments that start an interactive session seeded with `prompt`. */
  args(prompt: string): string[]
}

export const BUILTIN_AGENTS: AgentSpec[] = [
  { id: "claude", title: "Claude Code", bin: "claude", args: (p) => (p ? [p] : []) },
  { id: "codex", title: "Codex", bin: "codex", args: (p) => (p ? [p] : []) },
  { id: "agy", title: "Antigravity (agy)", bin: "agy", args: (p) => (p ? ["-i", p] : []) },
  { id: "gemini", title: "Gemini CLI", bin: "gemini", args: (p) => (p ? ["-i", p] : []) },
  { id: "qwen", title: "Qwen Code", bin: "qwen", args: (p) => (p ? ["-i", p] : []) },
  { id: "aider", title: "Aider", bin: "aider", args: (p) => (p ? ["--message", p] : []) },
]

/** User-defined agents from plugin options: { agents: [{ id, title, bin, promptFlag? }] }. */
export function agentsFromOptions(options: unknown): AgentSpec[] {
  const list = (options as { agents?: unknown } | undefined)?.agents
  if (!Array.isArray(list)) return BUILTIN_AGENTS
  const custom = list.flatMap((raw): AgentSpec[] => {
    const a = raw as { id?: unknown; title?: unknown; bin?: unknown; promptFlag?: unknown }
    if (typeof a?.id !== "string" || typeof a.bin !== "string") return []
    const flag = typeof a.promptFlag === "string" && a.promptFlag ? a.promptFlag : undefined
    return [
      {
        id: a.id,
        title: typeof a.title === "string" ? a.title : a.id,
        bin: a.bin,
        args: (p) => (p ? (flag ? [flag, p] : [p]) : []),
      },
    ]
  })
  const byId = new Map(BUILTIN_AGENTS.map((a) => [a.id, a]))
  custom.forEach((a) => byId.set(a.id, a))
  return [...byId.values()]
}

/**
 * Shell wrapper run in the terminal: reports a missing binary instead of failing silently,
 * and leaves an interactive shell after the agent exits so the tab stays usable.
 * Positional args: $1 = binary, rest = agent arguments (passed verbatim, never re-parsed).
 */
export const LAUNCH_SCRIPT = [
  'bin="$1"; shift',
  'if ! command -v "$bin" >/dev/null 2>&1; then',
  '  printf "\\n[agent-handoff] «%s» не найден в PATH на машине %s.\\n\\n" "$bin" "$(hostname)"',
  "else",
  '  "$bin" "$@"',
  "fi",
  'exec "${SHELL:-/bin/bash}" -l',
].join("\n")

export function launchArgs(agent: AgentSpec, prompt: string): string[] {
  return ["-lc", LAUNCH_SCRIPT, "agent-handoff", agent.bin, ...agent.args(prompt)]
}

const SAFE_BIN = /^[a-zA-Z0-9._-]+$/

export function detectCommand(bins: ReadonlyArray<string>, isWindows: boolean): string {
  const safe = [...new Set(bins)].filter((b) => SAFE_BIN.test(b))
  if (safe.length === 0) return ""
  if (isWindows) {
    const list = safe.map((b) => `'${b}'`).join(",")
    return `powershell -NoProfile -Command "foreach ($b in @(${list})) { if (Get-Command $b -ErrorAction SilentlyContinue) { Write-Output $b } }"`
  }
  return `bash -lc 'for b in ${safe.join(" ")}; do command -v "$b" >/dev/null 2>&1 && printf "%s\\n" "$b"; done; true'`
}

export function parseDetectedBins(output: string): Set<string> {
  return new Set(
    output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => SAFE_BIN.test(line)),
  )
}

export function filterInstalledAgents(agents: ReadonlyArray<AgentSpec>, installed: ReadonlySet<string>): AgentSpec[] {
  return agents.filter((a) => installed.has(a.bin))
}
