import { expect, test } from 'claude-code/testing'

import {
  FN,
  KW,
  STR,
  TYPE,
  buildTree,
  classifyDefinitions,
  definitionGrepPattern,
  definitionMatcher,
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
  tokenAt,
} from '../hooks/logic'

const SERVICE = `package com.acme.app

import com.acme.data.UserRepository
import com.acme.model.*
import com.acme.util.Clock as Time

/* A block
   comment */
class UserService(private val repository: UserRepository) {
    private val cache = mutableMapOf<String, User>()

    fun find(id: String): User? {
        val cached = cache[id]
        if (cached != null) return cached
        val user = repository.load(id)
        log("loaded $id")
        return user
    }

    private fun log(message: String) = println(message)
}
`

const kotlin = lexFile(SERVICE, 'app/src/main/kotlin/com/acme/app/UserService.kt')
const lineOf = (text: string) => kotlin.lines.findIndex(line => line.includes(text))
/** The token at the first mention of `word` on the line holding `text`. */
function at(text: string, word: string) {
  const line = lineOf(text)
  const col = kotlin.lines[line]!.indexOf(word)
  const row = kotlin.rows[line]!

  return { line, col, row, tok: tokenAt(row, col) }
}

test('the lexer colours keywords, types, calls and strings, and carries comments over lines', () => {
  expect(kotlin.family).toBe('kotlin')
  const kindAt = (text: string, word: string) => at(text, word).row.t.find(tok => tok[0] === kotlin.lines[at(text, word).line]!.indexOf(word))?.[2]
  expect(kindAt('class UserService', 'class')).toBe(KW)
  expect(kindAt('class UserService', 'UserService')).toBe(TYPE)
  expect(kindAt('repository.load', 'load')).toBe(FN)
  expect(kindAt('log("loaded', '"loaded')).toBe(STR)
  // The second line of the block comment is a comment and nothing to click.
  expect(tokenAt(kotlin.rows[lineOf('comment */')], 5)).toBeUndefined()
})

test('a click finds its token, its name and what it hangs off', () => {
  const load = at('repository.load', 'load')
  expect(load.tok).toBeDefined()
  expect(nameOf(load.row, load.tok!)).toBe('load')
  expect(isMemberAccess(load.row, load.tok!)).toBe(true)
  expect(receiverOf(load.row, load.tok!)).toBe('repository')
  const cached = at('return cached', 'cached')
  expect(isMemberAccess(cached.row, cached.tok!)).toBe(false)
})

test('a variable resolves to its declaration in the same file', () => {
  const { lines, rows, family } = kotlin
  // A local `val`.
  expect(resolveLocal(lines, rows, 'cached', lineOf('return cached'), family)?.line).toBe(lineOf('val cached'))
  expect(resolveLocal(lines, rows, 'user', lineOf('return user'), family)?.line).toBe(lineOf('val user'))
  // A parameter of the enclosing function.
  expect(resolveLocal(lines, rows, 'id', lineOf('cache[id]'), family)?.line).toBe(lineOf('fun find'))
  // A property and a constructor parameter of the class.
  expect(resolveLocal(lines, rows, 'cache', lineOf('cache[id]'), family)?.line).toBe(lineOf('private val cache'))
  expect(resolveLocal(lines, rows, 'repository', lineOf('repository.load'), family)?.line).toBe(lineOf('class UserService'))
  // A function declared further down in the same class.
  expect(resolveLocal(lines, rows, 'log', lineOf('log("loaded'), family)?.line).toBe(lineOf('private fun log'))
  // A class from another file is not found here: the import line does not count.
  expect(resolveLocal(lines, rows, 'UserRepository', lineOf('class UserService'), family)).toBeNull()
})

test('the receiver type is read off its declaration', () => {
  const { lines, rows, family } = kotlin
  expect(inferType(lines, rows, 'repository', lineOf('repository.load'), family)).toBe('UserRepository')
})

test('imports say where a name comes from', () => {
  const files = new Set<string>()
  const from = 'app/src/main/kotlin/com/acme/app/UserService.kt'
  const explicit = importHints(kotlin.lines, 'UserRepository', 'kotlin', from, files)
  expect(explicit.dir).toBe('com/acme/data')
  expect(explicit.at).toBe(lineOf('import com.acme.data.UserRepository'))
  expect(explicit.dirs).toEqual(['com/acme/model'])
  // An alias leads back to the name it stands for.
  const alias = importHints(kotlin.lines, 'Time', 'kotlin', from, files)
  expect(alias.name).toBe('Clock')
  expect(alias.dir).toBe('com/acme/util')

  // A relative JS import names the file outright.
  const js = ["import { helper as h } from './lib/util'", 'h()']
  const hints = importHints(js, 'h', 'js', 'src/app.ts', new Set(['src/lib/util.ts', 'src/app.ts']))
  expect(hints.name).toBe('helper')
  expect(hints.files).toEqual(['src/lib/util.ts'])

  const py = ['from .models import User as U']
  expect(importHints(py, 'U', 'python', 'pkg/views.py', new Set(['pkg/models.py'])).files).toEqual(['pkg/models.py'])
})

test('declarations are told from mentions, per language', () => {
  const kt = definitionMatcher('UserRepository', 'kotlin')
  expect(kt('class UserRepository(private val db: Database) {')).toBe('class')
  expect(kt('interface UserRepository {')).toBe('interface')
  expect(kt('    val repo = UserRepository(db)')).toBeNull()
  expect(kt('import com.acme.data.UserRepository')).toBeNull()
  expect(definitionMatcher('load', 'kotlin')('    suspend fun load(id: String): User? {')).toBe('fun')
  expect(definitionMatcher('toDto', 'kotlin')('fun User.toDto(): UserDto = UserDto(name)')).toBe('fun')
  expect(definitionMatcher('load', 'kotlin')('        val user = repository.load(id)')).toBeNull()

  expect(definitionMatcher('render', 'js')('export function render(node) {')).toBe('function')
  expect(definitionMatcher('render', 'js')('const render = (node) => {')).not.toBeNull()
  expect(definitionMatcher('render', 'js')('  render(node)')).toBeNull()
  expect(definitionMatcher('render', 'js')('    void render(node)')).toBeNull()
  expect(definitionMatcher('render', 'js')('  async render(node) {')).toBe('method')
  expect(definitionMatcher('render', 'js')('  render(node: Node): string {')).toBe('method')
  expect(definitionMatcher('Pr', 'js')('  type Pr,')).toBeNull()
  expect(definitionMatcher('Pr', 'js')('export type Pr = {')).toBe('type')
  expect(definitionMatcher('parse', 'python')('def parse(text):')).toBe('def')
  expect(definitionMatcher('Parser', 'go')('type Parser struct {')).toBe('type')
  expect(definitionMatcher('getName', 'java')('    public String getName() {')).toBe('method')
  expect(definitionMatcher('getName', 'java')('        return user.getName();')).toBeNull()
})

test('grep rows are read, classified and ranked with the import in mind', () => {
  expect(definitionGrepPattern('UserRepository')).toContain('UserRepository')
  const rows = parseGrep(
    [
      'app/src/main/kotlin/com/acme/data/UserRepository.kt:5:class UserRepository(private val db: Database) {',
      'app/src/test/kotlin/com/acme/fakes/Fakes.kt:12:class UserRepository : Repository {',
      'app/src/main/kotlin/com/acme/app/UserService.kt:9:class UserService(private val repository: UserRepository) {',
      'docs/notes.md:3:// class UserRepository is the entry point',
    ].join('\n'),
  )
  expect(rows).toHaveLength(4)
  expect(rows[0]).toEqual({
    path: 'app/src/main/kotlin/com/acme/data/UserRepository.kt',
    line: 4,
    text: 'class UserRepository(private val db: Database) {',
  })
  const found = classifyDefinitions(rows, 'UserRepository')
  expect(found.map(one => one.path)).toEqual([
    'app/src/main/kotlin/com/acme/data/UserRepository.kt',
    'app/src/test/kotlin/com/acme/fakes/Fakes.kt',
  ])
  const { ranked, isConfident } = rankDefinitions(found, {
    name: 'UserRepository',
    fromPath: 'app/src/main/kotlin/com/acme/app/UserService.kt',
    dir: 'com/acme/data',
    dirs: [],
    wantsType: true,
    wantsCall: false,
  })
  expect(ranked[0]?.path).toBe('app/src/main/kotlin/com/acme/data/UserRepository.kt')
  expect(isConfident).toBe(true)

  // Two equally likely homes: the person picks.
  const twins = [
    { path: 'a/one/Config.kt', line: 0, text: 'class Config', kind: 'class' },
    { path: 'a/two/Config.kt', line: 0, text: 'class Config', kind: 'class' },
  ]
  expect(rankDefinitions(twins, { name: 'Config', fromPath: 'b/Main.kt', dirs: [], wantsType: true, wantsCall: false }).isConfident).toBe(false)
})

test('the outline lists what a file declares', () => {
  const declared = outline(kotlin.lines, kotlin.rows, kotlin.family)
  expect(declared.map(one => `${one.kind} ${one.name}`)).toEqual(['class UserService', 'val cache', 'fun find', 'fun log'])
})

test('the tree compacts package chains, reveals a file, and search ranks the file name first', () => {
  const paths = [
    'README.md',
    'app/src/main/kotlin/com/acme/app/UserService.kt',
    'app/src/main/kotlin/com/acme/data/UserRepository.kt',
    'app/build.gradle.kts',
  ]
  const tree = buildTree(paths)
  const expanded = new Set<string>()
  expect(flattenTree(tree, expanded).map(row => row.label)).toEqual(['app', 'README.md'])
  revealPath(tree, expanded, 'app/src/main/kotlin/com/acme/data/UserRepository.kt')
  const rows = flattenTree(tree, expanded)
  expect(rows.map(row => `${row.depth} ${row.label}`)).toEqual([
    '0 app',
    '1 src/main/kotlin/com/acme',
    '2 app',
    '2 data',
    '3 UserRepository.kt',
    '1 build.gradle.kts',
    '0 README.md',
  ])

  expect(searchFiles(paths, 'userrepo')[0]).toBe('app/src/main/kotlin/com/acme/data/UserRepository.kt')
  expect(searchFiles(paths, 'acme')).toHaveLength(2)
  expect(searchFiles(paths, '')).toEqual([])
})
