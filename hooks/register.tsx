import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { AgentGroup, AgentRow, AgentSnapshot } from '../types'

const PANE = 'agent-view'
const TITLE = 'Agent View'
const POLL_MS = 5000

// Bump the tag when AgentSnapshot's fields change: what an older version
// stored is then read as the empty snapshot.
const EMPTY: AgentSnapshot = { rows: [], checkedAt: 0 }
const snapshot = atom({ plugin: 'agent-view', key: 'snapshot' } as const, EMPTY, {
  shape: 'snapshot-3',
})

const GROUPS: { id: AgentGroup; label: string; mark: string; color: string }[] = [
  { id: 'running', label: '執行中', mark: '●', color: 'warning' },
  { id: 'waiting', label: '等你回覆', mark: '◆', color: 'error' },
  { id: 'done', label: '已完成', mark: '✓', color: 'success' },
]

const WAITING_LABEL: Record<string, string> = {
  'permission prompt': '等權限確認',
  'input needed': '等你輸入',
  'dialog open': '對話框開著',
  'goal proposal': '等目標確認',
  'sandbox request': '等沙箱許可',
  'worker request': '等 worker 請求',
}

/** busy → running, waiting → waiting, idle / completed / anything else → done. */
export function groupOf(status: string): AgentGroup {
  if (status === 'busy') return 'running'
  if (status === 'waiting') return 'waiting'

  return 'done'
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean)

  return parts[parts.length - 1] ?? path
}

function age(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h${m % 60 ? ` ${m % 60}m` : ''}`

  return `${Math.floor(h / 24)}d`
}

const SHELLS = new Set(['bash', 'sh', 'zsh', 'powershell', 'pwsh', 'cmd'])

/**
 * Reads "<ppid> <name>" lines and returns the parent pids that have a shell
 * child: a session whose own status is idle while a command it started in the
 * background still runs.
 */
export function shellParents(stdout: string): Set<number> {
  const parents = new Set<number>()
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line)
    if (!m) continue
    const name = baseName(m[2] ?? '').toLowerCase().replace(/\.exe$/, '')
    if (SHELLS.has(name)) parents.add(Number(m[1]))
  }

  return parents
}

async function listShellParents($: EngineInterface): Promise<Set<number>> {
  try {
    const { platform } = await $.session.info()
    const argv =
      platform === 'windows'
        ? [
            'powershell',
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Get-CimInstance Win32_Process -Property ParentProcessId,Name | ForEach-Object { [string]$_.ParentProcessId + ' ' + $_.Name }`,
          ]
        : ['ps', '-A', '-o', 'ppid=,comm=']
    const ran = await $.process.run(argv, { timeoutMs: 20000 })

    return ran.exitCode === 0 ? shellParents(ran.stdout) : new Set()
  } catch {
    return new Set()
  }
}

/**
 * The desktop app keeps one `local_*.json` per session, naming the CLI
 * session id it runs (`cliSessionId`) beside its own id (`sessionId`), which
 * its `claude://claude.ai/epitaxy/<id>` link opens.
 */
const HOST_IDS_SCRIPT = String.raw`Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Claude-Data\*\claude-code-sessions\*\*\local_*.json') | ForEach-Object { try { $j = Get-Content -LiteralPath $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json; foreach ($c in @($j.cliSessionId, $j.lastAssistantCliSessionId)) { if ($c) { [string]$c + ' ' + $j.sessionId } } } catch {} }`
const HOST_IDS_MIN_GAP_MS = 15000

/** Reads "<cliSessionId> <local_id>" lines into a map. */
export function parseHostIds(stdout: string): Map<string, string> {
  const ids = new Map<string, string>()
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s*(\S+)\s+(local_\S+)\s*$/.exec(line)
    if (m?.[1] && m[2]) ids.set(m[1], m[2])
  }

  return ids
}

let hostIds = new Map<string, string>()
let hostIdsAt = 0

/** Rebuilds the id map only when a session it does not know shows up. */
async function refreshHostIds($: EngineInterface, cliIds: string[], now: number) {
  if (cliIds.every(id => hostIds.has(id))) return
  if (now - hostIdsAt < HOST_IDS_MIN_GAP_MS) return
  hostIdsAt = now
  try {
    const { platform } = await $.session.info()
    if (platform !== 'windows') return
    const ran = await $.process.run(
      ['powershell', '-NoProfile', '-NonInteractive', '-Command', HOST_IDS_SCRIPT],
      { timeoutMs: 30000 },
    )
    if (ran.exitCode === 0) hostIds = parseHostIds(ran.stdout)
  } catch {
    // Leave the rows unclickable.
  }
}

export function sessionLink(hostId: string): string {
  return `claude://claude.ai/epitaxy/${hostId}`
}

/** Hands the session's link to the OS, which gives it to the desktop app. */
async function openSession($: EngineInterface, hostId: string) {
  const url = sessionLink(hostId)
  try {
    const { platform } = await $.session.info()
    const argv =
      platform === 'windows'
        ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url]
        : platform === 'macos'
          ? ['open', url]
          : ['xdg-open', url]
    await $.process.run(argv, { timeoutMs: 10000 })
  } catch (err) {
    void $.ui.toast(`無法切換 session：${String(err).slice(0, 120)}`)
  }
}

/** Parses `claude agents --json --all` output into rows. */
export function parseAgents(
  stdout: string,
  selfId: string,
  busyInBackground: Set<number> = new Set(),
): AgentRow[] {
  const raw: unknown = JSON.parse(stdout)
  if (!Array.isArray(raw)) return []

  return raw
    .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
    .map(x => {
      const status = String(x.status ?? 'idle')
      const cwd = String(x.cwd ?? '')
      const sessionId = String(x.sessionId ?? '')
      const pid = Number(x.pid ?? 0)
      const isBackground = status === 'idle' && busyInBackground.has(pid)
      const name =
        typeof x.name === 'string' && x.name.trim()
          ? x.name.trim()
          : baseName(cwd) || sessionId.slice(0, 8)

      return {
        sessionId,
        pid,
        name,
        cwd,
        kind: String(x.kind ?? ''),
        status,
        waitingFor: typeof x.waitingFor === 'string' ? x.waitingFor : undefined,
        startedAt: Number(x.startedAt ?? 0),
        group: isBackground ? 'running' : groupOf(status),
        isSelf: sessionId === selfId,
        isBackground,
      }
    })
    .sort((a, b) => b.startedAt - a.startedAt)
}

let isPolling = false

async function poll($: EngineInterface) {
  if (isPolling) return
  isPolling = true
  try {
    const selfId = await $.session.id()
    const now = await $.clock.now()
    let next: AgentSnapshot
    try {
      const [ran, shells] = await Promise.all([
        $.process.run(['claude', 'agents', '--json', '--all'], { timeoutMs: 20000 }),
        listShellParents($),
      ])
      if (ran.exitCode === 0) {
        const rows = parseAgents(ran.stdout, selfId, shells)
        await refreshHostIds($, rows.map(r => r.sessionId), now)
        next = {
          rows: rows.map(r => ({ ...r, hostId: hostIds.get(r.sessionId) })),
          checkedAt: now,
        }
      } else {
        next = { rows: [], checkedAt: now, error: ran.stderr.trim() || `exit ${ran.exitCode}` }
      }
    } catch (err) {
      next = { rows: [], checkedAt: now, error: String(err) }
    }

    const before = await read($, snapshot)
    // A session that just started waiting on the person gets a toast.
    if (before.checkedAt > 0 && !next.error) {
      const wasWaiting = new Set(
        before.rows.filter(r => r.group === 'waiting').map(r => r.sessionId),
      )
      for (const row of next.rows) {
        if (row.group === 'waiting' && !row.isSelf && !wasWaiting.has(row.sessionId)) {
          void $.ui.toast(`「${row.name}」在等你回覆`)
        }
      }
    }
    // Keep last good rows when one poll fails.
    if (next.error && before.rows.length) next = { ...before, error: next.error }
    await update($, snapshot, () => next)
  } finally {
    isPolling = false
  }
}

/**
 * The floating Agent View app, once installed from the Claude desktop app,
 * has a Start-menu shortcut; opening it starts the app or brings it up.
 */
const OPEN_APP_SCRIPT = String.raw`$p = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Claude Apps\Agent View.lnk'; if (Test-Path -LiteralPath $p) { Start-Process -FilePath $p; 'ok' } else { 'missing' }`

async function openFloatingApp($: EngineInterface): Promise<string> {
  try {
    const { platform } = await $.session.info()
    if (platform !== 'windows') return '浮動 app 目前只支援 Windows。'
    const ran = await $.process.run(
      ['powershell', '-NoProfile', '-NonInteractive', '-Command', OPEN_APP_SCRIPT],
      { timeoutMs: 15000 },
    )
    if (ran.stdout.includes('missing')) return '找不到 Agent View app，請先從 Claude desktop app 安裝。'
    if (ran.exitCode !== 0) return `無法開啟 Agent View app：${ran.stderr.trim().slice(0, 120)}`

    return '已開啟 Agent View 浮動視窗。'
  } catch (err) {
    return `無法開啟 Agent View app：${String(err).slice(0, 120)}`
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'agent-view',
      description: 'Open Agent View: every session, running / waiting / done',
    })
    await $.command.register({
      name: 'agent-view-app',
      description: 'Open the floating Agent View app (if you forgot its hotkey)',
    })
    void $.ui.open({ id: PANE, title: TITLE })
    void poll($)
    $.clock.every(POLL_MS, () => poll($))

    return started
  })

  on('command.run', { command: 'agent-view' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE, focus: true })
    void poll($)

    return { text: 'Agent View 已開啟。' }
  })

  on('command.run', { command: 'agent-view-app' }, async $ => ({ text: await openFloatingApp($) }))

  // A row in the desktop app's right-click menu, for when the hotkey is forgotten.
  on('ui.render', { component: 'ContextMenu' }, async ($, e, next) => {
    if (e.surface !== 'desktop') return next(e)
    const { Button } = $.ui.resolve(e)

    return (
      <Button
        key="open-agent-view"
        onPress={async () => {
          const said = await openFloatingApp($)
          if (!said.startsWith('已開啟')) void $.ui.toast(said)
        }}
      >
        開啟 Agent View 浮動視窗
      </Button>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const count = (g: AgentGroup) => snap.rows.filter(r => r.group === g).length

    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="row" gap={1}>
          {GROUPS.map(g => (
            <Text color={g.color}>
              {g.mark} {count(g.id)}
            </Text>
          ))}
        </Box>
      )
    }

    if (snap.checkedAt === 0) {
      return <Text dimColor>讀取 session 中…</Text>
    }

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1}>
          {GROUPS.map(g => (
            <Text color={g.color} bold>
              {g.mark} {g.label} {count(g.id)}
            </Text>
          ))}
        </Box>
        {snap.error && <Text color="error">讀取失敗：{snap.error.slice(0, 200)}</Text>}
        {GROUPS.map(g => {
          const rows = snap.rows.filter(r => r.group === g.id)

          return (
            <Box flexDirection="column" marginTop={1}>
              <Text color={g.color} bold>
                {g.mark} {g.label}（{rows.length}）
              </Text>
              {rows.length === 0 && <Text dimColor>  —</Text>}
              {rows.map(r => (
                <Box flexDirection="column">
                  {r.hostId && !r.isSelf ? (
                    <Button key={`open-${r.sessionId}`} onPress={() => openSession($, r.hostId ?? '')}>
                      {`  ${r.name} ↗`}
                    </Button>
                  ) : (
                    <Text bold={!r.isSelf} dimColor={g.id === 'done'}>
                      {'  '}
                      {r.name}
                      {r.isSelf ? '（目前這個）' : ''}
                    </Text>
                  )}
                  <Text dimColor>
                    {'    '}
                    {baseName(r.cwd)} · {r.kind === 'interactive' ? '互動' : r.kind || '背景'} ·{' '}
                    {age(snap.checkedAt - r.startedAt)}
                    {r.isBackground ? ' · 背景處理中' : ''}
                    {r.waitingFor ? ` · ${WAITING_LABEL[r.waitingFor] ?? r.waitingFor}` : ''}
                  </Text>
                </Box>
              ))}
            </Box>
          )
        })}
        <Box flexDirection="row" marginTop={1} gap={1}>
          <Button key="refresh" onPress={() => poll($)}>
            重新整理
          </Button>
          <Text dimColor>每 {POLL_MS / 1000} 秒更新</Text>
        </Box>
      </Box>
    )
  })
}
