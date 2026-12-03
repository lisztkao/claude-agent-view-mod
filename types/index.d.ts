export type AgentGroup = 'running' | 'waiting' | 'done'

export type AgentRow = {
  sessionId: string
  pid: number
  name: string
  cwd: string
  kind: string
  status: string
  waitingFor?: string
  startedAt: number
  group: AgentGroup
  isSelf: boolean
  /** Idle by its own status, but a shell it started is still running. */
  isBackground: boolean
  /** The desktop app's own id for the session (local_…), when known. */
  hostId?: string
}

export type AgentSnapshot = {
  rows: AgentRow[]
  checkedAt: number
  error?: string
}

declare module 'claude-code' {
  interface PluginState {
    'agent-view': { snapshot: Shaped<AgentSnapshot> }
  }
}
