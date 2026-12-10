// Pure logic for code-browser: lexing for colour and click targets, finding
// declarations, ranking candidates, and the file tree. Nothing here touches `$`.

export const KW = 1
export const STR = 2
export const NUM = 3
export const COM = 4
export const TYPE = 5
export const FN = 6
export const ANN = 7
export const ID = 8

/** `[start, end, kind]`, in columns of the row's text. */
export type Tok = [number, number, number]
export type Row = { s: string; t: Tok[] }

export type Family =
  | 'kotlin'
  | 'java'
  | 'js'
  | 'swift'
  | 'go'
  | 'rust'
  | 'c'
  | 'python'
  | 'ruby'
  | 'shell'
  | 'data'
  | 'sql'
  | 'css'
  | 'markup'
  | 'markdown'
  | 'text'

type Lang = {
  family: Family
  line: string[]
  block: [string, string][]
  /** String delimiters, longest first. */
  strings: string[]
  /** Delimiters whose string runs over line ends. */
  multiline: string[]
  /** `'` opens a short character literal rather than a string. */
  charQuote: boolean
  annotations: boolean
  keywords: Set<string>
}

const words = (list: string) => new Set(list.split(' '))
const SLASHES: Pick<Lang, 'line' | 'block'> = { line: ['//'], block: [['/*', '*/']] }

const KOTLIN: Lang = {
  family: 'kotlin',
  ...SLASHES,
  strings: ['"""', '"', "'"],
  multiline: ['"""'],
  charQuote: true,
  annotations: true,
  keywords: words(
    'abstract actual annotation as break by case catch class companion const constructor continue crossinline data def do dynamic else enum expect extends external false final finally for fun get if implicit import in infix init inline inner interface internal is lateinit lazy match new noinline null object open operator out override package private protected public reified return sealed set super suspend tailrec this throw trait true try typealias val value var vararg when where while with yield',
  ),
}
const JAVA: Lang = {
  family: 'java',
  ...SLASHES,
  strings: ['"""', '"', "'"],
  multiline: ['"""'],
  charQuote: true,
  annotations: true,
  keywords: words(
    'abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for goto if implements import instanceof int interface long native new null package private protected public record return sealed short static strictfp super switch synchronized this throw throws transient true try var void volatile while yield',
  ),
}
const GROOVY: Lang = { ...JAVA, strings: ['"""', "'''", '"', "'"], multiline: ['"""', "'''"], charQuote: false, keywords: new Set([...JAVA.keywords, 'def', 'in', 'as', 'trait']) }
const JS: Lang = {
  family: 'js',
  ...SLASHES,
  strings: ['`', '"', "'"],
  multiline: ['`'],
  charQuote: false,
  annotations: true,
  keywords: words(
    'abstract any as async await boolean break case catch class const constructor continue debugger declare default delete do else enum export extends false finally for from function get if implements import in infer instanceof interface is keyof let namespace never new null number of package private protected public readonly return satisfies set static string super switch symbol this throw true try type typeof undefined unknown var void while with yield',
  ),
}
const SWIFT: Lang = {
  family: 'swift',
  ...SLASHES,
  strings: ['"""', '"'],
  multiline: ['"""'],
  charQuote: false,
  annotations: true,
  keywords: words(
    'actor any as associatedtype async await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate final for func guard if import in init inout internal is lazy let mutating nil open operator override private protocol public repeat rethrows return self Self some static struct subscript super switch throw throws true try typealias var weak where while',
  ),
}
const GO: Lang = {
  family: 'go',
  ...SLASHES,
  strings: ['`', '"', "'"],
  multiline: ['`'],
  charQuote: true,
  annotations: false,
  keywords: words(
    'break case chan const continue default defer else fallthrough false for func go goto if import interface iota map nil package range return select struct switch true type var',
  ),
}
const RUST: Lang = {
  family: 'rust',
  ...SLASHES,
  strings: ['"', "'"],
  multiline: ['"'],
  charQuote: true,
  annotations: false,
  keywords: words(
    'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
  ),
}
const C: Lang = {
  family: 'c',
  ...SLASHES,
  strings: ['"', "'"],
  multiline: [],
  charQuote: true,
  annotations: true,
  keywords: words(
    'abstract alignas as async auto await base bool break byte case catch char checked class const constexpr continue decimal default delegate delete do double else enum event explicit extern false final fixed float for foreach friend get goto if implicit in inline int interface internal is lock long namespace new noexcept null nullptr object operator out override params partial private protected public readonly record ref register return sealed set short signed sizeof static string struct switch template this throw true try typedef typename uint ulong union unsigned using var virtual void volatile where while yield',
  ),
}
const C_QUOTES: Lang = { ...C, charQuote: false, keywords: new Set([...C.keywords, 'extends', 'implements', 'import', 'function', 'fn', 'late', 'mixin', 'required', 'super', 'trait', 'with', 'echo', 'use']) }
const PYTHON: Lang = {
  family: 'python',
  line: ['#'],
  block: [],
  strings: ['"""', "'''", '"', "'"],
  multiline: ['"""', "'''"],
  charQuote: false,
  annotations: true,
  keywords: words(
    'False None True and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return self try while with yield',
  ),
}
const RUBY: Lang = {
  family: 'ruby',
  line: ['#'],
  block: [],
  strings: ['"', "'"],
  multiline: [],
  charQuote: false,
  annotations: false,
  keywords: words(
    'alias and begin break case class def do else elsif end ensure false for if in module next nil not or redo require rescue retry return self super then true undef unless until when while yield',
  ),
}
const SHELL: Lang = {
  family: 'shell',
  line: ['#'],
  block: [],
  strings: ['"', "'"],
  multiline: [],
  charQuote: false,
  annotations: false,
  keywords: words(
    'case do done echo elif else esac exit export fi for function if in local read readonly return set shift source then unset until while',
  ),
}
const DATA_WORDS = words('true false null yes no on off')
const JSON_LANG: Lang = { family: 'data', ...SLASHES, strings: ['"'], multiline: [], charQuote: false, annotations: false, keywords: DATA_WORDS }
const YAML: Lang = { family: 'data', line: ['#'], block: [], strings: ['"', "'"], multiline: [], charQuote: false, annotations: false, keywords: DATA_WORDS }
const SQL: Lang = {
  family: 'sql',
  line: ['--'],
  block: [['/*', '*/']],
  strings: ["'", '"'],
  multiline: [],
  charQuote: false,
  annotations: false,
  keywords: words(
    'select from where and or not null insert into values update set delete create table alter drop index join left right inner outer on as group by order having limit union distinct primary key foreign references default view begin commit case when then else end',
  ),
}
const CSS: Lang = { family: 'css', ...SLASHES, strings: ['"', "'"], multiline: [], charQuote: false, annotations: false, keywords: new Set() }
const PLAIN: Lang = { family: 'text', line: [], block: [], strings: [], multiline: [], charQuote: false, annotations: false, keywords: new Set() }
const MARKUP: Lang = { ...PLAIN, family: 'markup' }
const MARKDOWN: Lang = { ...PLAIN, family: 'markdown' }

const BY_EXT: Record<string, Lang> = {}
const assign = (lang: Lang, exts: string) => {
  for (const ext of exts.split(' ')) BY_EXT[ext] = lang
}
assign(KOTLIN, 'kt kts scala sc')
assign(JAVA, 'java')
assign(GROOVY, 'groovy gradle')
assign(JS, 'js jsx ts tsx mjs cjs mts cts')
assign(SWIFT, 'swift')
assign(GO, 'go')
assign(RUST, 'rs')
assign(C, 'c h cc cpp cxx hpp hh m mm cs')
assign(C_QUOTES, 'dart php')
assign(PYTHON, 'py pyi')
assign(RUBY, 'rb rake gemspec')
assign(SHELL, 'sh bash zsh fish')
assign(JSON_LANG, 'json jsonc json5')
assign(YAML, 'yml yaml toml properties ini conf env pro')
assign(SQL, 'sql sq sqm')
assign(CSS, 'css scss less')
assign(MARKUP, 'xml html htm svg plist vue svelte xib storyboard')
assign(MARKDOWN, 'md markdown mdx')
const BY_NAME: Record<string, Lang> = { Dockerfile: SHELL, Makefile: SHELL, Gemfile: RUBY, Rakefile: RUBY, Podfile: RUBY, Fastfile: RUBY }

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const dirName = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
export const stem = (path: string) => {
  const name = baseName(path)
  const dot = name.indexOf('.', 1)

  return dot < 0 ? name : name.slice(0, dot)
}

function langOf(path: string): Lang {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')

  return BY_NAME[name] ?? (dot < 0 ? undefined : BY_EXT[name.slice(dot + 1).toLowerCase()]) ?? PLAIN
}

export const familyOf = (path: string): Family => langOf(path).family

type Carry = { end: string; kind: number; escapes: boolean } | null

const isIdStart = (ch: string) => (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$'
const isIdChar = (ch: string) => isIdStart(ch) || (ch >= '0' && ch <= '9')

function lexCode(s: string, lang: Lang, carried: Carry): { t: Tok[]; carry: Carry } {
  const t: Tok[] = []
  const n = s.length
  let i = 0
  // The index just past the closing delimiter, or -1 when the line ends first.
  const closeAt = (from: number, end: string, escapes: boolean) => {
    let j = from
    while (j < n) {
      if (escapes && s[j] === '\\') j += 2
      else if (s.startsWith(end, j)) return j + end.length
      else j++
    }

    return -1
  }

  if (carried) {
    const close = closeAt(0, carried.end, carried.escapes)
    if (close < 0) {
      if (n > 0) t.push([0, n, carried.kind])

      return { t, carry: carried }
    }
    t.push([0, close, carried.kind])
    i = close
  }

  scan: while (i < n) {
    const ch = s[i]!
    if (ch === ' ') {
      i++
      continue
    }
    for (const mark of lang.line) {
      if (s.startsWith(mark, i)) {
        t.push([i, n, COM])
        break scan
      }
    }
    for (const [open, end] of lang.block) {
      if (!s.startsWith(open, i)) continue
      const close = closeAt(i + open.length, end, false)
      if (close < 0) {
        t.push([i, n, COM])

        return { t, carry: { end, kind: COM, escapes: false } }
      }
      t.push([i, close, COM])
      i = close
      continue scan
    }
    for (const quote of lang.strings) {
      if (!s.startsWith(quote, i)) continue
      if (quote === "'" && lang.charQuote) {
        // 'a' or '\n' is a literal; a lone ' is a lifetime or an apostrophe.
        const close = closeAt(i + 1, "'", true)
        if (close > 0 && close - i <= 10) {
          t.push([i, close, STR])
          i = close
        } else i++
        continue scan
      }
      const isRaw = (quote === '"""' && lang.family !== 'python') || (quote === '`' && lang.family === 'go')
      const close = closeAt(i + quote.length, quote, !isRaw)
      if (close < 0) {
        t.push([i, n, STR])

        return { t, carry: lang.multiline.includes(quote) ? { end: quote, kind: STR, escapes: !isRaw } : null }
      }
      t.push([i, close, STR])
      i = close
      continue scan
    }
    if (ch >= '0' && ch <= '9') {
      let j = i + 1
      while (j < n && (isIdChar(s[j]!) || (s[j] === '.' && s[j + 1] !== '.'))) j++
      t.push([i, j, NUM])
      i = j
      continue
    }
    if (ch === '@' && lang.annotations && i + 1 < n && isIdStart(s[i + 1]!)) {
      let j = i + 1
      while (j < n && (isIdChar(s[j]!) || s[j] === '.')) j++
      t.push([i, j, ANN])
      i = j
      continue
    }
    if (isIdStart(ch)) {
      let j = i + 1
      while (j < n && isIdChar(s[j]!)) j++
      const word = s.slice(i, j)
      let kind = ID
      if (lang.keywords.has(lang.family === 'sql' ? word.toLowerCase() : word)) kind = KW
      else if (/^[A-Z]/.test(word) && /[a-z]/.test(word)) kind = TYPE
      else {
        let k = j
        while (s[k] === ' ') k++
        if (s[k] === '(') kind = FN
      }
      t.push([i, j, kind])
      i = j
      continue
    }
    i++
  }

  return { t, carry: null }
}

const MARKUP_PARTS = /<!--|<\/?([\w:.-]+)|([\w:.-]+)(?=\s*=)|"[^"]*"|'[^']*'/g

function lexMarkup(s: string, carried: Carry): { t: Tok[]; carry: Carry } {
  const t: Tok[] = []
  let from = 0
  if (carried) {
    const close = s.indexOf('-->')
    if (close < 0) {
      if (s.length > 0) t.push([0, s.length, COM])

      return { t, carry: carried }
    }
    t.push([0, close + 3, COM])
    from = close + 3
  }
  MARKUP_PARTS.lastIndex = from
  for (let m = MARKUP_PARTS.exec(s); m !== null; m = MARKUP_PARTS.exec(s)) {
    const end = m.index + m[0].length
    if (m[0] === '<!--') {
      const close = s.indexOf('-->', end)
      if (close < 0) {
        t.push([m.index, s.length, COM])

        return { t, carry: { end: '-->', kind: COM, escapes: false } }
      }
      t.push([m.index, close + 3, COM])
      MARKUP_PARTS.lastIndex = close + 3
    } else if (m[1] !== undefined) t.push([end - m[1].length, end, TYPE])
    else if (m[2] !== undefined) t.push([m.index, end, KW])
    else t.push([m.index, end, STR])
  }

  return { t, carry: null }
}

function lexMarkdown(s: string, carried: Carry): { t: Tok[]; carry: Carry } {
  const isFence = /^\s*(```|~~~)/.test(s)
  if (carried) return { t: s.length > 0 ? [[0, s.length, STR]] : [], carry: isFence ? null : carried }
  if (isFence) return { t: [[0, s.length, STR]], carry: { end: '```', kind: STR, escapes: false } }
  if (/^#{1,6}\s/.test(s)) return { t: [[0, s.length, KW]], carry: null }
  const t: Tok[] = []
  for (const m of s.matchAll(/`[^`]+`/g)) t.push([m.index, m.index + m[0].length, STR])

  return { t, carry: null }
}

/** Lines too long to be source (minified, generated) are drawn plain. */
const MAX_LEXED_COLUMNS = 2000
const MAX_LEXED_LINES = 30_000

/** Splits a file into lines (tabs as four spaces) and lexes each. */
export function lexFile(text: string, path: string): { lines: string[]; rows: Row[]; family: Family } {
  const lang = langOf(path)
  const lines = text.split(/\r?\n/).map(line => line.replace(/\t/g, '    '))
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  let carry: Carry = null
  const rows = lines.map((s, index): Row => {
    if (lang.family === 'text' || s.length > MAX_LEXED_COLUMNS || index >= MAX_LEXED_LINES) return { s, t: [] }
    const lexed =
      lang.family === 'markup' ? lexMarkup(s, carry) : lang.family === 'markdown' ? lexMarkdown(s, carry) : lexCode(s, lang, carry)
    carry = lexed.carry

    return { s, t: lexed.t }
  })

  return { lines, rows, family: lang.family }
}

const isClickable = (kind: number) => kind === TYPE || kind === FN || kind === ID || kind === ANN

/** The token a click at `col` lands on, when it is one that may have a definition. */
export function tokenAt(row: Row | undefined, col: number): Tok | undefined {
  return row?.t.find(tok => col >= tok[0] && col < tok[1] && isClickable(tok[2]))
}

/** The name a token stands for: `@Inject` is Inject, `com.app.MyView` is MyView. */
export function nameOf(row: Row, tok: Tok): string {
  const text = row.s.slice(tok[0], tok[1]).replace(/^[@$]+/, '')

  return text.slice(text.lastIndexOf('.') + 1)
}

/** Whether the token is reached through something else: `user.name`, `a::b`, `p->x`. */
export function isMemberAccess(row: Row, tok: Tok): boolean {
  const before = row.s.slice(0, tok[0]).trimEnd()
  if (!/(\.|::|->)$/.test(before)) return false

  return !/(?:^|[^\w$])(?:this|self|super)\??(?:\.|::|->)$/.test(before)
}

/** The identifier a member is reached through: `user` in `user.name`. */
export function receiverOf(row: Row, tok: Tok): string | undefined {
  return /([A-Za-z_$][\w$]*)(?:\(\))?\s*(?:\?\.|!!\.|\.|::|->)$/.exec(row.s.slice(0, tok[0]).trimEnd())?.[1]
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const DECL_WORDS =
  'class|interface|object|typealias|struct|trait|type|def|function\\*?|func|fn|const|let|var|val|protocol|enum|module|namespace|record|mod|union|actor|extension|macro'
const MODIFIERS =
  'public|private|protected|internal|static|final|abstract|override|virtual|async|export|default|synchronized|readonly|native|inline|extern|unsigned|const|get|set|open|suspend'
const NOT_A_TYPE = words(
  'return new throw else import package case instanceof typeof await in of is as goto delete extends implements class interface if while for switch do yield and or not default export',
)
const TYPE_KINDS = words('class interface object typealias struct trait type protocol enum record union actor module namespace extension')
const CALL_KINDS = new Set(['fun', 'def', 'function', 'function*', 'func', 'fn', 'method', 'macro'])
const METHOD_STYLE = new Set<Family>(['java', 'js', 'c'])
const TYPED_LOCALS = new Set<Family>(['java', 'c'])
const ASSIGN_STYLE = new Set<Family>(['python', 'ruby', 'shell'])
const COLON_TYPED = new Set<Family>(['kotlin', 'swift', 'js', 'rust', 'python'])
const IMPORT_LINE = /^\s*(?:import|from|use|using|#include|require|package)\b/
// `name(a, b) {` or `name(): T {`: a body follows a plain parameter list, so it
// is a method and not a call that takes a callback.
const OPENS_BODY = /^[^()]*\([^()]*\)\s*(?::[^{=]+)?\{\s*$/

/**
 * Answers, for one line, what kind of declaration of `name` it is (`class`,
 * `fun`, `val`, `method`, ...) or null. Heuristic: it reads a line, not a tree.
 */
export function definitionMatcher(name: string, family: Family): (line: string) => string | null {
  const N = escapeRegExp(name)
  const end = '(?![\\w$])'
  const keyworded = new RegExp(`(?:^|[^\\w$])(${DECL_WORDS})\\s+(?:mut\\s+|self\\.)?${N}${end}`)
  const receiverFun = new RegExp(`(?:^|[^\\w$])(fun|func)\\s+(?:<[^>]*>\\s*)?(?:[\\w.<>?, ]+\\.)?${N}\\s*[(<]`)
  const receiverVal = new RegExp(`(?:^|[^\\w$])(val|var)\\s+(?:<[^>]*>\\s*)?[\\w.<>?, ]+\\.${N}${end}`)
  const goMethod = new RegExp(`(?:^|[^\\w$])func\\s*\\([^)]*\\)\\s*${N}\\s*[(\\[]`)
  const assignedFunction = new RegExp(
    `(?:^|[^\\w$.])${N}\\s*[:=]\\s*(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*(?::\\s*[^=]+)?=>|[\\w$]+\\s*=>)`,
  )
  const method = new RegExp(`^\\s*((?:(?:${MODIFIERS})\\s+)*)((?:[\\w$<>\\[\\],.?*&:]+[\\s*&]+)?)${N}\\s*\\(([^;]*)$`)
  const signature = new RegExp(`^\\s*${N}\\??\\s*\\([^)]*\\)\\s*:\\s*[^;{]+;?\\s*$`)
  const topAssign = new RegExp(`^${N}\\s*(?::[^=]+)?=(?!=)`)
  const shellFunction = new RegExp(`^\\s*${N}\\s*\\(\\)`)
  const define = new RegExp(`^\\s*#\\s*define\\s+${N}${end}`)

  return line => {
    if (family === 'c' && define.test(line)) return 'macro'
    if (IMPORT_LINE.test(line)) return null
    const led = keyworded.exec(line)
    // In C and C++ `const Foo x` uses Foo; it does not declare it.
    // And `type Foo,` in a TypeScript import or export list only names it.
    const isListed = led?.[1] === 'type' && /^\s*[,}]/.test(line.slice((led?.index ?? 0) + (led?.[0].length ?? 0)))
    if (led && !isListed && !(family === 'c' && led[1] === 'const')) return led[1]!
    const received = receiverFun.exec(line) ?? receiverVal.exec(line)
    if (received) return received[1]!
    if (family === 'go' && goMethod.test(line)) return 'func'
    if (family === 'js' && (assignedFunction.test(line) || signature.test(line))) return 'function'
    if (METHOD_STYLE.has(family)) {
      const found = method.exec(line)
      if (found) {
        const head = `${found[1]}${found[2]}`.trim()
        const first = head.split(/\s+/)[0] ?? ''
        // JavaScript writes no type before a name: `void run()` and `await run()`
        // are calls, so there only a modifier or an opening body makes a method.
        const isDeclared = family === 'js' ? found[2]!.trim() === '' && (found[1] !== '' || OPENS_BODY.test(line)) : head !== '' || OPENS_BODY.test(line)
        if (!NOT_A_TYPE.has(first) && isDeclared) return 'method'
      }
    }
    if (ASSIGN_STYLE.has(family)) {
      if (topAssign.test(line)) return 'variable'
      if (family === 'shell' && shellFunction.test(line)) return 'function'
    }

    return null
  }
}

/** Whether a line introduces `name` as a parameter, loop variable or local. */
function localMatcher(name: string, family: Family): { isParam: (line: string) => boolean; isLocal: (line: string) => boolean } {
  const N = escapeRegExp(name)
  const end = '(?![\\w$])'
  const start = '(?:^|[^\\w$.])'
  const params = [
    new RegExp(`\\b(?:def|function|func|fn|fun|constructor)\\b[^(]*\\([^)]*[(,\\s*&.]${N}${end}`),
    new RegExp(`(?:^|[(,\\s])${N}\\s*=>`),
    new RegExp(`\\((?:[^()]*[,\\s])?${N}\\s*(?::[^,)]*)?(?:,[^()]*)?\\)\\s*(?::\\s*[^=]+)?=>`),
    new RegExp(`\\{\\s*(?:[^{}]*[,\\s(])?${N}\\s*(?::[^,>]*)?(?:,[^{}]*)?->`),
    new RegExp(`\\bfor\\b[^;]*?[(\\s,]${N}${end}[^;=]*?\\s(?:in|of)\\s`),
    new RegExp(`\\bfor\\s*\\([^;:]*\\s${N}\\s*:`),
    new RegExp(`\\bcatch\\s*\\(\\s*(?:[\\w.|\\s]+\\s+)?${N}${end}`),
  ]
  // `name: Type`, where the language writes a type after a colon.
  if (COLON_TYPED.has(family)) params.push(new RegExp(`${start}${N}\\??:(?!:)`))
  if (family === 'ruby' || family === 'rust') params.push(new RegExp(`\\|[^|]*${start}${N}${end}[^|]*\\|`))
  if (family === 'python') {
    params.push(new RegExp(`\\blambda\\b[^:]*${start}${N}${end}[^:]*:`))
    params.push(new RegExp(`\\bas\\s+${N}${end}`))
  }
  const typed = new RegExp(
    `(?:^|[;{(,]|\\s)(?:final\\s+|const\\s+)?([A-Za-z_$][\\w$.<>\\[\\],?*&]*)\\s+[*&]?${N}\\s*(?:=(?!=)|;|,|\\)|:)`,
  )
  const locals = [
    new RegExp(`(?:^|[\\s,])${N}\\s*(?:,\\s*[\\w$]+\\s*)*:=`),
    new RegExp(`\\b(?:val|var|let|const)\\s*[\\[({][^=]*[\\s,({\\[]${N}${end}[^=]*[\\])}]\\s*=`),
  ]
  const assigned = new RegExp(`^\\s*(?:[\\w$]+\\s*,\\s*)*${N}\\s*(?:,\\s*[\\w$]+\\s*)*(?::[^=]+)?=(?!=)`)
  const shellLocal = new RegExp(`^\\s*(?:local|export|readonly|declare)\\s+(?:-\\w+\\s+)*${N}${end}`)

  return {
    isParam: line => !/^\s*case\b/.test(line) && params.some(pattern => pattern.test(line)),
    isLocal: line => {
      if (locals.some(pattern => pattern.test(line))) return true
      if (TYPED_LOCALS.has(family)) {
        const found = typed.exec(line)
        if (found && !NOT_A_TYPE.has(found[1]!)) return true
      }
      if (ASSIGN_STYLE.has(family) && (assigned.test(line) || shellLocal.test(line))) return true

      return false
    },
  }
}

const indentOf = (line: string) => line.search(/\S/)

/** The first column where `name` stands as a whole word outside comments and strings. */
export function codeColumn(row: Row | undefined, line: string, name: string): number {
  const word = new RegExp(`(^|[^\\w$])${escapeRegExp(name)}(?![\\w$])`, 'g')
  for (let m = word.exec(line); m !== null; m = word.exec(line)) {
    const col = m.index + m[1]!.length
    const inside = row?.t.find(tok => col >= tok[0] && col < tok[1])
    if (inside === undefined || (inside[2] !== COM && inside[2] !== STR)) return col
    word.lastIndex = col + 1
  }

  return -1
}

/** How many `(` are open at the start of each line, comments and strings aside. */
function parenDepths(rows: Row[]): number[] {
  const depths: number[] = []
  let depth = 0
  for (const row of rows) {
    depths.push(depth)
    const quiet = row.t.filter(tok => tok[2] === COM || tok[2] === STR)
    for (let i = 0; i < row.s.length; i++) {
      const ch = row.s[i]
      if (ch !== '(' && ch !== ')') continue
      if (quiet.some(tok => i >= tok[0] && i < tok[1])) continue
      depth = Math.max(0, depth + (ch === '(' ? 1 : -1))
    }
  }
  depths.push(depth)

  return depths
}

export type Position = { line: number; col: number }

/**
 * Finds the declaration of `name` that a use on line `at` most plausibly
 * means, within one file. Scope is read off the indentation: a declaration
 * is in reach of a line while nothing between them dedents past it, and a
 * parameter only inside the block its signature opens.
 */
export function resolveLocal(lines: string[], rows: Row[], name: string, at: number, family: Family): Position | null {
  if (family === 'text' || family === 'markup' || family === 'markdown' || family === 'data') return null
  const isDefinition = definitionMatcher(name, family)
  const { isParam, isLocal } = localMatcher(name, family)
  const bareParam = new RegExp(`^\\s*(?:\\*{1,2}|\\.\\.\\.)?${escapeRegExp(name)}\\s*(?:=[^=].*)?,?\\s*$`)
  const depths = parenDepths(rows)
  const indentAt = (i: number) => indentOf(lines[i] ?? '')
  // Whether every line with text in [from, to] is indented at least `least`.
  const staysIn = (from: number, to: number, least: number) => {
    for (let i = from; i <= to; i++) {
      const indent = indentAt(i)
      if (indent >= 0 && indent < least) return false
    }

    return true
  }

  let above: Position | null = null
  let below: Position | null = null
  for (let d = 0; d < lines.length; d++) {
    const line = lines[d]!
    // An import is followed to where it leads, not treated as the declaration.
    if (!line.includes(name) || IMPORT_LINE.test(line)) continue
    const kind = isDefinition(line)
    const isInParens = (depths[d] ?? 0) > 0
    const isSigned = kind === null && (isParam(line) || (isInParens && bareParam.test(line)))
    if (kind === null && !isSigned && !isLocal(line)) continue
    const col = codeColumn(rows[d], line, name)
    if (col < 0) continue

    if (d > at) {
      // A member or function declared further down, in a block the use is inside.
      if (below === null && kind !== null && !isInParens && staysIn(at, d, indentAt(d))) below = { line: d, col }
      continue
    }
    if (isSigned || isInParens) {
      // The line where the signature's parentheses close opens the block.
      let close = d
      while (close < lines.length - 1 && (depths[close + 1] ?? 0) >= Math.max(1, depths[d] ?? 0)) close++
      if (at > close && !staysIn(close + 1, at, indentAt(close) + 1)) continue
    } else if (!staysIn(d + 1, at, indentAt(d))) continue
    above = { line: d, col }
  }

  return above ?? below
}

/** What a receiver was declared as: `User` for `val user: User` or `User user = ...`. */
export function inferType(lines: string[], rows: Row[], receiver: string, at: number, family: Family): string | undefined {
  if (/^[A-Z]/.test(receiver)) return receiver
  const found = resolveLocal(lines, rows, receiver, at, family)
  if (!found) return undefined
  const line = lines[found.line]!
  const R = escapeRegExp(receiver)
  const type =
    new RegExp(`(?:^|[^\\w$])${R}\\??\\s*:\\s*([A-Z][\\w$]*)`).exec(line) ??
    new RegExp(`(?:^|[^\\w$])${R}\\s*:?=\\s*(?:new\\s+|&)?([A-Z][\\w$]*)\\s*[(<{.]`).exec(line) ??
    new RegExp(`([A-Z][\\w$]*)(?:<[^>]*>)?\\s+[*&]?${R}(?![\\w$])`).exec(line)

  return type?.[1]
}

export type Declared = { line: number; col: number; kind: string; name: string; indent: number }

const OUTLINE = new RegExp(
  `(?:^|[^\\w$])(${DECL_WORDS}|fun)\\s+(?:<[^>]*>\\s*)?(?:\\([^)]*\\)\\s*)?(?:[\\w.<>?, ]+\\.)?(?=([A-Za-z_$][\\w$]*))`,
  'g',
)
const OUTLINE_SKIP = words(`${DECL_WORDS.replace('\\*?', '').split('|').join(' ')} fun mut self`)
const OUTLINE_METHOD = new RegExp(`^\\s*((?:(?:${MODIFIERS})\\s+)*)((?:[\\w$<>\\[\\],.?*&:]+[\\s*&]+)?)([A-Za-z_$][\\w$]*)\\s*\\([^;]*\\{\\s*$`)
const LOCAL_KINDS = words('val var let const')

/** The declarations of a file, top to bottom: types, functions, and unindented values. */
export function outline(lines: string[], rows: Row[], family: Family): Declared[] {
  if (family === 'text' || family === 'markup' || family === 'markdown' || family === 'data') return []
  const found: Declared[] = []
  const isQuiet = (row: Row | undefined, col: number) =>
    row?.t.some(tok => col >= tok[0] && col < tok[1] && (tok[2] === COM || tok[2] === STR)) ?? false
  lines.forEach((line, index) => {
    const indent = indentOf(line)
    if (indent < 0 || IMPORT_LINE.test(line)) return
    OUTLINE.lastIndex = 0
    for (let m = OUTLINE.exec(line); m !== null; m = OUTLINE.exec(line)) {
      const name = m[2]!
      const col = m.index + m[0].length
      if (OUTLINE_SKIP.has(name) || isQuiet(rows[index], col)) {
        // `enum class Foo`: look again from the space before `class`.
        OUTLINE.lastIndex = Math.max(m.index + 1, col - 1)
        continue
      }
      const kind = m[1]!
      // A value nested in a function body is noise in an outline.
      if (LOCAL_KINDS.has(kind) && indent > 4) return
      found.push({ line: index, col, kind, name, indent })

      return
    }
    if (!METHOD_STYLE.has(family)) return
    const method = OUTLINE_METHOD.exec(line)
    if (!method) return
    const head = `${method[1]}${method[2]}`.trim()
    const name = method[3]!
    if (NOT_A_TYPE.has(head.split(/\s+/)[0] ?? '') || NOT_A_TYPE.has(name) || JS.keywords.has(name) || JAVA.keywords.has(name)) return
    if (head === '' && !OPENS_BODY.test(line)) return
    found.push({ line: index, col: line.indexOf(name, indent), kind: 'method', name, indent })
  })

  return found
}

export type ImportHints = {
  /** The name to look for where the import leads: the original of an alias. */
  name: string
  /** The folder the import names for it (`com/app/data`), as a path's tail. */
  dir?: string
  /** Folders a wildcard import brings in whole. */
  dirs: string[]
  /** Files the import names outright. */
  files: string[]
  /** The type the name was imported as a member of, when it was. */
  owner?: string
  /** The line of the import that brought the name in. */
  at?: number
}

const JS_SUFFIXES = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.d.ts', '/index.ts', '/index.tsx', '/index.js', '/index.jsx']

function joinPath(dir: string, relative: string): string {
  const parts = dir === '' ? [] : dir.split('/')
  for (const part of relative.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.' && part !== '') parts.push(part)
  }

  return parts.join('/')
}

/** Reads the file's imports for where `name` comes from. */
export function importHints(lines: string[], name: string, family: Family, fromPath: string, files: ReadonlySet<string>): ImportHints {
  const hints: ImportHints = { name, dirs: [], files: [] }
  const N = escapeRegExp(name)
  const word = new RegExp(`(?:^|[^\\w$])${N}(?![\\w$])`)
  // One entry per import statement; a JS import over several lines is joined.
  const statements: { text: string; at: number }[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (family === 'js' && /^\s*(?:import|export)\b[^'"]*$/.test(line) && /[{,]\s*$/.test(line)) {
      let text = line
      const at = i
      while (i < lines.length - 1 && !/['"]/.test(text) && i - at < 60) text += ` ${lines[++i]!.trim()}`
      statements.push({ text, at })
    } else if (/\b(?:import|require|from)\b/.test(line)) statements.push({ text: line, at: i })
  }

  for (const { text: line, at } of statements) {
    if (family === 'kotlin' || family === 'java') {
      const found = /^\s*import\s+(?:static\s+)?([\w.]+?)(\.\*)?(?:\s+as\s+(\w+))?\s*;?\s*$/.exec(line)
      if (!found) continue
      const parts = found[1]!.split('.')
      if (found[2] !== undefined) {
        // A wildcard brings in the whole package (or a type's members).
        hints.dirs.push(parts.join('/'))
        continue
      }
      const last = parts[parts.length - 1]!
      if ((found[3] ?? last) !== name) continue
      hints.name = last
      hints.at = at
      const typeAt = parts.findIndex(part => /^[A-Z]/.test(part))
      if (typeAt >= 0 && typeAt < parts.length - 1) hints.owner = parts[typeAt]
      hints.dir = parts.slice(0, typeAt >= 0 ? typeAt : -1).join('/')
    } else if (family === 'js') {
      const found = /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/.exec(line)
      if (!found || !word.test(line.slice(0, found.index))) continue
      const renamed = new RegExp(`([\\w$]+)\\s+as\\s+${N}(?![\\w$])`).exec(line)
      if (renamed && renamed[1] !== 'default' && renamed[1] !== '*') hints.name = renamed[1]!
      hints.at = at
      const spec = found[1]!
      if (!spec.startsWith('.')) continue
      const base = joinPath(dirName(fromPath), spec.replace(/\.(?:js|mjs|cjs)$/, ''))
      for (const suffix of JS_SUFFIXES) if (files.has(base + suffix)) hints.files.push(base + suffix)
    } else if (family === 'python') {
      const from = /^\s*from\s+(\.*)([\w.]*)\s+import\s+(.+)$/.exec(line)
      const plain = /^\s*import\s+([\w.]+)(?:\s+as\s+(\w+))?\s*$/.exec(line)
      let module: string | undefined
      if (from && word.test(from[3]!)) {
        const renamed = new RegExp(`(\\w+)\\s+as\\s+${N}(?![\\w$])`).exec(from[3]!)
        if (renamed) hints.name = renamed[1]!
        let dir = from[1] === '' ? '' : dirName(fromPath)
        for (let up = 1; up < from[1]!.length; up++) dir = dirName(dir)
        module = joinPath(dir, from[2]!.split('.').join('/'))
      } else if (plain && (plain[2] ?? plain[1]!.split('.').pop()) === name) module = plain[1]!.split('.').join('/')
      if (module === undefined) continue
      hints.at = at
      for (const path of files) {
        if (path === `${module}.py` || path.endsWith(`/${module}.py`) || path.endsWith(`${module}/__init__.py`)) hints.files.push(path)
        else if (path.endsWith(`/${module}/${hints.name}.py`) || path === `${module}/${hints.name}.py`) hints.files.push(path)
      }
    }
  }
  if (hints.dir === '') delete hints.dir

  return hints
}

export type Candidate = { path: string; line: number; text: string; kind: string }
export type RankContext = {
  name: string
  fromPath: string
  /** The folder an import names for it, and the folders wildcards bring in. */
  dir?: string
  dirs: string[]
  /** The type it is thought to be a member of: its file is the likely home. */
  typeHint?: string
  wantsType: boolean
  wantsCall: boolean
}

const isTestPath = (path: string) => /(^|\/)(test|tests|androidTest|__tests__|spec)\/|Test\.\w+$|\.(test|spec)\.\w+$/.test(path)

function sharedSegments(a: string, b: string): number {
  const left = a.split('/')
  const right = b.split('/')
  let shared = 0
  while (shared < left.length && shared < right.length && left[shared] === right[shared]) shared++

  return shared
}

/** Orders candidate definitions, the likeliest first, and says whether the first is a safe bet. */
export function rankDefinitions(candidates: Candidate[], context: RankContext): { ranked: Candidate[]; isConfident: boolean } {
  const fromDir = dirName(context.fromPath)
  const score = (candidate: Candidate) => {
    const dir = dirName(candidate.path)
    const file = stem(candidate.path)
    let points = 0
    if (file === context.name) points += 100
    if (context.typeHint !== undefined && file === context.typeHint) points += 60
    const isUnder = (hint: string) => dir === hint || dir.endsWith(`/${hint}`)
    if (context.dir !== undefined && isUnder(context.dir)) points += 80
    else if (context.dirs.some(isUnder)) points += 40
    if (candidate.path === context.fromPath) points += 35
    else if (dir === fromDir) points += 30
    points += Math.min(5, sharedSegments(dir, fromDir)) * 4
    if (context.wantsType && TYPE_KINDS.has(candidate.kind)) points += 20
    if (context.wantsCall && (CALL_KINDS.has(candidate.kind) || (context.wantsType && TYPE_KINDS.has(candidate.kind)))) points += 20
    if (candidate.kind === 'method') points -= 5
    if (isTestPath(candidate.path) && !isTestPath(context.fromPath)) points -= 40

    return points
  }
  const scored = candidates.map(candidate => ({ candidate, points: score(candidate) }))
  scored.sort((a, b) => b.points - a.points || a.candidate.path.localeCompare(b.candidate.path) || a.candidate.line - b.candidate.line)
  const [first, second] = scored

  return {
    ranked: scored.map(one => one.candidate),
    isConfident: first !== undefined && (second === undefined || first.points - second.points >= 30),
  }
}

/** A POSIX extended regex for grep: a superset of the lines `definitionMatcher` accepts. */
export function definitionGrepPattern(name: string): string {
  const N = name.replace(/\$/g, '\\$')
  const edge = '[^[:alnum:]_$]'

  return [
    `(^|${edge})(${DECL_WORDS}|fun)[[:space:]]+([^=;:]*[^[:alnum:]_$=;:])?${N}(${edge}|$)`,
    `^[[:space:]]*([[:alnum:]_$<>,.?*&:]+[[:space:]*&]+)*${N}[[:space:]]*\\(`,
    `(^|[^[:alnum:]_$.])${N}[[:space:]]*[:=][[:space:]]*(async[[:space:]]+)?(function|\\(|[[:alnum:]_$]+[[:space:]]*=>)`,
    `^${N}[[:space:]]*(:[^=]*)?=`,
    `#[[:space:]]*define[[:space:]]+${N}(${edge}|$)`,
  ].join('|')
}

export type GrepLine = { path: string; line: number; text: string }

/** Reads `path:line:text` rows as grep prints them with `-n`. */
export function parseGrep(stdout: string): GrepLine[] {
  const found: GrepLine[] = []
  for (const row of stdout.split('\n')) {
    const m = /^(.+?):(\d+):(.*)$/.exec(row)
    if (m) found.push({ path: m[1]!.replace(/^\.\//, ''), line: Number(m[2]) - 1, text: m[3]! })
  }

  return found
}

/** Keeps the grep rows that declare `name`, each with what it declares it as. */
export function classifyDefinitions(rows: GrepLine[], name: string): Candidate[] {
  const matchers = new Map<Family, (line: string) => string | null>()
  const found: Candidate[] = []
  for (const row of rows) {
    const family = familyOf(row.path)
    let matcher = matchers.get(family)
    if (!matcher) {
      matcher = definitionMatcher(name, family)
      matchers.set(family, matcher)
    }
    const kind = matcher(row.text)
    // A line that opens as a comment only mentions the name.
    if (kind !== null && !/^\s*(?:\/\/|\/?\*|#(?!\[|\s*define))/.test(row.text)) found.push({ ...row, kind })
  }

  return found
}

export type Dir = { dirs: string[]; files: string[] }

const byName = (a: string, b: string) => a.toLowerCase().localeCompare(b.toLowerCase()) || a.localeCompare(b)

/** The directory listing of every folder, from a flat list of paths. `''` is the root. */
export function buildTree(paths: readonly string[]): Map<string, Dir> {
  const tree = new Map<string, Dir>([['', { dirs: [], files: [] }]])
  const ensure = (dir: string): Dir => {
    const known = tree.get(dir)
    if (known) return known
    const made: Dir = { dirs: [], files: [] }
    tree.set(dir, made)
    ensure(dirName(dir)).dirs.push(baseName(dir))

    return made
  }
  for (const path of paths) ensure(dirName(path)).files.push(baseName(path))
  for (const dir of tree.values()) {
    dir.dirs.sort(byName)
    dir.files.sort(byName)
  }

  return tree
}

export type TreeRow = { path: string; label: string; depth: number; isDir: boolean; isExpanded: boolean }

/** The rows the tree shows: folders first, a chain of single folders as one row. */
export function flattenTree(tree: ReadonlyMap<string, Dir>, expanded: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = []
  const walk = (dir: string, depth: number) => {
    const listing = tree.get(dir)
    if (!listing) return
    for (const name of listing.dirs) {
      let path = dir === '' ? name : `${dir}/${name}`
      let label = name
      // com/example/app reads as one row, as an IDE compacts empty packages.
      for (let only = tree.get(path); only && only.files.length === 0 && only.dirs.length === 1; only = tree.get(path)) {
        label += `/${only.dirs[0]}`
        path += `/${only.dirs[0]}`
      }
      const isExpanded = expanded.has(path)
      rows.push({ path, label, depth, isDir: true, isExpanded })
      if (isExpanded) walk(path, depth + 1)
    }
    for (const name of listing.files) rows.push({ path: dir === '' ? name : `${dir}/${name}`, label: name, depth, isDir: false, isExpanded: false })
  }
  walk('', 0)

  return rows
}

/** Every folder above a path, outermost first. */
export function ancestorsOf(path: string): string[] {
  const parts = path.split('/').slice(0, -1)

  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

/** The folders to mark expanded so a path's row shows, given how chains compact. */
export function revealPath(tree: ReadonlyMap<string, Dir>, expanded: Set<string>, path: string): void {
  for (const dir of ancestorsOf(path)) {
    const listing = tree.get(dir)
    // A folder folded into its only child has no row of its own to expand.
    if (listing && listing.files.length === 0 && listing.dirs.length === 1) continue
    expanded.add(dir)
  }
}

function isSubsequence(needle: string, hay: string): boolean {
  let at = 0
  for (const ch of hay) if (ch === needle[at]) at++

  return at === needle.length
}

/** Paths matching a query, best first: the file name counts more than its folders. */
export function searchFiles(paths: readonly string[], query: string, limit = 60): string[] {
  const q = query.trim().toLowerCase()
  if (q === '') return []
  const scored: { path: string; points: number }[] = []
  for (const path of paths) {
    const lower = path.toLowerCase()
    const name = baseName(lower)
    let points = 0
    if (name === q || stem(name) === q) points = 100
    else if (name.startsWith(q)) points = 80
    else if (name.includes(q)) points = 60
    else if (lower.includes(q)) points = 40
    else if (q.length >= 3 && !q.includes('/') && isSubsequence(q, name)) points = 20
    if (points > 0) scored.push({ path, points: points - Math.min(15, path.length / 12) })
  }
  scored.sort((a, b) => b.points - a.points || a.path.localeCompare(b.path))

  return scored.slice(0, limit).map(one => one.path)
}
