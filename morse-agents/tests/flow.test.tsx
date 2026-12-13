import { expect, mock, test } from 'claude-code/testing'

import type { Agent, Message } from '../hooks/logic'

const agent = (name: string, over: Partial<Agent> = {}): Agent => ({
  name,
  role: null,
  expertise: null,
  skills: [],
  status: 'idle',
  note: null,
  online: true,
  harness: 'cli',
  ...over,
})

const PANE = { plugin: 'morse-agents', component: 'Pane', requestId: 'morse-agents', props: {} }

test('starts a Codex artist, hands it the task once it joins, and delivers its reply and its exit', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)

  // The room as morse would report it.
  let agents: Agent[] = []
  let inbox: Message[] = []
  let processes = ''
  const sentMessages: Message[] = []
  const commands: string[] = []
  const envs: Record<string, string>[] = []
  const prompts: { text: string; wait?: boolean }[] = []

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/repo' }) as never)
  on('session.id', () => ({ value: 'session-1' }) as never)
  on('env.get', () => ({ value: undefined }) as never)
  on('command.register', () => ({ value: { command: 'morse' } }) as never)
  on('tool.register', (_, e) => ({ value: { name: `mcp__morse-agents__${(e as { name: string }).name}` } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('prompt.submit', (_, e) => {
    prompts.push({ text: e.text, wait: e.wait })

    return { text: e.text }
  })
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    const line = argv.join(' ')
    commands.push(line)
    envs.push({ ...(e.init?.env ?? {}) })
    const as = e.init?.env?.MORSE_AGENT ?? ''
    const ok = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never

    if (line.startsWith('morse register')) {
      agents = [...agents, agent(as, { role: 'Claude Code', harness: 'claude-code' })]

      return ok(JSON.stringify({ you: as, room: 'app', roster: agents, messages: [] }))
    }
    if (line.startsWith('morse roster')) return ok(JSON.stringify({ room: 'app', agents }))
    if (line.startsWith('morse history')) return ok(JSON.stringify({ room: 'app', messages: sentMessages }))
    if (line.startsWith('morse inbox')) {
      const messages = inbox
      inbox = []

      return ok(JSON.stringify({ messages, count: messages.length }))
    }
    if (line.startsWith('morse send')) {
      const id = 10 + sentMessages.length
      sentMessages.push({ id, thread_id: `t-${id}`, from: as, to: [argv[2] ?? ''], kind: 'message', body: argv[3] ?? '', at: '' })
      const missing = agents.some(one => one.name === argv[2]) ? '' : `\n  warning: not in this room: ${argv[2]}`

      return ok(`sent #${id} → ${argv[2]}${missing}\n`)
    }
    if (line.startsWith('morse leave')) return ok(JSON.stringify({ left: as, room: 'app' }))
    if (argv[0] === 'sh' && line.includes('nohup')) return ok('4242 /home/.morse/logs/app-artist.log\n')
    if (argv[0] === 'ps') return ok(processes)
    if (argv[0] === 'tail') return ok('ERROR: out of credits\n')

    return ok()
  })

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  // Nothing joins a room until the session is asked to.
  expect(commands.some(c => c.startsWith('morse'))).toBe(false)

  const startedCall = await $.tool.call({
    tool: 'mcp__morse-agents__start_agent',
    name: 'artist',
    task: 'Draw assets/icon.png, 512x512, flat style.',
  } as never)
  expect(JSON.stringify(startedCall)).toMatch(/Started \\"artist\\" as a headless codex session/)

  // This session joined as claude, and the artist was started through morse join with the shipped role pack.
  expect(commands.some(c => c.startsWith('morse register --json --role Claude Code'))).toBe(true)
  const spawn = commands.findIndex(c => c.startsWith('sh -c'))
  expect(commands[spawn]).toContain('morse join artist --harness codex -- -c mcp_servers.morse.default_tools_approval_mode="approve" exec')
  expect(envs[spawn]?.MORSE_AGENTS_LOG).toBe('app-artist.log')
  expect(envs[spawn]?.MORSE_ROLES).toMatch(/\/roles$/)

  // The task is held while the artist is not in the room: mail to a name not yet there is never delivered.
  processes = '4242 node /bin/morse join artist --harness codex -- exec\n'
  await clock.advance(5_000)
  expect(commands.some(c => c.startsWith('morse send artist'))).toBe(false)

  agents = [...agents, agent('artist', { role: 'Artist', harness: 'codex' })]
  await clock.advance(5_000)
  expect(commands.filter(c => c.startsWith('morse send artist'))).toEqual(['morse send artist Draw assets/icon.png, 512x512, flat style.'])
  await clock.advance(5_000)
  expect(commands.filter(c => c.startsWith('morse send artist'))).toHaveLength(1)
  expect(prompts).toHaveLength(0)

  // The pane shows the artist with a way to stop it, on each surface.
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    expect(await ui.find({ key: 'stop-artist' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /you are claude/ })).toBeDefined()
    await ui.unmount()
  }

  // Its reply wakes Claude, marked as an agent's word.
  inbox = [{ id: 31, thread_id: 't-10', from: 'artist', to: ['claude'], kind: 'reply', body: 'Saved assets/icon.png (512x512 PNG).', at: '' }]
  await clock.advance(5_000)
  expect(prompts).toHaveLength(1)
  expect(prompts[0]?.text).toContain('not from the user')
  expect(prompts[0]?.text).toContain('thread t-10')
  expect(prompts[0]?.text).toContain('Saved assets/icon.png (512x512 PNG).')

  // Claude answers on the thread.
  const reply = await $.tool.call({ tool: 'mcp__morse-agents__send', to: 'artist', message: '- also a 64x64 favicon' } as never)
  expect(JSON.stringify(reply)).toMatch(/Sent #11 to artist on thread t-11/)
  expect(commands.at(-2)?.startsWith('morse send artist -')).toBe(false)

  // The artist dies: Claude is told once, with the end of its log, and is not left waiting.
  processes = ''
  await clock.advance(5_000)
  expect(prompts).toHaveLength(2)
  expect(prompts[1]?.text).toContain('"artist" (codex) that you started has exited')
  expect(prompts[1]?.text).toContain('out of credits')
  await clock.advance(10_000)
  expect(prompts).toHaveLength(2)
  const gone = await $.tool.call({ tool: 'mcp__morse-agents__stop_agent', name: 'artist' } as never)
  expect(JSON.stringify(gone)).toMatch(/not an agent this session started/)
})

test('a message to a name not in the room says it will not arrive', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/repo' }) as never)
  on('session.id', () => ({ value: 'session-2' }) as never)
  on('env.get', () => ({ value: undefined }) as never)
  on('command.register', () => ({ value: { command: 'morse' } }) as never)
  on('tool.register', (_, e) => ({ value: { name: `mcp__morse-agents__${(e as { name: string }).name}` } }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    const line = e.argv.join(' ')
    const ok = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never
    if (line.startsWith('morse register')) return ok(JSON.stringify({ you: 'claude', room: 'app', roster: [], messages: [] }))
    if (line.startsWith('morse send')) return ok('sent #3 → ghost\n  warning: not in this room: ghost\n')

    return ok('{}')
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const sent = await $.tool.call({ tool: 'mcp__morse-agents__send', to: 'ghost', message: 'anyone?' } as never)
  expect(JSON.stringify(sent)).toMatch(/will never receive it: ghost/)

  const refused = await $.tool.call({ tool: 'mcp__morse-agents__start_agent', name: '--force' } as never)
  expect(JSON.stringify(refused)).toMatch(/lowercase name/)
})

test('morse missing is said plainly', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/repo' }) as never)
  on('session.id', () => ({ value: 'session-3' }) as never)
  on('env.get', () => ({ value: undefined }) as never)
  on('command.register', () => ({ value: { command: 'morse' } }) as never)
  on('tool.register', (_, e) => ({ value: { name: `mcp__morse-agents__${(e as { name: string }).name}` } }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('process.run', () => {
    throw new Error('spawn morse ENOENT')
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const roster = await $.tool.call({ tool: 'mcp__morse-agents__roster' } as never)
  expect(JSON.stringify(roster)).toMatch(/npm install -g morse-ai/)
})
