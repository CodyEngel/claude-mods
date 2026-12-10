import type { ButtonProps, Hook, Register } from 'claude-code'

import type { ListProps, ListRow } from './list'
import {
  type Candidate,
  type Dir,
  type Family,
  type GrepLine,
  type Row,
  type TreeRow,
  baseName,
  buildTree,
  classifyDefinitions,
  codeColumn,
  definitionGrepPattern,
  definitionMatcher,
  dirName,
  flattenTree,
  importHints,
  inferType,
  isMemberAccess,
  lexFile,
  nameOf,
  outline,
  parseGrep,
  rankDefinitions,
  receiverOf,
  resolveLocal,
  revealPath,
  searchFiles,
  stem,
  tokenAt,
} from './logic'

type Api = Parameters<Hook<'session.start'>>[0]

const PANE = 'code-browser'
const VIEWER = 'code'
const MAX_FILE_BYTES = 1_500_000
const MAX_WALKED_FILES = 8000
const MAX_HITS = 400
const MAX_COLUMNS = 400
const LIST = 'list'
// From this many columns the file panel and the code show side by side.
const SIDE_BY_SIDE = 64
// Cells of padding at the pane's left and right edges (`md` on the terminal).
const PAD_X = 2
const SKIPPED_DIRS = new Set([
  '.git', 'node_modules', 'build', 'dist', 'out', 'target', '.gradle', '.idea', '__pycache__', '.venv', 'venv', 'Pods',
  'DerivedData', '.next', '.cache',
])
const HINT = 'Click a symbol to jump to its definition · click a declaration to list its usages'

type Opened = { path: string; lines: string[]; rows: Row[]; family: Family }
/** One row of a results list: a place to go, `line` -1 for a whole file. */
type Hit = { path: string; line: number; label: string; detail: string; depth?: number }
type Place = { path: string; top: number }

// Module state, as the other mods here keep it: gone on a reload, which only
// costs the open file.
let settings = { autoOpen: false, columns: 130 }
let root = ''
let isRepo = false
let isLoaded = false
let loading: Promise<void> | null = null
let files: string[] = []
let fileSet = new Set<string>()
let tree = new Map<string, Dir>()
const expanded = new Set<string>()
let opened: Opened | null = null
let top = 0
let mark = -1
let panel: 'tree' | 'results' = 'tree'
// Which of the two a pane too narrow for both shows.
let view: 'list' | 'code' = 'list'
// Whether the person folded the file panel away, in a pane wide enough for both.
let isListHidden = false
let listTop = 0
let hits: Hit[] = []
let hitsTitle = ''
let status = ''
let query = ''
const past: Place[] = []
const ahead: Place[] = []
let hasViewerFault = false
// What the last drawing laid out, for the scroll and key handlers.
let layout = { isWide: false, showsList: true, showsCode: false, listEdge: 0, codeRows: 30, listRows: 28, bodyRows: 0, trim: 0 }

const abs = (path: string) => (root === '' ? path : `${root}/${path}`)
const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value))
const why = (error: unknown) => (error instanceof Error ? error.message : String(error))

function cut(text: string, room: number) {
  if (text.length <= room) return text
  const keep = Math.max(2, room - 1)
  const head = Math.ceil(keep / 2)

  return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`
}

async function walk($: Api): Promise<string[]> {
  const found: string[] = []
  const queue = ['']
  for (let dir = queue.shift(); dir !== undefined && found.length < MAX_WALKED_FILES; dir = queue.shift()) {
    const entries = await $.fs.list(abs(dir)).catch(() => [])
    for (const entry of entries) {
      const path = dir === '' ? entry.name : `${dir}/${entry.name}`
      if (entry.kind === 'dir' && !SKIPPED_DIRS.has(entry.name)) queue.push(path)
      else if (entry.kind === 'file') found.push(path)
    }
  }

  return found
}

async function loadFiles($: Api) {
  root = await $.session.root().catch(() => $.session.cwd())
  const inside = await $.process.run(['git', 'rev-parse', '--is-inside-work-tree'], { cwd: root, timeoutMs: 10_000 }).catch(() => null)
  isRepo = inside?.exitCode === 0 && inside.stdout.trim() === 'true'
  let listed: string[] = []
  if (isRepo) {
    const tracked = await $.process
      .run(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, timeoutMs: 60_000 })
      .catch(() => null)
    if (tracked?.exitCode === 0) listed = tracked.stdout.split('\0').filter(path => path !== '')
  }
  if (listed.length === 0) listed = await walk($)
  files = [...new Set(listed)].sort()
  fileSet = new Set(files)
  tree = buildTree(files)
  isLoaded = true
}

function load($: Api): Promise<void> {
  if (isLoaded) return Promise.resolve()
  loading ??= loadFiles($)
    .catch(error => {
      status = `Could not list the files: ${why(error)}`
    })
    .finally(() => {
      loading = null
      $.ui.invalidate('ui.render')
    })

  return loading
}

function treeRows(): TreeRow[] {
  return flattenTree(tree, expanded)
}

function showInList(path: string) {
  revealPath(tree, expanded, path)
  if (panel !== 'tree') return
  const index = treeRows().findIndex(row => row.path === path)
  if (index >= 0 && (index < listTop || index >= listTop + layout.listRows)) listTop = Math.max(0, index - Math.floor(layout.listRows / 2))
}

function remember() {
  if (!opened) return
  past.push({ path: opened.path, top })
  if (past.length > 100) past.shift()
  ahead.length = 0
}

function place(line: number) {
  mark = line
  const last = Math.max(0, (opened?.lines.length ?? 0) - 1)
  top = line < 0 ? 0 : clamp(line - Math.floor(layout.codeRows / 3), 0, last)
}

async function readSource($: Api, path: string): Promise<Opened | string> {
  try {
    const stat = await $.fs.stat(abs(path))
    if (stat.kind !== 'file') return `${path} is not a file`
    if (stat.size > MAX_FILE_BYTES) return `${path} is too large to show (${Math.round(stat.size / 1024)} KB)`
    const text = await $.fs.read(abs(path))
    if (text.includes('\u0000')) return `${path} is a binary file`

    return { path, ...lexFile(text, path) }
  } catch (error) {
    return `Could not open ${path}: ${why(error)}`
  }
}

/** Shows a file, at a line when one is given; `false` leaves a reason in the status row. */
async function openFile($: Api, path: string, line = -1, isJump = true): Promise<boolean> {
  if (opened?.path !== path) {
    const source = await readSource($, path)
    if (typeof source === 'string') {
      status = source

      return false
    }
    if (isJump) remember()
    opened = source
  } else if (isJump) remember()
  place(line)
  showInList(path)
  view = 'code'
  status = ''

  return true
}

async function revisit($: Api, from: Place[], to: Place[]) {
  const target = from.pop()
  if (!target) return
  if (opened) to.push({ path: opened.path, top })
  if (await openFile($, target.path, -1, false)) top = clamp(target.top, 0, Math.max(0, (opened?.lines.length ?? 1) - 1))
}

function scrollCode(by: number) {
  if (!opened) return
  top = clamp(top + by, 0, Math.max(0, opened.lines.length - Math.max(1, layout.codeRows - 2)))
}

function listLength() {
  return panel === 'tree' ? treeRows().length : hits.length
}

function scrollList(by: number) {
  listTop = clamp(listTop + by, 0, Math.max(0, listLength() - layout.listRows))
}

function showHits(title: string, list: Hit[]) {
  hits = list.slice(0, MAX_HITS)
  hitsTitle = list.length > MAX_HITS ? `${title} (first ${MAX_HITS})` : title
  panel = 'results'
  view = 'list'
  isListHidden = false
  listTop = 0
}

function showTree() {
  panel = 'tree'
  view = 'list'
  isListHidden = false
  listTop = 0
  if (opened) showInList(opened.path)
}

/** Acts on the row at `index` of the list as it stands: opens a file or a result, folds a folder. */
async function pick($: Api, index: number) {
  if (panel === 'results') {
    const hit = hits[index]
    if (hit) await openFile($, hit.path, hit.line)

    return
  }
  const row = treeRows()[index]
  if (!row) return
  if (!row.isDir) await openFile($, row.path)
  else if (row.isExpanded) expanded.delete(row.path)
  else expanded.add(row.path)
}

async function grep($: Api, args: string[]): Promise<GrepLine[]> {
  const init = { cwd: root, timeoutMs: 20_000 }
  const git = isRepo ? ['--untracked'] : ['--no-index', '--exclude-standard']
  let ran = await $.process.run(['git', 'grep', '-n', '-I', '--no-color', ...git, ...args, '--', '.'], init).catch(() => null)
  // git grep exits 1 for no match; anything else means it could not search.
  if (ran === null || ran.exitCode > 1) {
    const skipped = [...SKIPPED_DIRS].map(dir => `--exclude-dir=${dir}`)
    ran = await $.process.run(['grep', '-rnI', ...skipped, ...args, '.'], init).catch(() => null)
  }

  return ran ? parseGrep(ran.stdout) : []
}

const findDefinitions = async ($: Api, name: string) =>
  classifyDefinitions(await grep($, ['-E', '-e', definitionGrepPattern(name)]), name)

const lineHit = (found: GrepLine, detail = found.text.trim()): Hit => ({
  path: found.path,
  line: found.line,
  label: `${baseName(found.path)}:${found.line + 1}`,
  detail: cut(detail, 90),
})

async function showUsages($: Api, name: string) {
  const here = opened?.path
  const found = await grep($, ['-w', '-F', '-e', name])
  found.sort((a, b) => Number(b.path === here) - Number(a.path === here) || a.path.localeCompare(b.path) || a.line - b.line)
  if (found.length === 0) status = `No other mention of ${name} in this project`
  else showHits(`${found.length} usage${found.length === 1 ? '' : 's'} of ${name}`, found.map(one => lineHit(one)))
}

/** Opens `path` at its declaration of `name`, or at its first mention when asked to settle for one. */
async function jumpInto($: Api, path: string, name: string, orMention = false): Promise<boolean> {
  const source = opened?.path === path ? opened : await readSource($, path)
  if (typeof source === 'string') return false
  const isDefinition = definitionMatcher(name, source.family)
  let line = source.lines.findIndex((text, index) => isDefinition(text) !== null && codeColumn(source.rows[index], text, name) >= 0)
  if (line < 0 && orMention) line = source.lines.findIndex((text, index) => codeColumn(source.rows[index], text, name) >= 0)

  return line >= 0 && openFile($, path, line)
}

/** A member no declaration was found for: look in the file of the type it hangs off. */
async function jumpIntoType($: Api, type: string, member: string): Promise<boolean> {
  const homes = files.filter(path => stem(path) === type)
  if (homes.length === 0) {
    const declared = (await findDefinitions($, type)).map(one => one.path)
    homes.push(...new Set(declared))
  }
  for (const path of homes.slice(0, 5)) if (await jumpInto($, path, member, true)) return true

  return false
}

async function goToDefinition($: Api, at: number, col: number) {
  const file = opened
  const row = file?.rows[at]
  const tok = tokenAt(row, col)
  if (!file || !row || !tok) return
  const name = nameOf(row, tok)
  if (name === '') return
  const isMember = isMemberAccess(row, tok)

  if (!isMember) {
    const local = resolveLocal(file.lines, file.rows, name, at, file.family)
    if (local) {
      // A click on the declaration itself asks who uses it.
      if (local.line === at && local.col >= tok[0] && local.col < tok[1]) return showUsages($, name)
      remember()
      place(local.line)
      status = `${name}: declared on line ${local.line + 1}`

      return
    }
  }

  const hints = importHints(file.lines, name, file.family, file.path, fileSet)
  for (const path of hints.files) if (await jumpInto($, path, hints.name)) return
  const receiver = isMember ? receiverOf(row, tok) : undefined
  const typeHint = hints.owner ?? (receiver === undefined ? undefined : inferType(file.lines, file.rows, receiver, at, file.family))

  const found = await findDefinitions($, hints.name)
  const elsewhere = found.filter(one => !(one.path === file.path && one.line === at))
  if (elsewhere.length === 0) {
    if (found.length > 0) return showUsages($, name)
    if (typeHint !== undefined && typeHint !== name && (await jumpIntoType($, typeHint, hints.name))) return
    if (hints.at !== undefined) {
      remember()
      place(hints.at)
      status = `${name} is imported from outside this project`
    } else status = `No definition of ${name} found in this project`

    return
  }

  const { ranked, isConfident } = rankDefinitions(elsewhere, {
    name: hints.name,
    fromPath: file.path,
    ...(hints.dir === undefined ? {} : { dir: hints.dir }),
    dirs: hints.dirs,
    ...(typeHint === undefined ? {} : { typeHint }),
    wantsType: /^[A-Z]/.test(name),
    wantsCall: /^\s*\(/.test(row.s.slice(tok[1])),
  })
  const best = ranked[0]
  if (isConfident && best) {
    if (await openFile($, best.path, best.line)) status = `${name}: ${best.kind} in ${best.path}`
  } else showHits(`${ranked.length} definitions of ${name}`, ranked.map(definitionHit))
}

const definitionHit = (found: Candidate): Hit => ({ ...lineHit(found), label: `${found.kind} · ${baseName(found.path)}:${found.line + 1}` })

const fileHit = (path: string): Hit => ({ path, line: -1, label: baseName(path), detail: dirName(path) })

async function search($: Api, text: string) {
  const wanted = text.trim()
  query = wanted
  if (wanted === '') return showTree()
  // `path/to/File.kt:120` goes straight there.
  const placed = /^(.+?):(\d+)$/.exec(wanted)
  if (placed && fileSet.has(placed[1]!)) {
    await openFile($, placed[1]!, Number(placed[2]) - 1)

    return
  }
  let found = searchFiles(files, wanted).map(fileHit)
  if (/^[A-Za-z_$][\w$]*$/.test(wanted)) {
    const isType = /^[A-Z]/.test(wanted)
    const declared = await findDefinitions($, wanted)
    const { ranked } = rankDefinitions(declared, { name: wanted, fromPath: opened?.path ?? '', dirs: [], wantsType: isType, wantsCall: false })
    // A file that holds a declaration is listed once, as the declaration.
    const homes = new Set(ranked.map(one => one.path))
    const others = found.filter(hit => !homes.has(hit.path))
    const definitions = ranked.map(definitionHit)
    found = isType ? [...definitions, ...others] : [...others, ...definitions]
  }
  const only = found.length === 1 ? found[0] : undefined
  if (only) await openFile($, only.path, only.line)
  else if (found.length === 0) status = `Nothing matches ${wanted}`
  else showHits(`${found.length} match${found.length === 1 ? '' : 'es'} for ${wanted}`, found)
}

function showOutline() {
  if (!opened) {
    status = 'Open a file to see its outline'

    return
  }
  const { path, lines, rows, family } = opened
  const declared = outline(lines, rows, family)
  if (declared.length === 0) {
    status = `No declarations found in ${baseName(path)}`

    return
  }
  showHits(
    `Outline of ${baseName(path)}`,
    declared.map(one => ({ path, line: one.line, label: `${one.kind} ${one.name}`, detail: `${one.line + 1}`, depth: Math.min(6, Math.floor(one.indent / 4)) })),
  )
}

function openPane($: Api, isFull = false) {
  return $.ui.open({ id: PANE, title: 'Code', columns: settings.columns, focus: true, ...(isFull ? { placement: 'full' as const } : {}) })
}

export const register: Register = (on, options) => {
  settings = {
    autoOpen: options.autoOpen === true,
    columns: clamp(Number(options.columns ?? 130) || 130, 40, 240),
  }

  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({
        name: 'browse',
        description: 'Browse the project: highlighted files, click a symbol to jump to its definition',
        argumentHint: '[file, symbol or "full"]',
      })
      if (settings.autoOpen) {
        void load($)
        void openPane($)
      }
    } catch (error) {
      $.ui.toast(`code-browser could not start: ${why(error)}`)
    }

    return next(e)
  })

  on('command.run', { command: 'browse' }, async ($, e) => {
    await load($)
    const wanted = e.args.trim()
    const isFull = wanted === 'full'
    await openPane($, isFull)
    if (!isFull && wanted !== '') await search($, wanted)
    $.ui.invalidate('ui.render')

    return { text: `Browsing ${root}${!isFull && wanted !== '' ? ` for ${wanted}` : ''}.` }
  })

  // The code view posts the person's clicks and keys.
  on('ui.message', { element: VIEWER }, async ($, e, next) => {
    const data = e.data as { t?: unknown; line?: unknown; col?: unknown; by?: unknown } | null
    if (data === null || typeof data !== 'object') return next(e)
    if (data.t === 'go' && typeof data.line === 'number' && typeof data.col === 'number') {
      status = ''
      await goToDefinition($, data.line, data.col).catch(error => {
        status = `Could not look that up: ${why(error)}`
      })
    } else if (data.t === 'scroll' && typeof data.by === 'number') scrollCode(Math.trunc(data.by))
    else if (data.t === 'back') await revisit($, past, ahead)
    else if (data.t === 'forward') await revisit($, ahead, past)
    $.ui.invalidate('ui.render')

    return next(e)
  })

  // The file panel posts the row the person clicked, counted from the first one it was handed.
  on('ui.message', { element: LIST }, async ($, e, next) => {
    const data = e.data as { t?: unknown; index?: unknown; by?: unknown } | null
    if (data === null || typeof data !== 'object') return next(e)
    status = ''
    if (data.t === 'pick' && typeof data.index === 'number') {
      await pick($, listTop + Math.trunc(data.index)).catch(error => {
        status = why(error)
      })
    } else if (data.t === 'scroll' && typeof data.by === 'number') scrollList(Math.trunc(data.by))
    else if (data.t === 'files') showTree()
    $.ui.invalidate('ui.render')

    return next(e)
  })

  // A view could not run here: fall back to the engine's own code block and buttons.
  on('ui.fault', async ($, e, next) => {
    hasViewerFault = true
    $.ui.invalidate('ui.render')

    return next(e)
  })

  // The pane's tree always fits its window, so the wheel moves our own rows:
  // the file panel's when the pointer is over it, the code's otherwise.
  on('ui.scroll', { requestId: PANE }, ($, e, next) => {
    if (e.origin.kind !== 'person') return next(e)
    // What we drew came out taller or shorter than the window: draw to fit from now on.
    const over = e.contentRows - e.bodyRows
    if (over > 0) layout.trim = Math.min(24, layout.trim + over)
    else if (over < -1) layout.trim = Math.max(-12, layout.trim + over + 1)
    const isOverList = layout.showsList && (!layout.showsCode || (e.pointer !== undefined && e.pointer.column <= layout.listEdge))
    if (isOverList) scrollList(e.by)
    else scrollCode(e.by)
    $.ui.invalidate('ui.render')

    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Code, Input, Text } = $.ui.resolve(e)
    const redraw = () => $.ui.invalidate('ui.render')
    if (!isLoaded) void load($)

    if (e.props.placement === 'widget') {
      return <Text wrap="truncate-start">{opened ? `${opened.path}:${top + 1}` : 'Code browser'}</Text>
    }

    const hasPointer = (e.surface === 'terminal' || e.surface === 'desktop') && !hasViewerFault
    const columns = e.props.bodyColumns ?? e.viewport?.columns ?? 100
    const bodyRows = e.props.scroll?.bodyRows || Math.max(12, (e.viewport?.rows ?? 40) - 4)
    if (bodyRows !== layout.bodyRows) layout = { ...layout, bodyRows, trim: 0 }
    // Rows around the code itself: the toolbar, the search field, a gap, the
    // panel's frame and title, the status row. A desktop's controls are taller.
    const chrome = e.surface === 'terminal' ? 7 : 10
    const inner = Math.max(30, columns - PAD_X * 2)
    const isWide = inner >= SIDE_BY_SIDE
    const codeRows = clamp(bodyRows - chrome - layout.trim, 6, 120)
    // Each panel holds a title row and then its rows.
    const panelRows = codeRows + 1
    const showsList = opened === null || (isWide ? !isListHidden : view === 'list')
    const showsCode = isWide || !showsList
    const listWidth = isWide ? clamp(Math.round(inner * 0.3), 26, 42) : inner
    const codeWidth = isWide && showsList ? inner - listWidth - 1 : inner
    // Under the title: a row leading back to the files, and one each for what is above and below.
    const listRows = Math.max(3, panelRows - 3 - (panel === 'results' ? 1 : 0))
    layout = { ...layout, isWide, showsList, showsCode, listEdge: PAD_X + listWidth, codeRows, listRows }

    const act = (work: () => unknown | Promise<unknown>) => async () => {
      status = ''
      try {
        await work()
      } catch (error) {
        status = why(error)
      }
      redraw()
    }
    const quiet = (isQuiet: boolean): Pick<ButtonProps, 'dimColor'> => (isQuiet ? { dimColor: true } : {})

    const total = opened?.lines.length ?? 0
    const step = Math.max(1, codeRows - 2)
    const toolbar = (
      <Box flexDirection="row" gap="sm" alignItems="center">
        <Button key="back" label="←" hotkey="[" {...quiet(past.length === 0)} onPress={act(() => revisit($, past, ahead))} />
        <Button key="forward" label="→" hotkey="]" {...quiet(ahead.length === 0)} onPress={act(() => revisit($, ahead, past))} />
        <Button key="page-up" label="▲" hotkey="p" {...quiet(top === 0)} onPress={act(() => scrollCode(-step))} />
        <Button key="page-down" label="▼" hotkey="n" {...quiet(top + codeRows >= total)} onPress={act(() => scrollCode(step))} />
        <Button key="outline" label="Outline" hotkey="o" {...quiet(opened === null)} onPress={act(showOutline)} />
        <Button
          key="files"
          label={isWide ? (showsList ? 'Hide files' : 'Show files') : showsList ? 'Code' : 'Files'}
          hotkey="f"
          {...quiet(opened === null)}
          onPress={act(() => {
            if (isWide) isListHidden = !isListHidden
            else if (showsList && opened !== null) view = 'code'
            else showTree()
          })}
        />
        {isWide && opened !== null && (
          <Button key="copy" label="Copy path" dimColor onPress={press => $.ui.copy({ text: opened?.path ?? '', surface: press.surface })} />
        )}
      </Box>
    )

    const field = (
      <Input
        key="query"
        placeholder="Go to a file or symbol, or path:line"
        submitLabel="search"
        value={query}
        onInput={value => {
          query = value
          const wanted = value.trim()
          // As the person types, only the file names: no process is run per key.
          if (wanted.length >= 2) showHits(`Files matching ${wanted}`, searchFiles(files, wanted).map(fileHit))
          else if (panel === 'results') showTree()
          redraw()
        }}
        onSubmit={value => act(() => search($, value))()}
      />
    )

    const length = listLength()
    listTop = clamp(listTop, 0, Math.max(0, length - listRows))
    const listEnd = Math.min(length, listTop + listRows)
    const listTitle = panel === 'results' ? hitsTitle : 'FILES'
    const listEmpty = !isLoaded ? 'Listing the files…' : panel === 'tree' ? 'No files here.' : 'Nothing found.'
    const shownTree = panel === 'tree' ? treeRows().slice(listTop, listEnd) : []
    const shownHits = panel === 'results' ? hits.slice(listTop, listEnd) : []

    let listBody
    if (hasPointer) {
      const { Client } = $.ui.resolve(e)
      const rows: ListRow[] =
        panel === 'tree'
          ? shownTree.map(row => ({
              l: row.label,
              x: row.depth,
              ...(row.isDir ? { g: row.isExpanded ? '▾' : '▸' } : {}),
              ...(!row.isDir && row.path === opened?.path ? { c: true as const } : {}),
            }))
          : shownHits.map(hit => ({ l: hit.label, d: hit.detail, x: hit.depth ?? 0 }))
      const props: ListProps = {
        title: listTitle,
        back: panel === 'results',
        rows,
        above: listTop,
        below: length - listEnd,
        room: listRows,
        empty: listEmpty,
      }
      listBody = (
        <Box mono flexDirection="column">
          <Client key={LIST} module="./list.tsx" props={props} width="100%" height={panelRows} />
        </Box>
      )
    } else {
      // No pointer here: the same rows as buttons.
      const room = listWidth - 6
      const pager = (key: string, label: string, by: number) => (
        <Button key={key} plain dimColor label={label} onPress={act(() => scrollList(by))} />
      )
      listBody = (
        <Box flexDirection="column">
          <Text weight="semibold" dimColor={panel === 'tree'} wrap="truncate-end">
            {listTitle}
          </Text>
          {panel === 'results' && <Button key="all-files" plain label="‹ All files" onPress={act(showTree)} />}
          {length === 0 && <Text dimColor>{listEmpty}</Text>}
          {listTop > 0 && pager('list-up', `↑ ${listTop} more`, -listRows)}
          {shownTree.map(row => (
            <Box paddingLeft={row.depth * 2}>
              <Button key={`tree:${row.path}`} plain label={row.label} onPress={act(() => pick($, treeRows().findIndex(one => one.path === row.path)))}>
                {row.isDir ? (row.isExpanded ? '▾ ' : '▸ ') : '  '}
                {!row.isDir && row.path === opened?.path ? (
                  <Text color="claude" weight="bold">
                    {cut(row.label, Math.max(8, room - row.depth * 2))}
                  </Text>
                ) : (
                  cut(row.label, Math.max(8, room - row.depth * 2))
                )}
              </Button>
            </Box>
          ))}
          {shownHits.map((hit, index) => (
            <Box paddingLeft={(hit.depth ?? 0) * 2}>
              <Button key={`hit:${listTop + index}`} plain label={`${hit.label} ${hit.detail}`} onPress={act(() => pick($, listTop + index))}>
                {cut(hit.label, Math.max(8, room))}
                {hit.detail !== '' && <Text dimColor> {cut(hit.detail, Math.max(0, room - hit.label.length - 1))}</Text>}
              </Button>
            </Box>
          ))}
          {listEnd < length && pager('list-down', `↓ ${length - listEnd} more`, listRows)}
        </Box>
      )
    }
    const listPanel = (
      <Box
        flexDirection="column"
        borderStyle="round"
        borderDimColor
        paddingX="sm"
        flexShrink={0}
        {...(isWide ? { width: listWidth } : { flexGrow: 1 })}
      >
        {listBody}
      </Box>
    )

    let codeBody
    if (opened === null) {
      codeBody = (
        <Box flexDirection="column" height={panelRows} justifyContent="center" alignItems="center" gap={1}>
          <Text weight="semibold">No file open</Text>
          <Text dimColor>{isLoaded ? 'Pick a file from the list, or search for a file or symbol above.' : 'Listing the files…'}</Text>
        </Box>
      )
    } else {
      const { path, rows } = opened
      top = clamp(top, 0, Math.max(0, total - 1))
      const shown = rows.slice(top, top + codeRows)
      const range = `lines ${top + 1}–${Math.min(total, top + codeRows)} of ${total}`
      const name = baseName(path)
      const dir = dirName(path)
      const dirRoom = Math.max(0, codeWidth - 8 - range.length - name.length)
      let source
      if (hasPointer) {
        const { Client } = $.ui.resolve(e)
        const lines = shown.map((row, index) => ({
          n: top + index,
          s: row.s.slice(0, MAX_COLUMNS),
          t: row.t.filter(tok => tok[0] < MAX_COLUMNS),
        }))
        source = (
          <Box mono flexDirection="column">
            <Client key={VIEWER} module="./viewer.tsx" props={{ file: path, total, mark, lines }} width="100%" height={codeRows} />
          </Box>
        )
      } else {
        // No pointer here: the engine's own highlighter, and the search field to get around.
        source = <Code source={shown.map(row => row.s).join('\n')} path={path} startLine={top + 1} wrap="truncate-end" />
      }
      codeBody = (
        <Box flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" gap={2}>
            <Text wrap="truncate-end">
              {dir !== '' && dirRoom >= 4 && <Text dimColor>{`${cut(dir, dirRoom)}/`}</Text>}
              <Text weight="bold">{name}</Text>
            </Text>
            <Box flexShrink={0}>
              <Text dimColor>{range}</Text>
            </Box>
          </Box>
          {source}
        </Box>
      )
    }
    const codePanel = (
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX="sm" flexGrow={1}>
        {codeBody}
      </Box>
    )

    return (
      <Box flexDirection="column" paddingX="md" paddingY="sm" gap="md">
        <Box flexDirection="column" gap="sm">
          {toolbar}
          {field}
        </Box>
        <Box flexDirection="column">
          <Box flexDirection="row" gap={1}>
            {showsList && listPanel}
            {showsCode && codePanel}
          </Box>
          <Box paddingX="sm">
            <Text dimColor={status === ''} wrap="truncate-end">
              {status !== '' ? status : HINT}
            </Text>
          </Box>
        </Box>
      </Box>
    )
  })
}
