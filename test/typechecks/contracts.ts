import { Mosaic, type SyncKey } from "../../src/index.js"

// Compile-only checks: state and action types must be inferred from ordinary usage.
const controller = Mosaic(document.createElement("div"), {
  state: { count: 0, label: "" },
  actions: {
    increment: (state, amount: number) => ({ ...state, count: state.count + amount }),
    rename: (state, label: string) => ({ ...state, label }),
    reset: (state) => ({ ...state, count: 0 }),
  },
  elements: {
    input: {
      sync: "label",
      attribute: ({ state }) => ({ title: state.label }),
      on: {
        keydown: ({ event, dispatch, getState }) => {
          const key: string = event.key
          dispatch("rename", key)
          // @ts-expect-error Event handlers retain action payload types.
          dispatch("increment", "wrong")
          // @ts-expect-error Event handlers retain the state shape.
          getState().missing
        },
      },
    },
  },
})

controller.dispatch("increment", 2)
controller.dispatch("rename", "Updated")
controller.dispatch("reset")
const count: number = controller.getState().count
const label: string = controller.getState().label
const unsubscribe = controller.subscribe((state) => {
  const value: number = state.count
  void value
})
unsubscribe()
unsubscribe()

// @ts-expect-error Action names are restricted to declared reducers.
controller.dispatch("missing")
// @ts-expect-error Numeric payloads cannot be strings.
controller.dispatch("increment", "wrong")
// @ts-expect-error Required action payloads cannot be omitted.
controller.dispatch("increment")
// @ts-expect-error No-payload actions do not accept arbitrary values.
controller.dispatch("reset", 2)
// @ts-expect-error State keys are known.
controller.getState().missing
// @ts-expect-error State value types are preserved.
controller.getState().count = "wrong"
// @ts-expect-error State replacement is not a public controller operation.
controller.set({ count: 1, label: "" })
// @ts-expect-error State merging is not a public controller operation.
controller.merge({ count: 1 })

void count
void label

controller.destroy()

Mosaic(document.createElement("div"), {
  state: { count: 0 },
  actions: { increment: (state) => ({ count: state.count + 1 }) },
  elements: {
    button: {
      on: { keydown: ({ event, state, element, index, dispatch, getState }) => {
        const key: string = event.key
        const tag: string = element.tagName
        const count: number = state.count + getState().count + index
        dispatch("increment")
        // @ts-expect-error Keyboard events retain their specific type.
        event.pointerId
        void [key, count, tag]
      } },
    },
  },
})

Mosaic(document.createElement("div"), {
  // @ts-expect-error Legacy arrays are not selector-keyed objects.
  elements: [{ select: "button" }],
})

Mosaic(document.createElement("div"), { elements: { button: {
  // @ts-expect-error Selectors belong in object keys, not binding-level select properties.
  select: "button",
} } })

Mosaic(document.createElement("div"), { state: { label: "" }, elements: {
  input: {
    attribute: ({ state, element, index }) => {
      const name: string = element.tagName
      const order: number = index
      // @ts-expect-error Rendering contexts retain the state shape.
      state.missing
      return { title: `${name}:${order}:${state.label}` }
    },
    property: ({ state, element, index }) => {
      const target: Element = element
      const order: number = index
      const value: string = state.label
      // @ts-expect-error Property rendering contexts retain the state shape.
      state.missing
      return { value, tabIndex: order, disabled: false, model: { target } }
    },
  },
} })

Mosaic(document.createElement("div"), {
  state: { label: "", active: false },
  elements: {
    output: {
      text: ({ state, element, index }) => `${element.tagName}:${index}:${state.label}`,
      class: ({ state }) => ({ active: state.active }),
      attribute: () => ({ "aria-expanded": "false", hidden: false, "data-count": 0 }),
    },
  },
})

Mosaic(document.createElement("div"), { elements: { input: {
  // @ts-expect-error Attribute values must be primitive values, not DOM properties.
  attribute: () => ({ value: { nested: true } }),
} } })
Mosaic(document.createElement("div"), { elements: { output: {
  // @ts-expect-error Text bindings require a primitive text value.
  text: () => ({ label: "invalid" }),
} } })
Mosaic(document.createElement("div"), { elements: { button: {
  // @ts-expect-error Class maps use boolean values.
  class: () => ({ active: "yes" }),
} } })
Mosaic(document.createElement("div"), { state: { count: 0 }, elements: { input: {
  // @ts-expect-error Sync requires a string or boolean state key.
  sync: "count",
} } })

const checkboxController = Mosaic(document.createElement("div"), {
  state: { enabled: false },
  actions: { enable: (state, enabled: boolean) => ({ ...state, enabled }) },
  elements: {
    'input[type="checkbox"]': {
      sync: "enabled",
      on: { change: ({ state, getState, dispatch }) => {
        const enabled: boolean = state.enabled && getState().enabled
        dispatch("enable", enabled)
        // @ts-expect-error Checkbox action payloads remain boolean.
        dispatch("enable", "yes")
      } },
    },
  },
})
const enabled: boolean = checkboxController.getState().enabled
const syncKeys: SyncKey<{ enabled: boolean; query: string; count: number; data: object; values: string[] }>[] = ["enabled", "query"]
// @ts-expect-error Objects cannot be synced.
syncKeys.push("data")
// @ts-expect-error Numbers cannot be synced.
syncKeys.push("count")
// @ts-expect-error Array-valued checkbox groups are not supported.
syncKeys.push("values")
void enabled
Mosaic(document.createElement("div"), { state: { data: {} }, elements: { input: {
  // @ts-expect-error Object-valued state keys cannot be synced.
  sync: "data",
} } })

const selector = "input.search"
Mosaic(document.createElement("div"), {
  state: { query: "" },
  actions: { search: (state, query: string) => ({ ...state, query }) },
  elements: {
    [selector]: {
      sync: "query",
      text: ({ state }) => state.query,
      on: { input: ({ dispatch }) => {
        dispatch("search", "updated")
        // @ts-expect-error Computed selector keys retain action payload types.
        dispatch("search", 1)
      } },
    },
  },
})
