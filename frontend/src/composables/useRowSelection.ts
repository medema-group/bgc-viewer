// Selecting rows of a list. A click selects one row, and selects nothing else anywhere:
// the selection is exclusive. Where rows can be compared, the checkboxes, Ctrl/Cmd-click
// and Space add or remove one row, and Shift-click adds the rows from the last one
// clicked; these keep what is selected elsewhere too. The list's owner holds the
// selection, so the rows are told through `select`, with the new selection of this list.
import { computed, nextTick, ref, watch } from 'vue'

export interface SelectOptions {
  /** Whether the selection replaces what is selected in other lists too. */
  exclusive: boolean
}

export interface RowSelectionOptions<T> {
  /** The rows shown; a new array starts Shift-click ranges afresh. */
  rows: () => T[]
  /** The selected rows, in the order they were selected; may include rows not shown. */
  selected: () => T[]
  keyOf: (row: T) => string
  /** Whether several rows can be selected. */
  multi: () => boolean
  select: (rows: T[], options: SelectOptions) => void
}

export function useRowSelection<T>(options: RowSelectionOptions<T>) {
  const { keyOf } = options
  const multi = computed(options.multi)
  const selectedKeys = computed(() => new Set(options.selected().map(keyOf)))

  const isSelected = (row: T) => selectedKeys.value.has(keyOf(row))

  /** Index of the row last clicked, where a Shift-click range starts. */
  const anchor = ref<number | null>(null)
  watch(options.rows, () => { anchor.value = null })

  function selectOnly(row: T, index: number) {
    anchor.value = index
    options.select([row], { exclusive: true })
  }

  function toggle(row: T, index: number) {
    anchor.value = index
    const key = keyOf(row)
    options.select(isSelected(row)
      ? options.selected().filter(selected => keyOf(selected) !== key)
      : [...options.selected(), row], { exclusive: false })
  }

  function addRange(index: number) {
    const from = anchor.value ?? index
    const [first, last] = from <= index ? [from, index] : [index, from]
    const range = options.rows().slice(first, last + 1).filter(row => !isSelected(row))
    options.select([...options.selected(), ...range], { exclusive: false })
  }

  function handleRowClick(row: T, index: number, event: MouseEvent) {
    if (multi.value && event.shiftKey) addRange(index)
    else if (multi.value && (event.ctrlKey || event.metaKey)) toggle(row, index)
    else selectOnly(row, index)
  }

  // Space adds or removes a row where several can be selected, and selects it otherwise
  function handleSpace(row: T, index: number) {
    if (multi.value) toggle(row, index)
    else selectOnly(row, index)
  }

  // The selection is the owner's to change, so a box shows it rather than its own
  // click once the owner has updated it (a Shift-click may select more than it).
  // Cancelling the click instead would make the browser undo the update.
  function showSelection(box: HTMLInputElement, checked: () => boolean) {
    void nextTick(() => { box.checked = checked() })
  }

  function handleCheckboxClick(row: T, index: number, event: MouseEvent) {
    if (event.shiftKey) addRange(index)
    else toggle(row, index)
    showSelection(event.target as HTMLInputElement, () => isSelected(row))
  }

  // A click beside the box in its cell counts as a click on the box
  function handleCheckboxCellClick(row: T, index: number, event: MouseEvent) {
    if (event.shiftKey) addRange(index)
    else toggle(row, index)
  }

  /** Whether none, some or all shown rows are selected. */
  const shownState = computed(() => {
    const selected = options.rows().filter(isSelected).length
    if (selected === 0) return 'none'
    return selected === options.rows().length ? 'all' : 'some'
  })

  function toggleShown(event: Event) {
    showSelection(event.target as HTMLInputElement, () => shownState.value === 'all')
    if (shownState.value === 'all') {
      const shown = new Set(options.rows().map(keyOf))
      options.select(options.selected().filter(row => !shown.has(keyOf(row))), { exclusive: false })
    } else {
      options.select([...options.selected(), ...options.rows().filter(row => !isSelected(row))], { exclusive: false })
    }
  }

  return {
    multi,
    isSelected,
    selectOnly,
    handleRowClick,
    handleSpace,
    handleCheckboxClick,
    handleCheckboxCellClick,
    shownState,
    toggleShown
  }
}
