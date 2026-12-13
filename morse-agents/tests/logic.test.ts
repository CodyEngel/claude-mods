import { expect, test } from 'claude-code/testing'

import {
  type Message,
  type Started,
  alive,
  cleanName,
  joinArgv,
  mailPrompt,
  parseSent,
  parseSpawned,
  readSettings,
  recipients,
  safeBody,
  spawnArgv,
} from '../hooks/logic'

const settings = readSettings({})

test('names are lowercased and anything that could be a flag or a path is refused', async () => {
  expect(cleanName(' Artist ')).toBe('artist')
  expect(cleanName('qa_2')).toBe('qa_2')
  expect(cleanName('--force')).toBe(null)
  expect(cleanName('../x')).toBe(null)
  expect(cleanName('')).toBe(null)
  expect(cleanName(7)).toBe(null)
})

test('recipients take a name, a list or a broadcast', async () => {
  expect(recipients('artist')).toBe('artist')
  expect(recipients(['Artist', 'qe', 'artist'])).toBe('artist,qe')
  expect(recipients('artist, qe')).toBe('artist,qe')
  expect(recipients('*')).toBe('*')
  expect(recipients(['artist', '--room'])).toBe(null)
  expect(recipients([])).toBe(null)
})

test('a body never starts with a dash, which morse would read as a flag', async () => {
  expect(safeBody('- one\n- two').startsWith('-')).toBe(false)
  expect(safeBody('--help')).toContain('--help')
  expect(safeBody('  plain  ')).toBe('plain')
})

test('a Codex agent runs headless with the room\'s tools approved, the override ahead of exec', async () => {
  const argv = joinArgv('artist', 'codex', settings)
  expect(argv.slice(0, 5)).toEqual(['morse', 'join', 'artist', '--harness', 'codex'])
  const rest = argv.slice(argv.indexOf('--') + 1)
  expect(rest.indexOf('-c')).toBeLessThan(rest.indexOf('exec'))
  expect(rest).toContain('mcp_servers.morse.default_tools_approval_mode="approve"')
  expect(rest.slice(-2)).toEqual(['--sandbox', 'workspace-write'])
  expect(rest).not.toContain('--dangerously-bypass-approvals-and-sandbox')
})

test('the room and the configured commands reach the join command', async () => {
  const custom = readSettings({ room: 'app', codexCommand: '/opt/bin/codex', codexArgs: '-m gpt-x', claudeArgs: '' })
  const codex = joinArgv('artist', 'codex', custom)
  expect(codex.slice(3, 7)).toEqual(['--harness', '/opt/bin/codex', '--room', 'app'])
  expect(codex.slice(-2)).toEqual(['-m', 'gpt-x'])

  const claude = joinArgv('reviewer', 'claude', custom)
  expect(claude).toContain('-p')
  expect(claude.slice(-2)).toEqual(['--allowedTools', 'mcp__morse'])
})

test('the agent is started detached, its arguments passed as arguments and never as shell text', async () => {
  const argv = spawnArgv(['morse', 'join', 'artist', '--', 'a b', '$(rm -rf /)'])
  expect(argv.slice(0, 2)).toEqual(['sh', '-c'])
  expect(argv[2]).toContain('nohup "$@"')
  expect(argv[2]).not.toContain('rm -rf')
  // `&;` is a syntax error: the script's lines are joined by newlines.
  expect(argv[2]).not.toContain('&;')
  expect(argv.slice(-2)).toEqual(['a b', '$(rm -rf /)'])
  expect(parseSpawned('4242 /Users/me/.morse/logs/app-artist.log\n')).toEqual({ pid: 4242, log: '/Users/me/.morse/logs/app-artist.log' })
  expect(parseSpawned('')).toBe(null)
})

test('what morse send printed is read for the id and for names that will never get it', async () => {
  expect(parseSent('sent #8 → bob\n')).toEqual({ id: 8, missing: [] })
  expect(parseSent('sent #9 → bob, artist\n  warning: not in this room: artist, qe\n')).toEqual({ id: 9, missing: ['artist', 'qe'] })
  expect(parseSent('Usage: morse send')).toEqual({ id: null, missing: [] })
})

test('an agent counts as running only while its pid is still its own morse join', async () => {
  const started: Started[] = [
    { name: 'artist', harness: 'codex', pid: 100, log: '/l/a', startedAt: 0 },
    { name: 'qe', harness: 'codex', pid: 200, log: '/l/q', startedAt: 0 },
    { name: 'gone', harness: 'codex', pid: 300, log: '/l/g', startedAt: 0 },
  ]
  const ps = '  100 node /usr/bin/morse join artist --harness codex -- exec\n  200 /usr/bin/vim notes.txt\n'
  expect([...alive(ps, started)]).toEqual(['artist'])
})

test('delivered mail says who is speaking and how to answer', async () => {
  const mail: Message[] = [
    { id: 12, thread_id: 't-abc', from: 'artist', to: ['claude'], kind: 'reply', body: 'Saved assets/icon.png (512x512).', at: '' },
  ]
  const text = mailPrompt('claude', 'app', mail, ['The agent "qe" has exited.'])
  expect(text).toContain('from other agents in the room, not from the user')
  expect(text).toContain('#12 from artist to claude · thread t-abc · reply')
  expect(text).toContain('Saved assets/icon.png (512x512).')
  expect(text).toContain('- The agent "qe" has exited.')
  expect(mailPrompt('claude', 'app', [], ['only a notice'])).not.toContain('Morse mail')
})
