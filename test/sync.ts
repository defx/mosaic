import { afterEach, assert, it, vi } from "vitest"
import { userEvent } from "vitest/browser"
import { Mosaic } from "../src/index.js"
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
  vi.restoreAllMocks()
})

it.each([
  ['<input value="initial">', "input"],
  ['<textarea>initial</textarea>', "textarea"],
  ['<select><option value="">Choose</option><option selected value="initial">Initial</option></select>', "select"],
])("uses the DOM initial value and supports string values for %s", async (html, select) => {
  const node = root(html + "<output></output>")
  const control = node.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(select)!
  const observed: string[] = []
  const controller = track(Mosaic(node, {
    state: { value: "configured" },
    actions: { clear: (state) => ({ ...state, value: "" }) },
    elements: {
      [select]: { sync: "value", on: { input: ({ state, getState }) => {
        assert.equal(state.value, getState().value)
        observed.push(state.value)
      } } },
      output: { text: ({ state }) => state.value },
    },
  }))
  assert.equal(controller.getState().value, "initial")
  assert.equal(node.querySelector("output")!.textContent, "initial")
  control.value = ""
  control.dispatchEvent(new Event("input"))
  assert.deepEqual(observed, [""])
  assert.equal(controller.getState().value, "")
  await nextFrame()
  assert.equal(node.querySelector("output")!.textContent, "")
  await controller.dispatch("clear")
  assert.equal(control.value, "")
})

it("initialises shared controls from the first match and mirrors typing and programmatic clearing", async () => {
  const node = root('<input value="first"><input value="second"><textarea>third</textarea>')
  const controls = [...node.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")]
  const observed: string[] = []
  const controller = track(Mosaic(node, {
    state: { value: "configured" },
    actions: { clear: (state) => ({ ...state, value: "" }) },
    elements: { "input, textarea": { sync: "value", on: { input: ({ state }) => { observed.push(state.value) } } } },
  }))
  assert.equal(controller.getState().value, "first")
  assert.deepEqual(controls.map((control) => control.value), ["first", "first", "first"])
  controls[1].value = "typed"
  controls[1].dispatchEvent(new Event("input"))
  assert.deepEqual(observed, ["typed"])
  await nextFrame()
  assert.deepEqual(controls.map((control) => control.value), ["typed", "typed", "typed"])
  await controller.dispatch("clear")
  assert.deepEqual(controls.map((control) => control.value), ["", "", ""])
})

it("uses selector declaration order for shared keys and initialises different keys independently", () => {
  const node = root('<input id="early" value="early"><input id="later" value="later"><textarea>other</textarea>')
  const controller = track(Mosaic(node, {
    state: { value: "configured", other: "configured" },
    elements: {
      "#later": { sync: "value" },
      "#early": { sync: "value" },
      textarea: { sync: "other" },
    },
  }))
  assert.deepEqual(controller.getState(), { value: "later", other: "other" })
  assert.equal(node.querySelector<HTMLInputElement>("#early")!.value, "later")
})

it("updates sync before input action shorthand runs", async () => {
  const node = root('<input value="initial"><output></output>')
  const controller = track(Mosaic(node, {
    state: { value: "", observed: "" },
    actions: { record: (state) => ({ ...state, observed: state.value }) },
    elements: {
      input: { sync: "value", on: { input: "record" } },
      output: { text: ({ state }) => state.observed },
    },
  }))
  const input = node.querySelector("input")!
  input.value = "typed"
  input.dispatchEvent(new Event("input"))
  assert.equal(controller.getState().observed, "typed")
  await nextFrame()
  assert.equal(node.querySelector("output")!.textContent, "typed")
})

it("avoids redundant value assignments and preserves the typing selection", async () => {
  const node = root('<input value="initial">')
  const input = node.querySelector("input")!
  const setter = vi.spyOn(input, "value", "set")
  const controller = track(Mosaic(node, {
    state: { value: "configured" },
    actions: { change: (state, value: string) => ({ ...state, value }) },
    elements: { input: { sync: "value" } },
  }))
  assert.equal(setter.mock.calls.length, 0)
  await controller.dispatch("change", "initial")
  assert.equal(setter.mock.calls.length, 0)
  input.value = "typing"
  input.setSelectionRange(2, 2)
  input.dispatchEvent(new InputEvent("input", { data: "typing" }))
  await nextFrame()
  assert.equal(setter.mock.calls.length, 1)
  assert.equal(input.selectionStart, 2)
  await controller.dispatch("change", "")
  assert.equal(setter.mock.calls.length, 2)
  assert.equal(input.value, "")
})

it("does not overwrite composing controls and commits their final DOM value on compositionend", async () => {
  const node = root('<input value="initial"><input value="peer"><output></output>')
  const [input, peer] = node.querySelectorAll("input")
  const controller = track(Mosaic(node, {
    state: { value: "" },
    actions: { change: (state, value: string) => ({ ...state, value }) },
    elements: {
      input: { sync: "value" },
      output: { text: ({ state }) => state.value },
    },
  }))
  input.dispatchEvent(new CompositionEvent("compositionstart"))
  input.value = "に"
  const setter = vi.spyOn(input, "value", "set")
  input.dispatchEvent(new InputEvent("input", { data: "に", isComposing: true }))
  assert.equal(controller.getState().value, "に")
  await nextFrame()
  assert.equal(peer.value, "に")
  await controller.dispatch("change", "external")
  assert.equal(input.value, "に")
  assert.equal(peer.value, "external")
  assert.equal(setter.mock.calls.length, 0)

  input.value = "日本"
  input.dispatchEvent(new CompositionEvent("compositionend", { data: "日本" }))
  assert.equal(controller.getState().value, "日本")
  await nextFrame()
  assert.equal(peer.value, "日本")
  assert.equal(node.querySelector("output")!.textContent, "日本")
  assert.equal(setter.mock.calls.length, 1)
  await controller.dispatch("change", "")
  assert.equal(input.value, "")
  assert.equal(peer.value, "")
})

it("tracks simultaneous composition per control and removes composition listeners on destroy", async () => {
  const node = root('<input value="first"><input value="second">')
  const [first, second] = node.querySelectorAll("input")
  const controller = track(Mosaic(node, {
    state: { value: "" },
    actions: { change: (state, value: string) => ({ ...state, value }) },
    elements: { input: { sync: "value" } },
  }))
  for (const control of [first, second]) control.dispatchEvent(new CompositionEvent("compositionstart"))
  first.value = "first draft"
  second.value = "second draft"
  await controller.dispatch("change", "external")
  assert.equal(first.value, "first draft")
  assert.equal(second.value, "second draft")
  first.dispatchEvent(new CompositionEvent("compositionend"))
  await nextFrame()
  assert.equal(second.value, "second draft")
  controller.destroy()
  second.dispatchEvent(new CompositionEvent("compositionend"))
  assert.equal(controller.getState().value, "first draft")
  const replacement = track(Mosaic(node, { state: { value: "" }, elements: { input: { sync: "value" } } }))
  assert.equal(replacement.getState().value, "first draft")
  assert.equal(second.value, "first draft")
})

it("initialises a radio group from its checked option rather than configured state or the first option", () => {
  const node = root('<input type="radio" name="delivery" value="standard"><input type="radio" name="delivery" value="express" checked>')
  const radios = [...node.querySelectorAll<HTMLInputElement>('input[name="delivery"]')]
  const controller = track(Mosaic(node, {
    state: { delivery: "standard" },
    elements: { 'input[name="delivery"]': { sync: "delivery" } },
  }))
  assert.equal(controller.getState().delivery, "express")
  assert.deepEqual(radios.map((radio) => radio.checked), [false, true])
  assert.deepEqual(radios.map((radio) => radio.value), ["standard", "express"])
})

it("initialises an unselected radio group to an empty string rather than configured state", () => {
  const node = root('<input type="radio" name="delivery" value="standard"><input type="radio" name="delivery" value="express">')
  const radios = [...node.querySelectorAll<HTMLInputElement>('input[name="delivery"]')]
  const controller = track(Mosaic(node, {
    state: { delivery: "standard" },
    elements: { 'input[name="delivery"]': { sync: "delivery" } },
  }))
  assert.equal(controller.getState().delivery, "")
  assert.deepEqual(radios.map((radio) => radio.checked), [false, false])
})

it("selects only the matching radio when application state changes", async () => {
  const node = root('<input type="radio" name="delivery" value="standard" checked><input type="radio" name="delivery" value="express">')
  const radios = [...node.querySelectorAll<HTMLInputElement>('input[name="delivery"]')]
  const controller = track(Mosaic(node, {
    state: { delivery: "standard" },
    actions: { change: (state, delivery: string) => ({ ...state, delivery }) },
    elements: { 'input[name="delivery"]': { sync: "delivery" } },
  }))
  await controller.dispatch("change", "express")
  assert.equal(controller.getState().delivery, "express")
  assert.deepEqual(radios.map((radio) => radio.checked), [false, true])
  assert.deepEqual(radios.map((radio) => radio.value), ["standard", "express"])
})

it("unchecks every radio when application state has no matching option", async () => {
  const node = root('<input type="radio" name="delivery" value="standard" checked><input type="radio" name="delivery" value="express">')
  const radios = [...node.querySelectorAll<HTMLInputElement>('input[name="delivery"]')]
  const controller = track(Mosaic(node, {
    state: { delivery: "standard" },
    actions: { change: (state, delivery: string) => ({ ...state, delivery }) },
    elements: { 'input[name="delivery"]': { sync: "delivery" } },
  }))
  await controller.dispatch("change", "unavailable")
  assert.equal(controller.getState().delivery, "unavailable")
  assert.deepEqual(radios.map((radio) => radio.checked), [false, false])
})

it("updates application state and rendered output when the user selects another radio", async () => {
  const node = root('<input type="radio" name="delivery" value="standard" checked><input type="radio" name="delivery" value="express"><output></output>')
  const radios = [...node.querySelectorAll<HTMLInputElement>('input[name="delivery"]')]
  const controller = track(Mosaic(node, {
    state: { delivery: "standard" },
    elements: {
      'input[name="delivery"]': { sync: "delivery" },
      output: { text: ({ state }) => state.delivery },
    },
  }))
  await userEvent.click(radios[1])
  assert.equal(controller.getState().delivery, "express")
  await nextFrame()
  assert.equal(node.querySelector("output")!.textContent, "express")
  assert.deepEqual(radios.map((radio) => radio.checked), [false, true])
})

it("syncs only checked-radio change events before consumer change handlers", () => {
  const node = root('<input type="radio" name="delivery" value="standard" checked><input type="radio" name="delivery" value="express">')
  const [standard, express] = node.querySelectorAll<HTMLInputElement>('input[name="delivery"]')
  const observed: string[] = []
  const controller = track(Mosaic(node, {
    state: { delivery: "standard" },
    elements: {
      input: { on: { change: ({ state, getState }) => {
        assert.equal(state.delivery, getState().delivery)
        observed.push(state.delivery)
      } } },
      'input[name="delivery"]': { sync: "delivery" },
    },
  }))
  express.checked = true
  express.dispatchEvent(new Event("input"))
  assert.equal(controller.getState().delivery, "standard")
  standard.dispatchEvent(new Event("change"))
  assert.equal(controller.getState().delivery, "standard")
  express.dispatchEvent(new Event("change"))
  assert.equal(controller.getState().delivery, "express")
  assert.deepEqual(observed, ["standard", "express"])
})

it("initialises and updates independent radio groups through separate state keys", async () => {
  const node = root(
    '<input type="radio" name="delivery" value="standard" checked><input type="radio" name="delivery" value="express">' +
    '<input type="radio" name="payment" value="card"><input type="radio" name="payment" value="cash" checked>',
  )
  const delivery = [...node.querySelectorAll<HTMLInputElement>('input[name="delivery"]')]
  const payment = [...node.querySelectorAll<HTMLInputElement>('input[name="payment"]')]
  const controller = track(Mosaic(node, {
    state: { delivery: "express", payment: "card" },
    actions: { payByCard: (state) => ({ ...state, payment: "card" }) },
    elements: {
      'input[name="delivery"]': { sync: "delivery" },
      'input[name="payment"]': { sync: "payment" },
    },
  }))
  assert.deepEqual(controller.getState(), { delivery: "standard", payment: "cash" })
  assert.deepEqual(delivery.map((radio) => radio.checked), [true, false])
  assert.deepEqual(payment.map((radio) => radio.checked), [false, true])
  await userEvent.click(delivery[1])
  await nextFrame()
  assert.deepEqual(controller.getState(), { delivery: "express", payment: "cash" })
  assert.deepEqual(delivery.map((radio) => radio.checked), [false, true])
  assert.deepEqual(payment.map((radio) => radio.checked), [false, true])
  await controller.dispatch("payByCard")
  assert.deepEqual(controller.getState(), { delivery: "express", payment: "card" })
  assert.deepEqual(delivery.map((radio) => radio.checked), [false, true])
  assert.deepEqual(payment.map((radio) => radio.checked), [true, false])
})

it("stops syncing a destroyed radio group and supports rebinding", async () => {
  const node = root('<input type="radio" name="delivery" value="standard" checked><input type="radio" name="delivery" value="express">')
  const [standard, express] = node.querySelectorAll<HTMLInputElement>('input[name="delivery"]')
  const original = track(Mosaic(node, {
    state: { delivery: "" },
    elements: { 'input[name="delivery"]': { sync: "delivery" } },
  }))
  original.destroy()
  await userEvent.click(express)
  assert.equal(original.getState().delivery, "standard")
  const replacement = track(Mosaic(node, {
    state: { delivery: "" },
    elements: { 'input[name="delivery"]': { sync: "delivery" } },
  }))
  assert.equal(replacement.getState().delivery, "express")
  await userEvent.click(standard)
  assert.equal(replacement.getState().delivery, "standard")
  await userEvent.click(express)
  assert.equal(replacement.getState().delivery, "express")
  assert.equal(original.getState().delivery, "standard")
})

it("avoids redundant checked assignments when a radio selection is unchanged", async () => {
  const node = root('<input type="radio" name="delivery" value="standard" checked><input type="radio" name="delivery" value="express">')
  const radios = [...node.querySelectorAll<HTMLInputElement>('input[name="delivery"]')]
  const setters = radios.map((radio) => vi.spyOn(radio, "checked", "set"))
  const controller = track(Mosaic(node, {
    state: { delivery: "standard" },
    actions: { change: (state, delivery: string) => ({ ...state, delivery }) },
    elements: { 'input[name="delivery"]': { sync: "delivery" } },
  }))
  for (const setter of setters) assert.equal(setter.mock.calls.length, 0)
  await controller.dispatch("change", "standard")
  for (const setter of setters) assert.equal(setter.mock.calls.length, 0)
  await controller.dispatch("change", "express")
  assert.deepEqual(radios.map((radio) => radio.checked), [false, true])
  const assignments = setters.map((setter) => setter.mock.calls.length)
  await controller.dispatch("change", "express")
  assert.deepEqual(setters.map((setter) => setter.mock.calls.length), assignments)
})

it("rejects radio and checkbox controls sharing a state key and removes radio listeners", () => {
  const node = root(
    '<input type="radio" name="delivery" value="standard" checked><input type="radio" name="delivery" value="express">' +
    '<input type="checkbox">',
  )
  const radio = node.querySelector<HTMLInputElement>('input[type="radio"]')!
  const remove = vi.spyOn(radio, "removeEventListener")
  assert.throws(() => Mosaic(node, {
    state: { value: "" as string | boolean },
    elements: {
      'input[name="delivery"]': { sync: "value" },
      'input[type="checkbox"]': { sync: "value" },
    },
  }), 'sync key "value" cannot mix checkbox and string controls')
  assert.include(remove.mock.calls.map(([type]) => type), "change")
})

it.each(['<input type="file">', '<select multiple></select>', '<div></div>'])("rejects unsupported sync targets: %s", (html) => {
  const node = root(html)
  assert.throws(() => Mosaic(node, { state: { value: "" }, elements: { "*": { sync: "value" } } }), TypeError)
})

it("initialises sync before consumer input handlers in earlier bindings", () => {
  const node = root('<input value="initial">')
  const observed: string[] = []
  const controller = track(Mosaic(node, {
    state: { value: "", unmatched: "retained" },
    elements: {
      input: { on: { input: ({ state }) => { observed.push(state.value) } } },
      ":scope > input": { sync: "value" },
      ".missing": { sync: "unmatched" },
    },
  }))
  const input = node.querySelector("input")!
  input.value = "typed"
  input.dispatchEvent(new Event("input"))
  assert.deepEqual(observed, ["typed"])
  assert.equal(controller.getState().unmatched, "retained")
})

it.each([true, false])("initialises a checkbox from its live checked property: %s", (checked) => {
  const node = root('<input type="checkbox" value="custom" checked><output></output>')
  const input = node.querySelector("input")!
  input.checked = checked
  const controller = track(Mosaic(node, {
    state: { enabled: !checked },
    elements: {
      input: { sync: "enabled" },
      output: { text: ({ state }) => state.enabled },
    },
  }))
  assert.strictEqual(controller.getState().enabled, checked)
  assert.equal(node.querySelector("output")!.textContent, String(checked))
  assert.equal(input.value, "custom")
})

it("updates checkbox state automatically through real pointer and Space activation", async () => {
  const node = root('<input type="checkbox"><output></output>')
  const input = node.querySelector("input")!
  const controller = track(Mosaic(node, {
    state: { enabled: false },
    elements: {
      input: { sync: "enabled" },
      output: { text: ({ state }) => state.enabled },
    },
  }))
  await userEvent.click(input)
  assert.isTrue(controller.getState().enabled)
  await nextFrame()
  assert.equal(node.querySelector("output")!.textContent, "true")
  input.focus()
  await userEvent.keyboard(" ")
  assert.isFalse(controller.getState().enabled)
  await nextFrame()
  assert.equal(node.querySelector("output")!.textContent, "false")
})

it("updates before consumer input/change handlers, including change-only events", () => {
  const node = root('<input type="checkbox">')
  const input = node.querySelector("input")!
  const observed: [string, boolean][] = []
  const controller = track(Mosaic(node, {
    state: { enabled: false },
    elements: {
      input: { on: {
        input: ({ state, getState }) => {
          assert.strictEqual(state.enabled, getState().enabled)
          observed.push(["input", state.enabled])
        },
        change: ({ state }) => { observed.push(["change", state.enabled]) },
      } },
      ":scope > input": { sync: "enabled" },
    },
  }))
  input.checked = true
  input.dispatchEvent(new Event("change"))
  assert.isTrue(controller.getState().enabled)
  input.checked = false
  input.dispatchEvent(new Event("input"))
  input.dispatchEvent(new Event("change"))
  assert.deepEqual(observed, [["change", true], ["input", false], ["change", false]])
})

it("writes programmatic checkbox updates without redundant assignments or publications", async () => {
  const node = root('<input type="checkbox" value="custom">')
  const input = node.querySelector("input")!
  input.indeterminate = true
  const setter = vi.spyOn(input, "checked", "set")
  const controller = track(Mosaic(node, {
    state: { enabled: true },
    actions: { change: (state, enabled: boolean) => ({ ...state, enabled }) },
    elements: { input: { sync: "enabled" } },
  }))
  const subscriber = vi.fn()
  controller.subscribe(subscriber)
  assert.equal(setter.mock.calls.length, 0)
  await controller.dispatch("change", true)
  assert.isTrue(input.checked)
  assert.equal(setter.mock.calls.length, 1)
  await controller.dispatch("change", true)
  assert.equal(setter.mock.calls.length, 1)
  const publications = subscriber.mock.calls.length
  input.dispatchEvent(new Event("input"))
  input.dispatchEvent(new Event("change"))
  await nextFrame()
  assert.equal(subscriber.mock.calls.length, publications)
  await controller.dispatch("change", false)
  assert.isFalse(input.checked)
  assert.equal(setter.mock.calls.length, 2)
  assert.equal(input.value, "custom")
  assert.isTrue(input.indeterminate)
  assert.isFalse(input.hasAttribute("checked"))
})

it("mirrors one boolean across checkboxes using the first bound checkbox at mount", async () => {
  const node = root('<input id="first" type="checkbox" checked><input id="second" type="checkbox">')
  const [first, second] = node.querySelectorAll("input")
  const controller = track(Mosaic(node, {
    state: { enabled: true, unbound: true },
    actions: { change: (state, enabled: boolean) => ({ ...state, enabled }) },
    elements: {
      "#second": { sync: "enabled" },
      "#first": { sync: "enabled" },
      ".missing": { sync: "unbound" },
    },
  }))
  assert.deepEqual(controller.getState(), { enabled: false, unbound: true })
  assert.isFalse(first.checked)
  assert.isFalse(second.checked)
  await userEvent.click(first)
  await nextFrame()
  assert.isTrue(second.checked)
  await controller.dispatch("change", false)
  assert.isFalse(first.checked)
  assert.isFalse(second.checked)
})

it("removes checkbox listeners on destruction and supports rebinding", async () => {
  const node = root('<input type="checkbox">')
  const input = node.querySelector("input")!
  const original = track(Mosaic(node, { state: { enabled: false }, elements: { input: { sync: "enabled" } } }))
  original.destroy()
  input.checked = true
  input.dispatchEvent(new Event("input"))
  input.dispatchEvent(new Event("change"))
  assert.isFalse(original.getState().enabled)
  const replacement = track(Mosaic(node, { state: { enabled: false }, elements: { input: { sync: "enabled" } } }))
  assert.isTrue(replacement.getState().enabled)
  await userEvent.click(input)
  assert.isFalse(replacement.getState().enabled)
  assert.isFalse(original.getState().enabled)
})

it.each(["checkbox-first", "text-first"])("rejects mixed checkbox/string controls on a shared key and cleans up: %s", (order) => {
  const node = root('<input id="checkbox" type="checkbox"><input id="text" value="text">')
  const selectors = order === "checkbox-first" ? ["#checkbox", "#text"] : ["#text", "#checkbox"]
  const config = {
    state: { value: false as string | boolean },
    elements: Object.fromEntries(selectors.map((selector) => [selector, { sync: "value" as const }])),
  }
  const remove = vi.spyOn(node.querySelector(selectors[0])!, "removeEventListener")
  assert.throws(() => Mosaic(node, config), 'sync key "value" cannot mix checkbox and string controls')
  assert.isAtLeast(remove.mock.calls.length, 2)
})
