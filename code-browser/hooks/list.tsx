// The side panel: a surface module, so the file tree and the result lists are
// plain rows of text that light under the pointer, not a column of buttons.
// A click on a row is posted to the hooks module, which opens what it names.
import type { ClientModule, RenderElement } from 'claude-code'

/** One row: `g` its glyph (a folder's arrow), `x` its depth, `d` a dim detail, `c` the open file. */
export type ListRow = { l: string; d?: string; x: number; g?: string; c?: true }
export type ListProps = {
  title: string
  /** Whether a row leading back to the file tree is drawn under the title. */
  back: boolean
  rows: ListRow[]
  /** How many rows there are above and below the ones handed over. */
  above: number
  below: number
  /** Rows the body is laid out for, so the panel keeps its height. */
  room: number
  empty: string
}
type Slot = { kind: 'title' | 'back' | 'up' | 'down' | 'blank' } | { kind: 'row'; index: number }
type State = { hover: number }

const List: ClientModule<ListProps, State> = (props, surface) => {
  const { Box, Text } = surface.elements
  const hover = surface.state?.hover ?? -1

  // What each row of the region is, top to bottom: the pointer's row reads it.
  const slots: Slot[] = [{ kind: 'title' }]
  if (props.back) slots.push({ kind: 'back' })
  slots.push({ kind: props.above > 0 ? 'up' : 'blank' })
  for (let index = 0; index < props.room; index++) slots.push(index < props.rows.length ? { kind: 'row', index } : { kind: 'blank' })
  slots.push({ kind: props.below > 0 ? 'down' : 'blank' })

  surface.onPointer(event => {
    if (event.type === 'leave') {
      if (hover !== -1) surface.setState({ hover: -1 })

      return
    }
    const slot = slots[event.y]
    const isLive = slot !== undefined && slot.kind !== 'title' && slot.kind !== 'blank'
    if (event.type === 'up') {
      if (!isLive || (event.button ?? 'left') !== 'left') return
      if (slot.kind === 'row') surface.post({ t: 'pick', index: slot.index })
      else if (slot.kind === 'back') surface.post({ t: 'files' })
      else surface.post({ t: 'scroll', by: slot.kind === 'up' ? -props.room : props.room })

      return
    }
    const next = isLive ? event.y : -1
    if (next !== hover) surface.setState({ hover: next })
  })

  surface.onKey(event => {
    const scroll = (by: number) => surface.post({ t: 'scroll', by })
    switch (event.key) {
      case 'up':
      case 'k':
        return scroll(-1)
      case 'down':
      case 'j':
        return scroll(1)
      case 'pageup':
        return scroll(-props.room)
      case 'pagedown':
      case ' ':
      case 'space':
        return scroll(props.room)
      case 'home':
        return scroll(-(props.above + props.rows.length))
      case 'end':
        return scroll(props.below + props.rows.length)
    }
  })

  const drawn = slots.map((slot, y): RenderElement => {
    const isHot = y === hover
    switch (slot.kind) {
      case 'title':
        return (
          <Text weight="semibold" dimColor={!props.back} wrap="truncate-end">
            {props.title}
          </Text>
        )
      case 'back':
        return (
          <Text color="suggestion" inverse={isHot} wrap="truncate-end">
            ‹ All files
          </Text>
        )
      case 'up':
        return (
          <Text dimColor inverse={isHot} wrap="truncate-end">
            {`↑ ${props.above} more`}
          </Text>
        )
      case 'down':
        return (
          <Text dimColor inverse={isHot} wrap="truncate-end">
            {`↓ ${props.below} more`}
          </Text>
        )
      case 'blank':
        return <Text dimColor>{y === (props.back ? 3 : 2) && props.rows.length === 0 ? props.empty : ' '}</Text>
      case 'row': {
        const row = props.rows[slot.index]!
        const lead = `${'  '.repeat(row.x)}${row.g ?? ' '} `

        return (
          <Text inverse={isHot} wrap="truncate-end">
            {lead}
            {row.c ? (
              <Text color="claude" weight="bold">
                {row.l}
              </Text>
            ) : (
              row.l
            )}
            {row.d !== undefined && row.d !== '' && <Text dimColor>{`  ${row.d}`}</Text>}
          </Text>
        )
      }
    }
  })

  return <Box flexDirection="column">{drawn}</Box>
}

export default List
