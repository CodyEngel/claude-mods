// The code view: a surface module, so it hears the pointer cell by cell.
// It draws the lines it is handed, underlines the symbol under the pointer,
// and posts a click on one to the hooks module, which finds the definition.
import type { ClientModule, RenderElement, TextProps } from 'claude-code'

type Tok = [number, number, number]
type Line = { n: number; s: string; t: Tok[] }
export type ViewerProps = { file: string; total: number; mark: number; lines: Line[] }
type State = { file: string; hover: [number, number] | null; left: number }

// Token kinds as logic.ts numbers them, drawn in the person's theme.
const COLORS: Record<number, string> = { 1: 'merged', 2: 'success', 3: 'warning', 5: 'planMode', 6: 'ide', 7: 'claude' }
const COMMENT = 4
const isSymbol = (kind: number) => kind >= 5
const SHIFT = 8

const Viewer: ClientModule<ViewerProps, State> = (props, surface) => {
  const { Box, Text } = surface.elements
  const kept = surface.state
  const state: State = kept && kept.file === props.file ? kept : { file: props.file, hover: null, left: 0 }
  const digits = Math.max(3, String(props.total).length)
  const gutter = digits + 2
  const width = Math.max(10, (surface.columns > 0 ? surface.columns : 120) - gutter)

  const symbolAt = (x: number, y: number): { line: Line; tok: Tok } | undefined => {
    const line = props.lines[y]
    if (!line || x < gutter) return undefined
    const col = x - gutter + state.left
    const tok = line.t.find(one => col >= one[0] && col < one[1] && isSymbol(one[2]))

    return tok ? { line, tok } : undefined
  }

  surface.onPointer(event => {
    if (event.type === 'leave') {
      if (state.hover) surface.setState({ ...state, hover: null })

      return
    }
    const under = symbolAt(event.x, event.y)
    if (event.type === 'up') {
      if (under && (event.button ?? 'left') === 'left') surface.post({ t: 'go', line: under.line.n, col: under.tok[0] })

      return
    }
    const hover: State['hover'] = under ? [under.line.n, under.tok[0]] : null
    if (hover?.[0] !== state.hover?.[0] || hover?.[1] !== state.hover?.[1]) surface.setState({ ...state, hover })
  })

  surface.onKey(event => {
    const page = Math.max(1, props.lines.length - 2)
    const scroll = (by: number) => surface.post({ t: 'scroll', by })
    switch (event.key) {
      case 'up':
      case 'k':
        return scroll(-1)
      case 'down':
      case 'j':
        return scroll(1)
      case 'pageup':
      case 'p':
        return scroll(-page)
      case 'pagedown':
      case 'n':
      case ' ':
      case 'space':
        return scroll(page)
      case 'home':
        return scroll(-props.total)
      case 'end':
        return scroll(props.total)
      case 'left':
        return surface.setState({ ...state, left: Math.max(0, state.left - SHIFT) })
      case 'right':
        return surface.setState({ ...state, left: state.left + SHIFT })
      case '[':
        return surface.post({ t: 'back' })
      case ']':
        return surface.post({ t: 'forward' })
    }
  })

  const from = state.left
  const to = from + width
  const rows = props.lines.map(line => {
    const parts: (string | RenderElement)[] = []
    let at = from
    for (const [start, end, kind] of line.t) {
      if (end <= from) continue
      if (start >= to) break
      const a = Math.max(start, from)
      const b = Math.min(end, to)
      if (a > at) parts.push(line.s.slice(at, a))
      const style: TextProps = {}
      const color = COLORS[kind]
      if (color !== undefined) style.color = color
      if (kind === COMMENT) style.dimColor = true
      if (state.hover && state.hover[0] === line.n && state.hover[1] === start) style.underline = true
      parts.push(<Text {...style}>{line.s.slice(a, b)}</Text>)
      at = b
    }
    const rest = line.s.slice(at, to)
    if (rest !== '') parts.push(rest)
    const isMarked = line.n === props.mark
    const number = `${isMarked ? '▸' : ' '}${String(line.n + 1).padStart(digits)} `

    return (
      <Text wrap="truncate-end">
        {isMarked ? (
          <Text color="claude" weight="bold">
            {number}
          </Text>
        ) : (
          <Text dimColor>{number}</Text>
        )}
        {parts}
      </Text>
    )
  })

  return <Box flexDirection="column">{rows.length > 0 ? rows : <Text dimColor>(empty file)</Text>}</Box>
}

export default Viewer
