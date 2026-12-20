import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import {
  agentsFromOptions,
  detectCommand,
  filterInstalledAgents,
  launchArgs,
  parseDetectedBins,
  type AgentSpec,
} from "./agents"
import { buildHandoffPrompt, type HandoffMessage } from "./context"

const MAX_PAGES = 25
const DETECT_CACHE_TTL = 60_000
const DETECT_TIMEOUT = 4_000

type Target = { sessionId: string; serverId: string; directory: string; title: string }
type Preview = { target: Target; agent: AgentSpec; loading: boolean }

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const errorText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e))

export default plugin.defineWindow((ctx) => {
  const sessions = ctx.GetService("Sessions")
  const server = ctx.GetService("Server")
  const terminal = ctx.GetService("Terminal")
  const toast = ctx.GetService("Toast")
  const dialog = ctx.GetService("Dialog")
  const i18n = ctx.GetService("I18n")
  const t = (key: string, args?: Record<string, any>) => i18n.T(key, args)

  const editor = ctx.CreateEditor("")
  const changed = ctx.CreateSignal()
  let preview: Preview | undefined
  let generation = 0
  const detectCache = new Map<string, { at: number; bins: Set<string> }>()

  function opts(target: Target): ServerRequestOptions {
    return { server: target.serverId, directory: target.directory }
  }

  function location(target: Target) {
    return `location[directory]=${server.EncodeUri(target.directory)}`
  }

  async function request<T>(method: HttpMethod, path: string, target: Target, body?: unknown): Promise<T> {
    const res = await server.RequestAsync<T>(method, path, body, opts(target))
    if (!res.ok) throw new Error(res.error || res.text || `HTTP ${res.status}`)
    return res.json as T
  }

  async function collectContext(target: Target): Promise<string> {
    const base = `/api/session/${server.EncodeUri(target.sessionId)}/message`
    const messages: HandoffMessage[] = []
    let cursor: string | undefined
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = cursor ? `limit=200&cursor=${server.EncodeUri(cursor)}` : "order=asc&limit=200"
      const res = await request<{ data: HandoffMessage[]; cursor?: { next?: string | null } }>(
        "GET", `${base}?${query}`, target,
      )
      messages.push(...(res.data ?? []))
      cursor = res.cursor?.next ?? undefined
      if (!cursor || !res.data?.length) break
    }
    return buildHandoffPrompt({
      sessionID: target.sessionId,
      title: target.title,
      directory: target.directory,
      messages,
    })
  }

  async function detectInstalledBins(target: Target, agents: ReadonlyArray<AgentSpec>): Promise<Set<string> | undefined> {
    const cached = detectCache.get(target.serverId)
    if (cached && Date.now() - cached.at < DETECT_CACHE_TTL) return cached.bins

    const isWindows = /^[A-Za-z]:[\\/]/.test(target.directory)
    const command = detectCommand(agents.map((a) => a.bin), isWindows)
    if (!command) return undefined

    const probing = toast.Show({ variant: "loading", title: t("pick.detecting"), persistent: true })
    const loc = location(target)
    let shellId: string | undefined
    try {
      type Info = { data: { id: string; status: string } }
      const created = await request<Info>("POST", `/api/shell?${loc}`, target, {
        command, cwd: target.directory, timeout: DETECT_TIMEOUT,
      })
      shellId = created.data.id
      const id = server.EncodeUri(shellId)
      const deadline = Date.now() + DETECT_TIMEOUT
      let status = created.data.status
      while (status === "running" && Date.now() < deadline) {
        await sleep(60)
        status = (await request<Info>("GET", `/api/shell/${id}?${loc}`, target)).data.status
      }
      if (status === "running") return undefined
      const out = await request<{ data: { output: string } }>("GET", `/api/shell/${id}/output?${loc}`, target)
      const found = parseDetectedBins(out.data.output)
      detectCache.set(target.serverId, { at: Date.now(), bins: found })
      return found
    } catch {
      return undefined
    } finally {
      probing.Dismiss()
      if (shellId) {
        void server.RequestAsync("DELETE", `/api/shell/${server.EncodeUri(shellId)}?${loc}`, undefined, opts(target))
          .catch(() => undefined)
      }
    }
  }

  async function reveal(target: Target, ptyId: string | undefined): Promise<boolean> {
    if (!ptyId) return false
    // The tab strip learns about the new terminal from a server event: wait for it briefly.
    for (let i = 0; i < 20; i++) {
      if (terminal.List(target.sessionId).some((info) => info.id === ptyId && !info.hidden)) break
      await sleep(50)
    }
    try {
      await terminal.OpenAsync(target.sessionId, false)
      terminal.Select(target.sessionId, ptyId, true)
      return true
    } catch {
      return false
    }
  }

  async function launch(target: Target, agent: AgentSpec, prompt: string) {
    let ptyId: string | undefined
    try {
      const res = await request<{ data: { id: string } }>(
        "POST", `/api/experimental/session/${server.EncodeUri(target.sessionId)}/terminal`, target,
        {
          title: agent.title,
          cwd: target.directory,
          command: "/bin/bash",
          args: launchArgs(agent, prompt.trim()),
          env: { OPENCODE_HANDOFF_SESSION_ID: target.sessionId },
        },
      )
      ptyId = res.data?.id
    } catch (e) {
      toast.Error(t("error.launch"), errorText(e))
      return
    }
    const shown = await reveal(target, ptyId)
    toast.Show({
      variant: "success",
      title: t("launched", { agent: agent.title, title: agent.title }),
      actions: shown ? [] : [{
        label: t("launched.show"),
        run: () => { if (ptyId) terminal.Select(target.sessionId, ptyId, true); else terminal.Toggle() },
      }],
    })
  }

  function openPreview(target: Target, agent: AgentSpec) {
    const current = ++generation
    preview = { target, agent, loading: true }
    editor.SetText("")
    changed.Fire()
    dialog.Open("preview")
    collectContext(target)
      .then((text) => { if (current === generation) editor.SetText(text) })
      .catch((e) => { if (current === generation) toast.Error(t("error.context"), errorText(e)) })
      .finally(() => {
        if (current !== generation || !preview) return
        preview.loading = false
        changed.Fire()
      })
  }

  function run(prompt: string) {
    const p = preview
    dialog.Close()
    generation++
    preview = undefined
    if (p) void launch(p.target, p.agent, prompt)
  }

  ctx.AddDialog({
    id: "preview",
    size: "large",
    render(view) {
      const p = preview
      if (!p) return null
      return ui.col({ w: "full", h: "full", pad: 16, gap: 12 }, [
        ui.text(t("preview.title", { agent: p.agent.title }), { size: 15, weight: "semibold" }),
        ui.text(t("preview.description"), { color: "text-weak" }),
        p.loading
          ? ui.row({ gap: 8, py: 24 }, [ui.loader(), ui.text(t("preview.loading"))])
          : ui.field({ editor, multiline: true, mono: true, grow: 1, minH: 0, shrink: true, label: t("preview.title", { agent: p.agent.title }) }),
        view.Memo("footer", `${changed.Version()}:${editor.Version()}`, () => ui.row({ gap: 8, w: "full" }, [
          ui.text(t("preview.chars", { count: editor.Text().length }), { color: "text-weak", size: 12 }, { grow: 1 }),
          ui.button({ text: t("preview.cancel"), variant: "ghost", onPress: view.Handler(() => {
            generation++
            preview = undefined
            dialog.Close()
          }) }),
          ui.button({ text: t("preview.empty"), variant: "neutral", onPress: view.Handler(() => run("")) }),
          ui.button({
            text: t("preview.launch"), icon: "terminal", variant: "contrast",
            disabled: p.loading, onPress: view.Handler(() => run(editor.Text())),
          }),
        ])),
      ])
    },
    onDismiss() {
      generation++
      preview = undefined
    },
  })

  async function handoff() {
    const session = sessions.Routed()
    if (!session) {
      toast.Error(t("error.noSession"))
      return
    }
    const target: Target = {
      sessionId: session.id,
      serverId: session.serverId,
      directory: session.directory,
      title: session.title,
    }
    const allAgents = agentsFromOptions(ctx.options)
    const installed = await detectInstalledBins(target, allAgents)
    let agents = installed ? filterInstalledAgents(allAgents, installed) : allAgents
    if (installed && agents.length === 0) {
      toast.Info(t("pick.noneFound"))
      agents = allAgents
    }
    const id = await dialog.SelectAsync({
      title: t("pick.title"),
      options: agents.map((a) => ({ value: a.id, label: a.title, description: a.bin })),
    })
    const agent = agents.find((a) => a.id === id)
    if (agent) openPreview(target, agent)
  }

  ctx.AddCommand({
    id: "handoff",
    title: t("command.title"),
    description: t("command.description"),
    group: t("command.group"),
    keywords: "handoff claude codex agy antigravity gemini cli agent terminal агент терминал передать",
    section: "session",
    requiresSession: true,
    slash: { name: "handoff" },
    run: () => { void handoff() },
  })
})
