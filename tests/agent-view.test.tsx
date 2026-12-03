import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'agent-view',
  component: 'Pane',
  requestId: 'agent-view',
  props: {
    title: 'Agent View',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const AGENTS = JSON.stringify([
  { pid: 1, cwd: 'D:\\work\\a', kind: 'interactive', startedAt: 1000, sessionId: 'self', name: '這個', status: 'busy' },
  { pid: 2, cwd: 'D:\\work\\b', kind: 'background', startedAt: 2000, sessionId: 's2', name: '編譯 image', status: 'busy' },
  { pid: 3, cwd: 'D:\\work\\c', kind: 'background', startedAt: 3000, sessionId: 's3', name: '問問題', status: 'waiting', waitingFor: 'permission prompt' },
  { pid: 4, cwd: 'D:\\work\\d', kind: 'interactive', startedAt: 4000, sessionId: 's4', name: '', status: 'idle' },
  { pid: 5, cwd: 'D:\\work\\e', kind: 'interactive', startedAt: 5000, sessionId: 's5', name: '閒置', status: 'idle' },
])

test('sessions are grouped as running / waiting / done, on every surface', async ($, on) => {
  const clock = mock.clock(on)
  await clock.set(10000)
  on('command.register', () => ({ value: { command: 'agent-view' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'self' }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' } }))
  on('process.run', (_, e) => ({
    value: {
      exitCode: 0,
      // pid 4 (idle) has a bash child still running; pid 1 has only conhost.
      stdout: e.argv[0] === 'claude' ? AGENTS : '1 conhost.exe\r\n4 bash.exe\r\n9 node.exe\r\n',
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({
    command: 'agent-view',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  await clock.advance(0)

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^● 執行中 3$/ }))?.text).toBe('● 執行中 3')
    expect((await ui.find({ type: 'Text', text: /^◆ 等你回覆 1$/ }))?.text).toBe('◆ 等你回覆 1')
    expect((await ui.find({ type: 'Text', text: /^✓ 已完成 1$/ }))?.text).toBe('✓ 已完成 1')
    expect(await ui.find({ type: 'Text', text: /等權限確認/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /這個（目前這個）/ })).toBeDefined()
    // A session with no name falls back to its folder.
    expect(await ui.find({ type: 'Text', text: /^ {2}d$/ })).toBeDefined()
    // Idle with a shell still running counts as running.
    expect(await ui.find({ type: 'Text', text: /背景處理中/ })).toBeDefined()
    await ui.unmount()
  }
})

test('a failing command shows its error', async ($, on) => {
  const clock = mock.clock(on)
  await clock.set(10000)
  on('command.register', () => ({ value: { command: 'agent-view' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.id', () => ({ value: 'self' }))
  on('process.run', () => ({
    value: { exitCode: 1, stdout: '', stderr: 'boom', isStdoutTruncated: false, isStderrTruncated: false },
  }))

  await $.command.run({
    command: 'agent-view',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  await clock.advance(0)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /讀取失敗：boom/ })).toBeDefined()
  await ui.unmount()
})

test('pressing a session opens it in the desktop app', async ($, on) => {
  const clock = mock.clock(on)
  await clock.set(100000)
  const ran: string[][] = []
  on('command.register', () => ({ value: { command: 'agent-view' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.id', () => ({ value: 'self' }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' } }))
  on('process.run', (_, e) => {
    ran.push([...e.argv])
    const script = e.argv[4] ?? ''
    const stdout =
      e.argv[0] === 'claude'
        ? AGENTS
        : script.includes('claude-code-sessions')
          ? 's2 local_aaa\r\nself local_me\r\n'
          : ''

    return {
      value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    }
  })

  await $.command.run({
    command: 'agent-view',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  await clock.advance(0)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // Known to the desktop app: a button. This session and unknown ones: text.
    expect(await ui.find({ key: 'open-s2' })).toBeDefined()
    expect(await ui.find({ key: 'open-self' })).toBeUndefined()
    expect(await ui.find({ key: 'open-s3' })).toBeUndefined()
    await ui.press({ key: 'open-s2' })
    expect(ran.at(-1)).toEqual([
      'rundll32.exe',
      'url.dll,FileProtocolHandler',
      'claude://claude.ai/epitaxy/local_aaa',
    ])
    await ui.unmount()
  }
})

test('the right-click menu and /agent-view-app open the floating app', async ($, on) => {
  const ran: string[][] = []
  let stdout = 'ok'
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' } }))
  on('process.run', (_, e) => {
    ran.push([...e.argv])

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  const ui = await $.ui.mount({ plugin: 'agent-view', surface: 'desktop', component: 'ContextMenu', props: {} })
  await ui.press({ key: 'open-agent-view' })
  expect(ran.at(-1)?.[0]).toBe('powershell')
  expect(ran.at(-1)?.[4]).toContain('Agent View.lnk')
  await ui.unmount()

  stdout = 'missing'
  const said = await $.command.run({
    command: 'agent-view-app',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(JSON.stringify(said)).toContain('找不到 Agent View app')
})
