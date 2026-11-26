import { afterEach, assert, it } from "vitest"
import { Mosaic, type Attributes, type Classes, type Properties, type TextValue } from "../src/index.js"
import { nextFrame } from "./helpers/browser.js"

const controllers: { destroy(): void }[] = []
const roots: Element[] = []
function root(html: string) {
  const node = document.createElement("div")
  node.innerHTML = html
  document.body.append(node)
  roots.push(node)
  return node
}
function track<T extends { destroy(): void }>(controller: T): T {
  controllers.push(controller)
  return controller
}
afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.destroy())
  roots.splice(0).forEach((node) => node.remove())
})

it("initialises live properties using the rendering context without changing value attributes", () => {
  const node = root('<input value="first default"><input value="second default">')
  track(Mosaic(node, {
    state: { label: "configured" },
    elements: { input: {
      property: ({ state, element, index }) => ({
        value: `${state.label}:${element.localName}:${index}`,
      }),
    } },
  }))
  const inputs = [...node.querySelectorAll("input")]
  assert.deepEqual(inputs.map((input) => input.value), ["configured:input:0", "configured:input:1"])
  assert.deepEqual(inputs.map((input) => input.getAttribute("value")), ["first default", "second default"])
})

it("updates checked and disabled properties together after state changes", async () => {
  const node = root('<input type="checkbox">')
  const controller = track(Mosaic(node, {
    state: { checked: false, disabled: false },
    actions: {
      change: (state, properties: { checked: boolean; disabled: boolean }) => ({ ...state, ...properties }),
    },
    elements: { input: {
      property: ({ state }) => ({ checked: state.checked, disabled: state.disabled }),
    } },
  }))
  const input = node.querySelector("input")!

  await controller.dispatch("change", { checked: true, disabled: true })
  assert.isTrue(input.checked)
  assert.isTrue(input.disabled)

  await controller.dispatch("change", { checked: false, disabled: false })
  assert.isFalse(input.checked)
  assert.isFalse(input.disabled)
})

it("assigns numeric properties and preserves object-valued property references", () => {
  const node = root('<progress max="1"></progress><data-view></data-view>')
  const model = { items: ["First", "Second"] }
  track(Mosaic(node, {
    state: { progress: 0.5, model },
    elements: {
      progress: { property: ({ state }) => ({ value: state.progress }) },
      "data-view": { property: ({ state }) => ({ model: state.model }) },
    },
  }))
  const view = node.querySelector<HTMLElement & { model: typeof model }>("data-view")!
  assert.strictEqual(node.querySelector("progress")!.value, 0.5)
  assert.strictEqual(view.model, model)
})

it("keeps property bindings one-way and restores state values on the next render", async () => {
  const node = root('<input id="query"><input id="enabled" type="checkbox">')
  const controller = track(Mosaic(node, {
    state: { query: "configured", enabled: true, status: "idle" },
    actions: { refresh: (state) => ({ ...state, status: "refreshed" }) },
    elements: {
      "#query": { property: ({ state }) => ({ value: state.query }) },
      "#enabled": { property: ({ state }) => ({ checked: state.enabled }) },
    },
  }))
  const [input, checkbox] = node.querySelectorAll("input")
  input.value = "edited in the DOM"
  checkbox.checked = false
  for (const control of [input, checkbox]) {
    control.dispatchEvent(new Event("input", { bubbles: true }))
    control.dispatchEvent(new Event("change", { bubbles: true }))
  }
  await nextFrame()
  assert.deepEqual(controller.getState(), { query: "configured", enabled: true, status: "idle" })

  await controller.dispatch("refresh")
  assert.equal(input.value, "configured")
  assert.isTrue(checkbox.checked)
})

it("combines property, attribute, text, and class bindings on the same element", async () => {
  const node = root('<button class="layout"></button>')
  const controller = track(Mosaic(node, {
    state: { busy: false },
    actions: { submit: (state) => ({ ...state, busy: true }) },
    elements: { button: {
      attribute: ({ state }) => ({ "aria-busy": String(state.busy) }),
      text: ({ state }) => state.busy ? "Submitting" : "Submit",
      class: ({ state }) => ({ busy: state.busy }),
      property: ({ state }) => ({ disabled: state.busy }),
    } },
  }))
  const button = node.querySelector("button")!
  assert.isFalse(button.disabled)
  assert.equal(button.getAttribute("aria-busy"), "false")
  assert.equal(button.textContent, "Submit")
  assert.equal(button.className, "layout")

  await controller.dispatch("submit")
  assert.isTrue(button.disabled)
  assert.equal(button.getAttribute("aria-busy"), "true")
  assert.equal(button.textContent, "Submitting")
  assert.equal(button.className, "layout busy")
})

it("preserves sync behaviour alongside a non-conflicting property binding", async () => {
  const node = root('<input value="from markup">')
  const controller = track(Mosaic(node, {
    state: { query: "configured", busy: false },
    actions: { submit: (state) => ({ ...state, query: "submitted", busy: true }) },
    elements: { input: {
      property: ({ state }) => ({ disabled: state.busy }),
      sync: "query",
    } },
  }))
  const input = node.querySelector("input")!
  assert.equal(controller.getState().query, "from markup")
  assert.equal(input.value, "from markup")
  assert.isFalse(input.disabled)

  input.value = "typed"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  assert.equal(controller.getState().query, "typed")
  await nextFrame()
  assert.equal(input.value, "typed")
  assert.isFalse(input.disabled)

  await controller.dispatch("submit")
  assert.equal(input.value, "submitted")
  assert.isTrue(input.disabled)
})

it("skips property setters only when the live value is Object.is-equal", async () => {
  const node = root("<data-view></data-view>")
  const view = node.querySelector("data-view")!
  let value = NaN
  let assignments = 0
  Object.defineProperty(view, "value", {
    get: () => value,
    set: (next: number) => {
      value = next
      assignments++
    },
  })
  const controller = track(Mosaic(node, {
    state: { value: NaN },
    actions: { change: (state, value: number) => ({ ...state, value }) },
    elements: { "data-view": { property: ({ state }) => ({ value: state.value }) } },
  }))
  assert.equal(assignments, 0)
  await controller.dispatch("change", NaN)
  assert.equal(assignments, 0)

  await controller.dispatch("change", 0)
  assert.isTrue(Object.is(value, 0))
  assert.equal(assignments, 1)
  await controller.dispatch("change", 0)
  assert.equal(assignments, 1)

  await controller.dispatch("change", -0)
  assert.isTrue(Object.is(value, -0))
  assert.equal(assignments, 2)
})

it("preserves omitted properties and nullish maps but assigns explicit nullish values", async () => {
  const node = root("<data-view></data-view>")
  const model = { items: ["First"] }
  const controller = track(Mosaic(node, {
    state: { properties: { model, label: "ready" } as Properties | null | undefined },
    actions: {
      replace: (state, properties: Properties | null | undefined) => ({ ...state, properties }),
    },
    elements: { "data-view": { property: ({ state }) => state.properties } },
  }))
  const view = node.querySelector<HTMLElement & { model: unknown; label: unknown }>("data-view")!

  await controller.dispatch("replace", { label: "updated" })
  assert.strictEqual(view.model, model)
  assert.strictEqual(view.label, "updated")

  for (const properties of [null, undefined]) {
    await controller.dispatch("replace", properties)
    assert.strictEqual(view.model, model)
    assert.strictEqual(view.label, "updated")
  }

  await controller.dispatch("replace", { model: null, label: undefined })
  assert.isNull(view.model)
  assert.isUndefined(view.label)
})

it("uses exact attribute names, including case-sensitive SVG names", () => {
  const node = root('<svg></svg><button></button>')
  track(Mosaic(node, { elements: {
    svg: { attribute: () => ({ viewBox: "0 0 24 24", "data-kind": "icon" }) },
    button: { attribute: () => ({ "aria-label": "Open", dataCamel: "literal", tabindex: -1 }) },
  } }))
  const svg = node.querySelector("svg")!
  const button = node.querySelector("button")!
  assert.equal(svg.getAttribute("viewBox"), "0 0 24 24")
  assert.isFalse(svg.hasAttribute("view-box"))
  assert.equal(button.getAttribute("aria-label"), "Open")
  assert.equal(button.getAttribute("dataCamel"), "literal")
  assert.isFalse(button.hasAttribute("data-camel"))
  assert.equal(button.getAttribute("tabindex"), "-1")
})

it("sets strings and numbers, uses true for presence, and removes false or nullish attributes", async () => {
  const node = root('<button hidden disabled data-null="old" data-undefined="old"></button>')
  const controller = track(Mosaic(node, {
    state: { attributes: {
      hidden: false, disabled: true, "data-zero": 0, "data-empty": "",
      "data-null": null, "data-undefined": undefined,
      "aria-expanded": "false", "data-true": "true", "data-false": "false",
    } as Attributes },
    actions: { replace: (state, attributes: Attributes) => ({ ...state, attributes }) },
    elements: { button: { attribute: ({ state }) => state.attributes } },
  }))
  const button = node.querySelector("button")!
  assert.isFalse(button.hasAttribute("hidden"))
  assert.equal(button.getAttribute("disabled"), "")
  assert.equal(button.getAttribute("data-zero"), "0")
  assert.equal(button.getAttribute("data-empty"), "")
  assert.isFalse(button.hasAttribute("data-null"))
  assert.isFalse(button.hasAttribute("data-undefined"))
  assert.equal(button.getAttribute("aria-expanded"), "false")
  assert.equal(button.getAttribute("data-true"), "true")
  assert.equal(button.getAttribute("data-false"), "false")

  await controller.dispatch("replace", { disabled: false, "aria-expanded": true, hidden: "false" })
  assert.isFalse(button.hasAttribute("disabled"))
  assert.equal(button.getAttribute("aria-expanded"), "")
  assert.equal(button.getAttribute("hidden"), "false")
  await controller.dispatch("replace", { "aria-expanded": false, hidden: null, "data-zero": undefined })
  assert.isFalse(button.hasAttribute("aria-expanded"))
  assert.isFalse(button.hasAttribute("hidden"))
  assert.isFalse(button.hasAttribute("data-zero"))
})

it("writes text content with contexts and clears nullish results", async () => {
  const node = root('<output><b>Original</b></output><output></output>')
  const contexts: [Element, number][] = []
  const controller = track(Mosaic(node, {
    state: { value: "<b>Plain text</b>" as TextValue },
    actions: { change: (state, value: TextValue) => ({ ...state, value }) },
    elements: { output: { text: ({ state, element, index }) => {
      contexts.push([element, index])
      return state.value
    } } },
  }))
  const outputs = [...node.querySelectorAll("output")]
  assert.deepEqual(contexts, outputs.map((element, index) => [element, index]))
  assert.equal(outputs[0].textContent, "<b>Plain text</b>")
  assert.equal(outputs[0].children.length, 0)
  for (const [value, expected] of [[null, ""], [0, "0"], [undefined, ""], [false, "false"]] as [TextValue, string][]) {
    await controller.dispatch("change", value)
    outputs.forEach((output) => assert.equal(output.textContent, expected))
  }
})

it("toggles only returned class names and preserves unrelated and omitted classes", async () => {
  const node = root('<section class="layout theme stale"></section><section class="layout"></section>')
  const controller = track(Mosaic(node, {
    state: { classes: { active: true, stale: false } as Classes | null | undefined },
    actions: { change: (state, classes: Classes | null | undefined) => ({ ...state, classes }) },
    elements: { section: { class: ({ state, element, index }) => {
      assert.equal(element, node.children[index])
      return state.classes
    } } },
  }))
  const first = node.querySelector("section")!
  assert.equal(first.className, "layout theme active")
  first.classList.add("external")
  await controller.dispatch("change", { ready: true })
  assert.equal(first.className, "layout theme active external ready")
  await controller.dispatch("change", { active: false })
  assert.equal(first.className, "layout theme external ready")
  await controller.dispatch("change", null)
  await controller.dispatch("change", undefined)
  assert.equal(first.className, "layout theme external ready")
})
