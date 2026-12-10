import { createSignal, Show } from "solid-js"
import { Command, Plugin } from "@opencode/plugin/gui"
import {
  agentsFromOptions,
  detectCommand,
  filterInstalledAgents,
  launchArgs,
  parseDetectedBins,
  type AgentSpec,
} from "./agents"
import { buildHandoffPrompt, type HandoffMessage } from "./context"

const ru = {
  "command.title": "Передать сессию CLI-агенту",
  "command.description": "Открыть Claude Code, Codex или другой CLI-агент во вкладке терминала с контекстом сессии",
  "command.group": "Сессия",
  "pick.title": "Какому агенту передать сессию?",
  "pick.detecting": "Ищу установленных CLI-агентов…",
  "pick.noneFound": "Установленные CLI-агенты не найдены, показываю полный список",
  "preview.title": "Передача сессии: {agent}",
  "preview.description": "Этот текст агент получит первым сообщением. Его можно отредактировать.",
  "preview.loading": "Собираю контекст сессии…",
  "preview.chars": "{count} символов",
  "preview.launch": "Запустить",
  "preview.empty": "Без контекста",
  "preview.cancel": "Отмена",
  "error.noSession": "Откройте сессию, чтобы передать её агенту",
  "error.context": "Не удалось прочитать сессию",
  "error.launch": "Не удалось открыть терминал",
  "launched": "{agent} запущен во вкладке терминала «{title}»",
  "launched.show": "Показать терминал",
}

const en: typeof ru = {
  "command.title": "Hand off session to CLI agent",
  "command.description": "Open Claude Code, Codex or another CLI agent in a terminal tab with the session context",
  "command.group": "Session",
  "pick.title": "Which agent should take over?",
  "pick.detecting": "Detecting installed CLI agents…",
  "pick.noneFound": "No installed CLI agents found, showing full list",
  "preview.title": "Hand off to {agent}",
  "preview.description": "The agent receives this text as its first message. You can edit it.",
  "preview.loading": "Collecting session context…",
  "preview.chars": "{count} characters",
  "preview.launch": "Launch",
  "preview.empty": "Without context",
  "preview.cancel": "Cancel",
  "error.noSession": "Open a session to hand it off",
  "error.context": "Could not read the session",
  "error.launch": "Could not open a terminal",
  "launched": "{agent} started in terminal tab “{title}”",
  "launched.show": "Show terminal",
}

const MAX_PAGES = 25
const DETECT_CACHE_TTL = 60_000

export default Plugin.define({
  i18n: { en, ru },
  setup(ctx) {
    const options = (ctx.options ?? {}) as { revealCommand?: unknown }
    const revealCommand = typeof options.revealCommand === "string" ? options.revealCommand : "terminal.toggle"
    const errorText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e))

    type Session = NonNullable<ReturnType<typeof ctx.sessions.current>>

    async function collectContext(session: Session): Promise<string> {
      const data = session.server.data
      if (data?.session?.message) {
        if (data.session.message.list(session.id).length === 0) {
          await data.session.message.sync(session.id).catch(() => undefined)
        }
        if (data.session.message.more(session.id)) {
          await data.session.message.loadMore(session.id, { all: true }).catch(() => undefined)
        }
      }
      let messages = (data?.session?.message?.list(session.id) ?? []) as unknown as HandoffMessage[]
      if (messages.length === 0) {
        const client = session.server.client
        const fetched: HandoffMessage[] = []
        let cursor: string | undefined
        for (let page = 0; page < MAX_PAGES; page++) {
          const res = await client.message.list(
            cursor
              ? { sessionID: session.id, limit: 200, cursor }
              : { sessionID: session.id, order: "asc", limit: 200 },
          )
          fetched.push(...(res.data as unknown as HandoffMessage[]))
          cursor = res.cursor?.next ?? undefined
          if (!cursor || res.data.length === 0) break
        }
        messages = fetched
      }
      const info =
        data?.session?.get(session.id) ??
        (await session.server.client.session.get({ sessionID: session.id }).catch(() => undefined))
      return buildHandoffPrompt({
        sessionID: session.id,
        title: (info as { title?: string } | undefined)?.title,
        directory: session.directory,
        messages,
      })
    }

    async function launch(session: Session, agent: AgentSpec, prompt: string) {
      const title = agent.title
      let ptyID: string | undefined
      let seen = false
      let onAdded: (() => void) | undefined
      const added = new Promise<void>((resolve) => {
        onAdded = resolve
      })
      const unsub = session.server.data?.on?.("persistent-pty.added", (ev: unknown) => {
        const id = (ev as { data?: { id?: string; pty?: { id?: string } } })?.data?.id ??
          (ev as { data?: { pty?: { id?: string } } })?.data?.pty?.id
        if (!ptyID || id === ptyID) {
          seen = true
          onAdded?.()
        }
      })
      try {
        const pty = await session.server.client.experimental.persistentPty.create({
          sessionID: session.id,
          title,
          cwd: session.directory,
          command: "/bin/bash",
          args: launchArgs(agent, prompt.trim()),
          env: { OPENCODE_HANDOFF_SESSION_ID: session.id },
        })
        ptyID = pty?.id
      } catch (e) {
        unsub?.()
        ctx.toast.show({ variant: "error", title: ctx.t("error.launch"), description: errorText(e) })
        return
      }
      if (!seen) {
        await Promise.race([added, new Promise((r) => setTimeout(r, 500))])
      }
      unsub?.()
      await new Promise((r) => setTimeout(r, 50))

      const tabKey = ptyID ? `terminal:${ptyID}` : undefined
      const reveal = () => {
        if (tabKey) {
          ctx.layout.open(tabKey, session, { tab: "select" })
          if (ctx.layout.state(tabKey, session) === "visible") return true
        }
        if (revealCommand && !ctx.layout.side.opened(session)) {
          return ctx.commands.run(revealCommand)
        }
        return false
      }
      const shown = reveal()
      ctx.toast.show({
        variant: "success",
        title: ctx.t("launched", { agent: agent.title, title }),
        actions: shown ? [] : [{ label: ctx.t("launched.show"), run: () => void (revealCommand && ctx.commands.run(revealCommand)) }],
      })
    }

    function openPreview(session: Session, agent: AgentSpec) {
      const ui = ctx.ui
      const [text, setText] = createSignal("")
      const [loading, setLoading] = createSignal(true)

      collectContext(session)
        .then(setText)
        .catch((e) => {
          ctx.toast.show({ variant: "error", title: ctx.t("error.context"), description: errorText(e) })
          setText("")
        })
        .finally(() => setLoading(false))

      ctx.dialogs.open((dialog) => {
        const run = (prompt: string) => {
          dialog.close()
          void launch(session, agent, prompt)
        }
        return (
          <ui.Dialog
            title={ctx.t("preview.title", { agent: agent.title })}
            description={ctx.t("preview.description")}
            size="large"
            footer={
              <div style={{ display: "flex", gap: "8px", "align-items": "center", width: "100%" }}>
                <span style={{ flex: "1", opacity: "0.6", "font-size": "12px" }}>
                  {ctx.t("preview.chars", { count: text().length })}
                </span>
                <ui.Button variant="ghost" onClick={dialog.close}>
                  {ctx.t("preview.cancel")}
                </ui.Button>
                <ui.Button variant="neutral" onClick={() => run("")}>
                  {ctx.t("preview.empty")}
                </ui.Button>
                <ui.Button variant="contrast" icon="terminal" disabled={loading()} onClick={() => run(text())}>
                  {ctx.t("preview.launch")}
                </ui.Button>
              </div>
            }
          >
            <Show
              when={!loading()}
              fallback={
                <div style={{ display: "flex", gap: "8px", "align-items": "center", padding: "24px 0" }}>
                  <ui.Loader /> {ctx.t("preview.loading")}
                </div>
              }
            >
              <textarea
                value={text()}
                onInput={(e) => setText(e.currentTarget.value)}
                spellcheck={false}
                style={{
                  width: "100%",
                  height: "min(60vh, 520px)",
                  resize: "vertical",
                  "box-sizing": "border-box",
                  padding: "10px",
                  "font-family": ctx.appearance.font("mono"),
                  "font-size": "12px",
                  "line-height": "1.45",
                  color: "inherit",
                  background: "transparent",
                  border: "1px solid color-mix(in srgb, currentColor 20%, transparent)",
                  "border-radius": "6px",
                }}
              />
            </Show>
          </ui.Dialog>
        )
      })
    }

    const detectCache = new Map<string, { at: number; bins: Set<string> }>()

    async function detectInstalledBins(
      session: Session,
      agents: ReadonlyArray<AgentSpec>,
    ): Promise<Set<string> | undefined> {
      const cacheKey = session.server.id
      const cached = detectCache.get(cacheKey)
      if (cached && Date.now() - cached.at < DETECT_CACHE_TTL) return cached.bins

      const bins = [...new Set(agents.map((a) => a.bin))]
      const isWindows = /^[A-Za-z]:[\\/]/.test(session.directory)
      const command = detectCommand(bins, isWindows)
      if (!command) return undefined

      const probing = ctx.toast.show({ variant: "loading", title: ctx.t("pick.detecting"), persistent: true })
      const client = session.server.client
      const location = { directory: session.directory }
      let shellID: string | undefined
      try {
        const created = await client.shell.create({ location, command, cwd: session.directory, timeout: 4000 })
        shellID = created.data.id
        const deadline = Date.now() + 4000
        let status = created.data.status
        while (status === "running" && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 60))
          const cur = await client.shell.get({ id: shellID, location })
          status = cur.data.status
        }
        if (status === "running") return undefined
        const out = await client.shell.output({ id: shellID, location })
        const found = parseDetectedBins(out.data.output)
        detectCache.set(cacheKey, { at: Date.now(), bins: found })
        return found
      } catch {
        return undefined
      } finally {
        probing.dismiss()
        if (shellID) void client.shell.remove({ id: shellID, location }).catch(() => undefined)
      }
    }

    async function handoff() {
      const session = ctx.sessions.current()
      if (!session) {
        ctx.toast.show({ variant: "error", title: ctx.t("error.noSession") })
        return
      }
      const allAgents = agentsFromOptions(ctx.options)
      const installed = await detectInstalledBins(session, allAgents)
      let agents = installed ? filterInstalledAgents(allAgents, installed) : allAgents
      if (installed && agents.length === 0) {
        ctx.toast.show({ title: ctx.t("pick.noneFound") })
        agents = allAgents
      }
      const id = await ctx.dialogs.select({
        title: ctx.t("pick.title"),
        options: agents.map((a) => ({ title: a.title, description: a.bin, value: a.id })),
      })
      const agent = agents.find((a) => a.id === id)
      if (agent) openPreview(session, agent)
    }

    ctx.add(
      Command,
      (): Command => ({
        id: "handoff",
        title: ctx.t("command.title"),
        description: ctx.t("command.description"),
        group: ctx.t("command.group"),
        keywords: "handoff claude codex agy antigravity gemini cli agent terminal агент терминал передать",
        section: "session",
        slash: { name: "handoff" },
        run: () => void handoff(),
      }),
    )
  },
})
