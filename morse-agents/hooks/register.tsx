import type { Hook, Register } from 'claude-code'

import {
  type Agent,
  type Harness,
  type Message,
  type Pending,
  type Settings,
  type Started,
  JOIN_TIMEOUT_MS,
  alive,
  cleanName,
  describeAgent,
  describeMessage,
  joinArgv,
  mailPrompt,
  parseJson,
  parseSent,
  parseSpawned,
  readSettings,
  recipients,
  safeBody,
  spawnArgv,
} from './logic'

type Api = Parameters<Hook<'session.start'>>[0]
type Ran = { exitCode: number; stdout: string; stderr: string }
type Answer = { text: string } | { deny: string }

const PANE = 'morse-agents'
// With no agents of its own and no pane showing, the roster is read every this many mail checks.
const QUIET_ROSTER_EVERY = 6

// Module state rather than $.state, which some engine versions don't provide.
// What must outlive a reload of the mod is also written to $.store.
let settings: Settings = readSettings({})
let root = ''
let sessionId = ''
let me = 'claude'
let room = ''
// Launched by `morse join`: the session's own morse MCP server reads the inbox, so this mod must not drain it.
let isNative = false
let isJoined = false
let roster: Agent[] = []
let recent: Message[] = []
let started: Started[] = []
let pending: Pending[] = []
const mailQueue: Message[] = []
const notices: string[] = []
let isBusy = false
let lastError: string | null = null
let isTicking = false
let ticks = 0
let paneSeenAt = 0

const firstLine = (text: string) => text.trim().split('\n')[0] ?? ''

async function run($: Api, argv: string[], env: Record<string, string> = {}, timeoutMs = 20_000): Promise<Ran> {
  try {
    return await $.process.run(argv, { cwd: root, env, timeoutMs })
  } catch (error) {
    return { exitCode: -1, stdout: '', stderr: String(error) }
  }
}

function morse($: Api, args: string[], as = me) {
  const scoped = settings.room === '' ? args : [...args, '--room', settings.room]

  return run($, ['morse', ...scoped], { MORSE_AGENT: as, MORSE_HARNESS: 'claude-code' })
}

const failure = (what: string, ran: Ran) =>
  ran.exitCode === -1
    ? `${what}: could not run morse (${firstLine(ran.stderr)}). Is it installed? npm install -g morse-ai`
    : `${what}: ${firstLine(ran.stderr) || firstLine(ran.stdout) || `exit ${ran.exitCode}`}`

async function save($: Api) {
  try {
    await $.store.set(`session:${sessionId}`, { isJoined, started, pending })
  } catch {
    // No store on this engine: a reload of the mod forgets the agents it started.
  }
}

async function load($: Api) {
  try {
    const saved = (await $.store.get(`session:${sessionId}`)) as
      | { isJoined?: boolean; started?: Started[]; pending?: Pending[] }
      | undefined
    if (Array.isArray(saved?.started)) started = saved.started
    if (Array.isArray(saved?.pending)) pending = saved.pending

    return saved?.isJoined === true
  } catch {
    return false
  }
}

function summarize($: Api) {
  if (!isJoined) {
    $.ui.status(undefined)
    return
  }
  const online = roster.filter(agent => agent.online && agent.name !== me).length
  $.ui.status(`morse: ${room} · ${online} other${online === 1 ? '' : 's'} online`)
}

/** Joins the room once; resolves the reason when it could not. */
async function join($: Api): Promise<string | null> {
  if (isJoined) return null
  if (isNative) {
    const status = parseJson<{ room: string }>((await morse($, ['status', '--json'])).stdout)
    room = status?.room ?? room
  } else {
    const args = ['register', '--json', '--role', 'Claude Code']
    if (settings.description !== '') args.push('--description', safeBody(settings.description))
    const ran = await morse($, args)
    const joined = ran.exitCode === 0 ? parseJson<{ room: string; roster: Agent[]; messages: Message[] }>(ran.stdout) : null
    if (!joined) {
      lastError = failure('Could not join the room', ran)
      return lastError
    }
    room = joined.room ?? room
    roster = joined.roster ?? []
    mailQueue.push(...(joined.messages ?? []))
  }
  isJoined = true
  lastError = null
  summarize($)
  await save($)
  $.ui.invalidate('ui.render')

  return null
}

async function leave($: Api) {
  if (!isJoined) return
  isJoined = false
  if (!isNative) await morse($, ['leave', '--json'])
  summarize($)
  await save($)
  $.ui.invalidate('ui.render')
}

async function refreshRoster($: Api) {
  const listed = parseJson<{ room: string; agents: Agent[] }>((await morse($, ['roster', '--json'])).stdout)
  if (listed) {
    room = listed.room ?? room
    roster = listed.agents ?? []
  }
  const history = parseJson<{ messages: Message[] }>((await morse($, ['history', '--json', '-n', '8'])).stdout)
  if (history) recent = history.messages ?? []

  if (started.length > 0) {
    const ps = await run($, ['ps', '-o', 'pid=,command=', '-p', started.map(agent => agent.pid).join(',')])
    const running = alive(ps.stdout, started)
    const exited = started.filter(agent => !running.has(agent.name))
    if (exited.length > 0) {
      // Dropped before anything is awaited, so two checks at once report an exit once.
      // By name, so an agent started while ps ran is kept.
      const gone = new Set(exited.map(agent => agent.name))
      started = started.filter(agent => !gone.has(agent.name))
      pending = pending.filter(task => !gone.has(task.name))
      await save($)
      for (const agent of exited) {
        const tail = await run($, ['tail', '-n', '12', agent.log])
        notices.push(
          `The agent "${agent.name}" (${agent.harness}) that you started has exited. The end of its log (${agent.log}):\n${tail.stdout.trim() || '(empty)'}`,
        )
      }
    }
  }
  summarize($)
  $.ui.invalidate('ui.render')
}

/** Hands each held first task to its agent once the agent is in the room. */
async function flushPending($: Api) {
  if (pending.length === 0) return
  const now = await $.clock.now()
  const online = new Set(roster.filter(agent => agent.online).map(agent => agent.name))
  const kept: Pending[] = []
  for (const task of pending) {
    if (online.has(task.name)) {
      const sent = await morse($, ['send', task.name, safeBody(task.task)])
      if (sent.exitCode === 0) $.ui.toast(`Task handed to ${task.name}`)
      else notices.push(failure(`Your task for "${task.name}" could not be sent`, sent))
    } else if (now - task.queuedAt > JOIN_TIMEOUT_MS) {
      notices.push(
        `"${task.name}" has not joined the room ${Math.round(JOIN_TIMEOUT_MS / 60_000)} minutes after it was started, so your task for it was not delivered. Read its log with the agent_log tool.`,
      )
    } else {
      kept.push(task)
    }
  }
  if (kept.length !== pending.length) {
    pending = kept
    await save($)
  }
}

/** Mail and notices reach Claude as a prompt: into the running turn, or as a turn of its own when idle. */
async function deliver($: Api) {
  if (mailQueue.length === 0 && notices.length === 0) return
  const mail = [...mailQueue]
  const notes = [...notices]
  const text = mailPrompt(me, room, mail, notes)
  try {
    await $.prompt.submit(isBusy ? { text, wait: false } : { text })
    mailQueue.splice(0, mail.length)
    notices.splice(0, notes.length)
  } catch (error) {
    // Still queued: the next check tries again.
    lastError = `Could not deliver mail to Claude: ${String(error)}`
  }
}

async function tick($: Api, isForced = false) {
  if (!isJoined || isTicking) return
  isTicking = true
  try {
    ticks += 1
    if (!isNative) {
      const inbox = parseJson<{ messages: Message[] }>((await morse($, ['inbox', '--json'])).stdout)
      if (inbox?.messages?.length) mailQueue.push(...inbox.messages)
    }
    const now = await $.clock.now()
    const isPaneShowing = now - paneSeenAt < settings.pollMs * 3
    if (isForced || started.length > 0 || pending.length > 0 || isPaneShowing || ticks % QUIET_ROSTER_EVERY === 1) {
      await refreshRoster($)
    }
    await flushPending($)
    await deliver($)
  } catch (error) {
    lastError = `morse check failed: ${String(error)}`
  } finally {
    isTicking = false
  }
}

async function stop($: Api, agent: Started) {
  started = started.filter(one => one.name !== agent.name)
  pending = pending.filter(one => one.name !== agent.name)
  // Only a process that is still this agent's `morse join` is signalled: a pid can be reused.
  const ps = await run($, ['ps', '-o', 'pid=,command=', '-p', String(agent.pid)])
  const isRunning = alive(ps.stdout, [agent]).has(agent.name)
  if (isRunning) {
    await run($, ['sh', '-c', 'pkill -TERM -P "$1"; kill -TERM "$1" 2>/dev/null; exit 0', 'sh', String(agent.pid)])
  }
  await morse($, ['leave', '--json'], agent.name)
  await save($)
  $.ui.invalidate('ui.render')

  return isRunning
}

// ---------------------------------------------------------------- the tools

async function toolRoster($: Api): Promise<Answer> {
  const refused = await join($)
  if (refused) return { deny: refused }
  await refreshRoster($)
  const others = roster.filter(agent => agent.name !== me)
  const lines = [
    `You are "${me}" in room "${room}".`,
    others.length === 0
      ? 'Nobody else is in the room. Start an agent with the start_agent tool.'
      : others.map(agent => describeAgent(agent, started.find(one => one.name === agent.name))).join('\n'),
  ]
  for (const agent of started.filter(one => !roster.some(listed => listed.name === one.name))) {
    lines.push(`${agent.name}: starting (${agent.harness}, pid ${agent.pid}), not in the room yet`)
  }
  if (pending.length > 0) lines.push(`Tasks held until their agent joins: ${pending.map(one => one.name).join(', ')}`)

  return { text: lines.join('\n') }
}

async function toolSend($: Api, input: Record<string, unknown>): Promise<Answer> {
  const to = recipients(input.to)
  const message = typeof input.message === 'string' ? input.message.trim() : ''
  if (to === null) return { deny: 'to: give an agent name, a list of names, or "*" for everyone in the room.' }
  if (message === '') return { deny: 'message: nothing to send.' }
  const refused = await join($)
  if (refused) return { deny: refused }

  const ran = await morse($, ['send', to, safeBody(message)])
  const sent = parseSent(ran.stdout)
  if (ran.exitCode !== 0 || sent.id === null) return { deny: failure('Could not send', ran) }
  const history = parseJson<{ messages: Message[] }>((await morse($, ['history', '--json', '-n', '20'])).stdout)
  const thread = history?.messages?.find(one => one.id === sent.id)?.thread_id
  const lines = [`Sent #${sent.id} to ${to === '*' ? 'everyone' : to}${thread ? ` on thread ${thread}` : ''}.`]
  if (sent.missing.length > 0) {
    lines.push(
      `Not in the room, so they will never receive it: ${sent.missing.join(', ')}. Check the roster, or start the agent with start_agent and give it the task there.`,
    )
  }
  lines.push('Any reply is delivered to you as it arrives. Carry on with other work or end your turn; do not wait or poll for it.')

  return { text: lines.join('\n') }
}

async function toolReply($: Api, input: Record<string, unknown>): Promise<Answer> {
  const thread = typeof input.thread_id === 'string' ? input.thread_id.trim() : ''
  const message = typeof input.message === 'string' ? input.message.trim() : ''
  if (!/^[\w-]+$/.test(thread)) return { deny: 'thread_id: give the thread id from the message you are answering.' }
  if (message === '') return { deny: 'message: nothing to send.' }
  const refused = await join($)
  if (refused) return { deny: refused }

  const ran = await morse($, ['reply', thread, safeBody(message), '--json'])
  const sent = ran.exitCode === 0 ? parseJson<{ sent: Message }>(ran.stdout)?.sent : undefined
  if (!sent) return { deny: failure('Could not reply', ran) }

  return { text: `Replied on ${thread} to ${sent.to.join(', ') || 'the room'} (#${sent.id}).` }
}

async function toolThread($: Api, input: Record<string, unknown>): Promise<Answer> {
  const thread = typeof input.thread_id === 'string' ? input.thread_id.trim() : ''
  if (!/^[\w-]+$/.test(thread)) return { deny: 'thread_id: give a thread id.' }
  const refused = await join($)
  if (refused) return { deny: refused }

  const ran = await morse($, ['thread', thread, '--json'])
  const read = ran.exitCode === 0 ? parseJson<{ messages?: Message[] }>(ran.stdout)?.messages : undefined
  if (!read) return { deny: failure('Could not read the thread', ran) }

  return { text: read.length === 0 ? `No thread "${thread}" in this room.` : read.map(describeMessage).join('\n\n') }
}

async function toolStart($: Api, input: Record<string, unknown>): Promise<Answer> {
  const name = cleanName(input.name)
  const harness: Harness = input.harness === 'claude' ? 'claude' : 'codex'
  const task = typeof input.task === 'string' ? input.task.trim() : ''
  if (name === null) return { deny: 'name: a lowercase name of letters, digits, "-" or "_", starting with a letter.' }
  if (name === me) return { deny: `name: "${me}" is your own name in the room.` }
  const refused = await join($)
  if (refused) return { deny: refused }
  await refreshRoster($)
  if (started.some(one => one.name === name) || roster.some(agent => agent.name === name && agent.online)) {
    return { deny: `"${name}" is already in the room. Give it work with the send tool.` }
  }

  const ran = await run($, spawnArgv(joinArgv(name, harness, settings)), {
    MORSE_AGENTS_LOG: `${room}-${name}.log`,
    // The mod ships roles (an artist) a project's own role files override.
    MORSE_ROLES: `${$.plugin.root}/roles`,
  })
  const spawned = ran.exitCode === 0 ? parseSpawned(ran.stdout) : null
  if (!spawned) return { deny: failure(`Could not start "${name}"`, ran) }

  const now = await $.clock.now()
  started = [...started, { name, harness, pid: spawned.pid, log: spawned.log, startedAt: now }]
  if (task !== '') pending = [...pending, { name, task, queuedAt: now }]
  await save($)
  $.ui.toast(`Starting ${name} (${harness})`)
  $.ui.invalidate('ui.render')

  return {
    text: [
      `Started "${name}" as a headless ${harness} session (pid ${spawned.pid}, log ${spawned.log}). It takes a little while to join the room.`,
      task === ''
        ? 'It has no task yet: once the roster shows it online, give it one with the send tool.'
        : 'Your task is handed to it as soon as it joins, and its reply is delivered to you as it arrives. Carry on with other work or end your turn; do not wait or poll for it.',
      'If it exits you are told, with the end of its log.',
    ].join('\n'),
  }
}

async function toolStop($: Api, input: Record<string, unknown>): Promise<Answer> {
  const name = cleanName(input.name)
  const agent = started.find(one => one.name === name)
  if (!agent) {
    return { deny: `"${String(input.name)}" is not an agent this session started${started.length > 0 ? ` (those are: ${started.map(one => one.name).join(', ')})` : ''}.` }
  }
  const wasRunning = await stop($, agent)

  return { text: wasRunning ? `Stopped "${agent.name}".` : `"${agent.name}" had already exited.` }
}

async function toolLog($: Api, input: Record<string, unknown>): Promise<Answer> {
  const name = cleanName(input.name)
  const agent = started.find(one => one.name === name)
  if (!agent) return { deny: `"${String(input.name)}" is not an agent this session started and still tracks.` }
  const lines = Math.min(200, Math.max(1, Math.round(Number(input.lines) || 40)))
  const tail = await run($, ['tail', '-n', String(lines), agent.log])
  if (tail.exitCode !== 0) return { deny: failure('Could not read the log', tail) }

  return { text: tail.stdout.trim() || '(the log is empty so far)' }
}

const answer = (given: Answer) =>
  'deny' in given ? { deny: given.deny } : { result: given.text, content: [{ type: 'text' as const, text: given.text }] }

const input = (e: unknown) => e as Record<string, unknown>

export const register: Register = (on, options) => {
  settings = readSettings(options as Record<string, unknown>)

  on('session.start', async ($, e, next) => {
    try {
      root = await $.session.root()
      sessionId = await $.session.id()
      const assigned = cleanName(await $.env.get('MORSE_AGENT'))
      isNative = assigned !== null
      me = assigned ?? settings.agentName

      await $.command.register({
        name: 'morse',
        description: 'Join the Morse room and open its pane (/morse leave to leave the room)',
        argumentHint: '[leave]',
      })
      await $.tool.register({
        name: 'roster',
        title: 'Morse roster',
        description:
          'Lists the agents in this project\'s Morse room: other AI coding sessions you can message, with what each is good at and whether it is online. Joins the room if you have not yet.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        isDeferred: false,
        isReadOnly: true,
      })
      await $.tool.register({
        name: 'send',
        title: 'Morse send',
        description:
          'Sends a message to one or more agents in the Morse room and returns at once with the thread id. Replies are delivered to you automatically, so never wait or poll after sending. Say everything the recipient needs: it cannot see your conversation or your work.',
        inputSchema: {
          type: 'object',
          properties: {
            to: {
              description: 'An agent name, a list of names, or "*" for everyone in the room',
              anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
            },
            message: { type: 'string' },
          },
          required: ['to', 'message'],
          additionalProperties: false,
        },
        isDeferred: false,
      })
      await $.tool.register({
        name: 'reply',
        title: 'Morse reply',
        description:
          'Answers on a Morse thread; it goes to whoever spoke last there. Use it for mail you were delivered. Do not reply just to acknowledge.',
        inputSchema: {
          type: 'object',
          properties: { thread_id: { type: 'string' }, message: { type: 'string' } },
          required: ['thread_id', 'message'],
          additionalProperties: false,
        },
        isDeferred: false,
      })
      await $.tool.register({
        name: 'thread',
        title: 'Morse thread',
        description: 'Re-reads one Morse conversation by its thread id.',
        inputSchema: {
          type: 'object',
          properties: { thread_id: { type: 'string' } },
          required: ['thread_id'],
          additionalProperties: false,
        },
        isDeferred: false,
        isReadOnly: true,
      })
      await $.tool.register({
        name: 'start_agent',
        title: 'Morse start agent',
        description:
          'Starts another AI coding agent as a headless session in this repository and joins it to the Morse room, to hand it work that suits it better than you. harness "codex" (the default) can generate images: name it "artist" for image assets (icons, illustrations, sprites) and it gets an artist\'s role. Give the first task here: the exact files to produce, with paths, sizes, formats and style. It works in the same folder as you and its reply is delivered to you automatically.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'The agent\'s name in the room, such as "artist"' },
            harness: { type: 'string', enum: ['codex', 'claude'] },
            task: { type: 'string', description: 'Its first task, self-contained: it sees nothing of your conversation' },
          },
          required: ['name'],
          additionalProperties: false,
        },
        isDeferred: false,
      })
      await $.tool.register({
        name: 'stop_agent',
        title: 'Morse stop agent',
        description: 'Stops an agent this session started with start_agent, once its work is done.',
        inputSchema: {
          type: 'object',
          properties: { name: { type: 'string' } },
          required: ['name'],
          additionalProperties: false,
        },
        isDeferred: false,
      })
      await $.tool.register({
        name: 'agent_log',
        title: 'Morse agent log',
        description:
          'Reads the end of the output of an agent this session started: what it is doing, or why it is stuck or silent.',
        inputSchema: {
          type: 'object',
          properties: { name: { type: 'string' }, lines: { type: 'number', description: 'How many lines, 40 by default' } },
          required: ['name'],
          additionalProperties: false,
        },
        isDeferred: false,
        isReadOnly: true,
      })

      const wasJoined = await load($)
      if (wasJoined || settings.autoJoin) await join($)
      $.clock.every(settings.pollMs, () => void tick($))
    } catch (error) {
      $.ui.toast(`morse-agents could not start: ${String(error)}`)
    }

    return next(e)
  })

  // Whether a turn of the main conversation is running decides how mail is delivered.
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) isBusy = true

    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) isBusy = false

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    // A /clear keeps the process, the room and the agents.
    if (e.reason !== 'clear') {
      try {
        if (settings.stopAgentsOnExit) await Promise.all(started.map(agent => stop($, agent)))
        await leave($)
        await $.store.delete(`session:${sessionId}`)
      } catch {
        // Nothing more to do on the way out.
      }
    }

    return next(e)
  })

  on('tool.run', { tool: 'mcp__morse-agents__roster' }, async $ => answer(await toolRoster($)))
  on('tool.run', { tool: 'mcp__morse-agents__send' }, async ($, e) => answer(await toolSend($, input(e))))
  on('tool.run', { tool: 'mcp__morse-agents__reply' }, async ($, e) => answer(await toolReply($, input(e))))
  on('tool.run', { tool: 'mcp__morse-agents__thread' }, async ($, e) => answer(await toolThread($, input(e))))
  on('tool.run', { tool: 'mcp__morse-agents__start_agent' }, async ($, e) => answer(await toolStart($, input(e))))
  on('tool.run', { tool: 'mcp__morse-agents__stop_agent' }, async ($, e) => answer(await toolStop($, input(e))))
  on('tool.run', { tool: 'mcp__morse-agents__agent_log' }, async ($, e) => answer(await toolLog($, input(e))))

  on('command.run', { command: 'morse' }, async ($, e) => {
    if (e.args.trim() === 'leave') {
      if (!isJoined) return { text: 'Not in a Morse room.' }
      await leave($)

      return {
        text: `Left room ${room}.${started.length > 0 ? ` Still running: ${started.map(one => one.name).join(', ')}.` : ''}`,
      }
    }
    const refused = await join($)
    if (refused) return { text: refused }
    await $.ui.open({ id: PANE, title: 'Morse' })
    void tick($, true)

    return { text: `In Morse room ${room} as ${me}. Mail from other agents is delivered to Claude as it arrives.` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    paneSeenAt = await $.clock.now()

    const toggle = async () => {
      if (isJoined) await leave($)
      else {
        const refused = await join($)
        if (refused) $.ui.toast(refused)
        else void tick($, true)
      }
    }
    const starting = started.filter(one => !roster.some(agent => agent.name === one.name && agent.online))
    // A name being started may still have an offline row from an earlier run.
    const others = roster.filter(agent => agent.name !== me && !starting.some(one => one.name === agent.name))

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={2}>
          <Text bold>{room === '' ? 'Morse' : room}</Text>
          <Text dimColor>{isJoined ? `you are ${me}` : 'not joined'}</Text>
          <Button key="join" label={isJoined ? 'Leave' : 'Join'} variant={isJoined ? undefined : 'primary'} onPress={toggle} />
          {isJoined && <Button key="refresh" label="Refresh" hotkey="r" onPress={() => tick($, true)} />}
        </Box>
        {lastError !== null && <Text color="red">{lastError}</Text>}
        {isJoined && others.length === 0 && starting.length === 0 && (
          <Text dimColor>Nobody else is here. Ask Claude to start an agent, or run morse join in a terminal.</Text>
        )}
        {isJoined && (others.length > 0 || starting.length > 0) && (
          <Box flexDirection="column">
            {others.map(agent => {
              const mine = started.find(one => one.name === agent.name)

              return (
                <Box key={`agent-${agent.name}`} flexDirection="row" gap={1}>
                  <Text color={agent.online ? 'green' : undefined} dimColor={!agent.online}>
                    {agent.online ? '●' : '○'}
                  </Text>
                  <Text bold={agent.online} dimColor={!agent.online}>
                    {agent.name}
                  </Text>
                  <Text wrap="truncate-end" dimColor>
                    {[agent.online ? agent.status : 'offline', agent.note, agent.role, agent.harness === 'unknown' ? null : agent.harness]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  {mine && <Button key={`stop-${agent.name}`} label="Stop" onPress={() => void stop($, mine)} />}
                </Box>
              )
            })}
            {starting.map(agent => (
              <Box key={`starting-${agent.name}`} flexDirection="row" gap={1}>
                <Text color="cyan">◌</Text>
                <Text>{agent.name}</Text>
                <Text dimColor>starting · {agent.harness}</Text>
                <Button key={`stop-${agent.name}`} label="Stop" onPress={() => void stop($, agent)} />
              </Box>
            ))}
          </Box>
        )}
        {isJoined && recent.length > 0 && (
          <Box flexDirection="column">
            <Text dimColor>Recent</Text>
            {recent.map(message => (
              <Text key={`message-${message.id}`} wrap="truncate-end" dimColor={message.kind === 'system'}>
                {message.from}
                {message.to.length > 0 ? ` → ${message.to.join(', ')}` : ''}: {firstLine(message.body)}
              </Text>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
