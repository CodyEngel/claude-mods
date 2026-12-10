import { type TestBody, expect, test } from 'claude-code/testing'

const SERVICE = 'app/src/main/kotlin/com/acme/app/UserService.kt'
const REPOSITORY = 'app/src/main/kotlin/com/acme/data/UserRepository.kt'

const SOURCES: Record<string, string> = {
  [SERVICE]: [
    'package com.acme.app',
    '',
    'import com.acme.data.UserRepository',
    '',
    'class UserService(private val repository: UserRepository) {',
    '    fun find(id: String): User? {',
    '        val user = repository.load(id)',
    '        return user',
    '    }',
    '}',
  ].join('\n'),
  [REPOSITORY]: [
    'package com.acme.data',
    '',
    'class UserRepository(private val db: Database) {',
    '    fun load(id: String): User? = db.query(id)',
    '}',
  ].join('\n'),
  'README.md': '# Acme\n',
  'Long.kt': Array.from({ length: 300 }, (_, index) => `val line${index + 1} = ${index + 1}`).join('\n'),
}

const pane = (bodyColumns: number) =>
  ({
    plugin: 'code-browser',
    component: 'Pane',
    requestId: 'code-browser',
    props: {
      title: 'Code',
      isFocused: true,
      bodyColumns,
      placement: 'dock',
      scroll: { offset: 0, bodyRows: 40 },
      view: {},
    },
  }) as const

type On = Parameters<TestBody>[1]

/** Stands for the engine: a repository at /repo holding SOURCES, with a working git. */
function world(on: On) {
  const commands: string[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/repo' }) as never)
  on('session.cwd', () => ({ value: '/repo' }) as never)
  on('command.register', () => ({ value: { command: 'browse' } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('fs.stat', ($, e) => {
    const text = SOURCES[e.path.replace('/repo/', '')]
    if (text === undefined) throw new Error(`no such file: ${e.path}`)

    return { value: { kind: 'file', size: text.length, mtimeMs: 0, isLink: false } } as never
  })
  on('fs.read', ($, e) => ({ value: SOURCES[e.path.replace('/repo/', '')] ?? '' }) as never)
  on('process.run', ($, e) => {
    const argv = [...e.argv]
    const line = argv.join(' ')
    commands.push(line)
    const ok = (stdout = '', exitCode = 0) => ({ value: { exitCode, stdout, stderr: '' } }) as never
    if (line.startsWith('git rev-parse')) return ok('true\n')
    if (line.startsWith('git ls-files')) return ok(`${Object.keys(SOURCES).join('\0')}\0`)
    if (line.startsWith('git grep')) {
      // A stand-in for grep: every line that mentions the last word of the pattern.
      const isFixed = argv.includes('-F')
      const pattern = argv[argv.indexOf('-e') + 1] ?? ''
      const name = isFixed ? pattern : (/\)\?([A-Za-z_]\w*)\(/.exec(pattern)?.[1] ?? '')
      const hits: string[] = []
      for (const [path, text] of Object.entries(SOURCES)) {
        text.split('\n').forEach((source, index) => {
          if (new RegExp(`\\b${name}\\b`).test(source)) hits.push(`${path}:${index + 1}:${source}`)
        })
      }

      return ok(hits.join('\n'), hits.length === 0 ? 1 : 0)
    }

    return ok()
  })

  return commands
}

// Where things are in the file panel's region: the title on row 0, a spare row
// for "more above" on row 1, then the rows. A result list has a row leading
// back to the files under its title, so its rows start one further down.
const TREE_ROW = 2
const HIT_ROW = 3
// The code's gutter is 4 cells wide for a ten-line file (5 for one of 300).
const GUTTER = 4
const clickList = (y: number) => ({ type: 'up', x: 6, y, button: 'left', in: 'list' }) as const
const clickCode = (line: string, word: string, y: number) =>
  ({ type: 'up', x: GUTTER + line.indexOf(word) + 1, y, button: 'left', in: 'code' }) as const

test('the tree stays beside the code: it opens a file, a click on a class jumps to its file, and back returns', async ($, on) => {
  const commands = world(on)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...pane(130), surface: 'terminal' })

  // The tree starts folded, the package chain as one row, folders first.
  expect(commands.some(command => command.startsWith('git ls-files'))).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^FILES$/, in: 'list' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /app\/src\/main\/kotlin\/com\/acme/, in: 'list' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /README\.md/, in: 'list' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /No file open/ })).toBeDefined()

  await ui.pointer(clickList(TREE_ROW)) // com/acme opens: app, data
  await ui.pointer(clickList(TREE_ROW + 1)) // app opens: UserService.kt
  expect(await ui.find({ type: 'Text', text: /UserService\.kt/, in: 'list' })).toBeDefined()
  await ui.pointer(clickList(TREE_ROW + 2))

  // The code is drawn by the viewer beside the tree, which is still there.
  expect(await ui.find({ key: 'code' })).toBeDefined()
  expect(await ui.find({ key: 'list' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /class/, in: 'code' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^UserService\.kt$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^lines 1–10 of 10$/ })).toBeDefined()

  // Row 4: `class UserService(private val repository: UserRepository) {`.
  await ui.pointer(clickCode(SOURCES[SERVICE]!.split('\n')[4]!, 'UserRepository', 4))
  expect(await ui.find({ type: 'Text', text: /^UserRepository\.kt$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /UserRepository: class in/ })).toBeDefined()
  // The tree followed: the file's folder is open and its row is there.
  expect(await ui.find({ type: 'Text', text: /UserRepository\.kt/, in: 'list' })).toBeDefined()

  // Back returns to where the click was made; forward goes there again.
  await ui.press({ key: 'back' })
  expect(await ui.find({ type: 'Text', text: /^UserService\.kt$/ })).toBeDefined()
  await ui.key({ key: ']', in: 'code' })
  expect(await ui.find({ type: 'Text', text: /^UserRepository\.kt$/ })).toBeDefined()

  // The file panel folds away and comes back.
  await ui.press({ key: 'files' })
  expect(await ui.find({ key: 'list' })).toBeUndefined()
  expect(await ui.find({ key: 'code' })).toBeDefined()
  await ui.press({ key: 'files' })
  expect(await ui.find({ key: 'list' })).toBeDefined()
  await ui.unmount()
})

test('a click on a variable goes to its declaration, and on a member to the receiver type', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...pane(130), surface: 'desktop' })
  await ui.input({ key: 'query', text: 'UserService' })
  expect(await ui.find({ type: 'Text', text: /^UserService\.kt$/ })).toBeDefined()

  const lines = SOURCES[SERVICE]!.split('\n')
  // `return user` on row 7: the local declared on row 6.
  await ui.pointer(clickCode(lines[7]!, 'user', 7))
  expect(await ui.find({ type: 'Text', text: /user: declared on line 7/ })).toBeDefined()

  // `repository.load(id)` on row 6: load is a member of UserRepository, in another file.
  await ui.pointer(clickCode(lines[6]!, 'load', 6))
  expect(await ui.find({ type: 'Text', text: /^UserRepository\.kt$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /load: fun in/ })).toBeDefined()
  await ui.unmount()
})

test('search and the outline list in the file panel, with the code still beside them', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...pane(130), surface: 'terminal' })

  // Typing filters the file names without running anything.
  await ui.input({ key: 'query', text: 'user', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /Files matching user/, in: 'list' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /UserService\.kt/, in: 'list' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /UserRepository\.kt/, in: 'list' })).toBeDefined()
  await ui.pointer(clickList(HIT_ROW))
  // The results stay in the panel while the file they led to shows beside them.
  expect(await ui.find({ key: 'code' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Files matching user/, in: 'list' })).toBeDefined()

  await ui.press({ key: 'outline' })
  expect(await ui.find({ type: 'Text', text: /Outline of/, in: 'list' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^\s*(class|fun) /, in: 'list' })).toBeDefined()
  // The row under the title leads back to the tree.
  await ui.pointer(clickList(1))
  expect(await ui.find({ type: 'Text', text: /^FILES$/, in: 'list' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /README\.md/, in: 'list' })).toBeDefined()
  await ui.unmount()
})

test('a pane too narrow for both shows one panel at a time', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...pane(50), surface: 'terminal' })
  expect(await ui.find({ key: 'list' })).toBeDefined()
  await ui.input({ key: 'query', text: 'README.md' })
  expect(await ui.find({ key: 'code' })).toBeDefined()
  expect(await ui.find({ key: 'list' })).toBeUndefined()
  await ui.press({ key: 'files' })
  expect(await ui.find({ key: 'list' })).toBeDefined()
  expect(await ui.find({ key: 'code' })).toBeUndefined()
  await ui.unmount()
})

test('a long file is drawn a window at a time, moved by the pager and the keys', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...pane(130), surface: 'terminal' })
  await ui.input({ key: 'query', text: 'Long.kt' })

  // 40 body rows less the seven around the code: 33 lines of the 300, never the whole file.
  expect(await ui.find({ type: 'Text', text: /^lines 1–33 of 300$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /line33\b/, in: 'code' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /line34\b/, in: 'code' })).toBeUndefined()

  await ui.press({ key: 'page-down' })
  expect(await ui.find({ type: 'Text', text: /^lines 32–64 of 300$/ })).toBeDefined()
  await ui.key({ key: 'j', in: 'code' })
  expect(await ui.find({ type: 'Text', text: /^lines 33–65 of 300$/ })).toBeDefined()
  await ui.key({ key: 'end', in: 'code' })
  expect(await ui.find({ type: 'Text', text: /line300\b/, in: 'code' })).toBeDefined()
  await ui.key({ key: 'home', in: 'code' })
  expect(await ui.find({ type: 'Text', text: /^lines 1–33 of 300$/ })).toBeDefined()

  // path:line goes straight to a line and marks it.
  await ui.input({ key: 'query', text: 'Long.kt:150' })
  expect(await ui.find({ type: 'Text', text: /line150\b/, in: 'code' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /▸/, in: 'code' })).toBeDefined()
  await ui.unmount()
})

test('where no pointer reaches, the tree is buttons and the engine highlights the file', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/repo', surface: 'vscode', isInteractive: true })
  const ui = await $.ui.mount({ ...pane(130), surface: 'vscode' })
  expect(await ui.find({ key: 'tree:README.md' })).toBeDefined()
  await ui.press({ key: 'tree:app/src/main/kotlin/com/acme' })
  await ui.press({ key: 'tree:app/src/main/kotlin/com/acme/data' })
  await ui.press({ key: `tree:${REPOSITORY}` })
  const code = await ui.find({ type: 'Code' })
  expect(code?.props.path).toBe(REPOSITORY)
  // The tree is still beside it.
  expect(await ui.find({ key: 'tree:README.md' })).toBeDefined()
  await ui.unmount()
})
