import { test } from "node:test"
import assert from "node:assert/strict"
import { buildHandoffPrompt, LIMITS } from "../gui/context.ts"
import {
  agentsFromOptions,
  BUILTIN_AGENTS,
  detectCommand,
  filterInstalledAgents,
  launchArgs,
  parseDetectedBins,
} from "../gui/agents.ts"
import { spawnSync } from "node:child_process"

const base = { sessionID: "ses_test", title: "Demo", directory: "/srv/p" }

test("includes first request, follow-ups, last answer and files", () => {
  const prompt = buildHandoffPrompt({
    ...base,
    messages: [
      { type: "user", text: "Сделай плагин" },
      { type: "assistant", content: [{ type: "text", text: "Вариант A или B?" }] },
      { type: "user", text: "Вариант A" },
      {
        type: "assistant",
        content: [{ type: "reasoning", text: "hidden" }, { type: "text", text: "Готово, A сделан" }],
        snapshot: { files: ["src/a.ts", "src/b.ts"] },
      },
      { type: "idle" },
    ],
  })
  assert.match(prompt, /ses_test/)
  assert.match(prompt, /## Исходная задача\nСделай плагин/)
  assert.match(prompt, /1\. Вариант A/)
  assert.match(prompt, /Готово, A сделан/)
  assert.doesNotMatch(prompt, /hidden/)
  assert.match(prompt, /- src\/a\.ts\n- src\/b\.ts/)
})

test("uses the latest compaction summary instead of early history", () => {
  const prompt = buildHandoffPrompt({
    ...base,
    messages: [
      { type: "user", text: "старый запрос" },
      { type: "compaction", status: "completed", summary: "СВОДКА" },
      { type: "user", text: "новый запрос" },
    ],
  })
  assert.match(prompt, /СВОДКА/)
  assert.match(prompt, /новый запрос/)
  assert.doesNotMatch(prompt, /старый запрос/)
})

test("stays under the argv-safe limit", () => {
  const big = "x".repeat(200_000)
  const prompt = buildHandoffPrompt({ ...base, messages: Array.from({ length: 30 }, () => ({ type: "user", text: big })) })
  assert.ok(prompt.length <= LIMITS.total + 20)
})

test("custom agents override and extend builtins", () => {
  const agents = agentsFromOptions({ agents: [{ id: "aider", bin: "aider", promptFlag: "--message" }, { id: "codex", bin: "codex2" }] })
  assert.equal(agents.find((a) => a.id === "codex")!.bin, "codex2")
  assert.deepEqual(agents.find((a) => a.id === "aider")!.args("hi"), ["--message", "hi"])
})

test("launch script passes the prompt verbatim and reports a missing binary", () => {
  const tricky = `a "quoted" $HOME \`x\` 'y'\nline2`
  const echo = { ...BUILTIN_AGENTS[0], bin: "printf", args: (p: string) => ["%s", p] }
  const args = launchArgs(echo, tricky)
  // Replace the trailing interactive shell with a no-op for the test.
  args[1] = args[1].replace(/exec .*$/, "true")
  const ok = spawnSync("/bin/bash", args, { encoding: "utf8" })
  assert.equal(ok.stdout, tricky)

  const missing = launchArgs({ ...echo, bin: "definitely-not-installed-xyz" }, "p")
  missing[1] = missing[1].replace(/exec .*$/, "true")
  const res = spawnSync("/bin/bash", missing, { encoding: "utf8" })
  assert.match(res.stdout, /definitely-not-installed-xyz.*не найден/)
})

test("detectCommand finds installed binaries and filters agents", () => {
  const cmd = detectCommand(["sh", "definitely-not-installed-xyz", "bad;rm -rf /"], false)
  assert.doesNotMatch(cmd, /rm -rf/)
  const run = spawnSync("/bin/sh", ["-c", cmd], { encoding: "utf8" })
  assert.equal(run.status, 0)
  const bins = parseDetectedBins(run.stdout)
  assert.ok(bins.has("sh"))
  assert.ok(!bins.has("definitely-not-installed-xyz"))

  const filtered = filterInstalledAgents(BUILTIN_AGENTS, new Set(["claude", "agy"]))
  assert.deepEqual(
    filtered.map((a) => a.id),
    ["claude", "agy"],
  )

  const winCmd = detectCommand(["claude", "codex"], true)
  assert.match(winCmd, /powershell/i)
  assert.match(winCmd, /Get-Command/)
})
