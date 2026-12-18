import { createElement } from "lwc";
import CockpitAdvisorPicker from "c/cockpitAdvisorPicker";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

// Deliberately not in name order: the Apex read sorts by book size.
const ADVISORS = [
  { label: "Nina Wiik", value: "005b", detail: "657 households" },
  { label: "Åse Østby", value: "005c", detail: "12 households" },
  { label: "Annika Lundberg", value: "005d", detail: "148 households" },
  { label: "jonas Abraham", value: "005a", detail: "242 households" }
];

const mount = (props = {}) => {
  const el = createElement("c-cockpit-advisor-picker", {
    is: CockpitAdvisorPicker
  });
  Object.assign(el, { advisors: ADVISORS, ...props });
  document.body.appendChild(el);
  return el;
};

const names = (el) =>
  qa(el, ".slds-listbox__option-text").map((n) => n.textContent.trim());

const type = async (el, text) => {
  const input = q(el, "input");
  input.value = text;
  input.dispatchEvent(new CustomEvent("input"));
  await flush();
};

describe("c-cockpit-advisor-picker", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("shows who is selected while closed", async () => {
    const el = mount({ value: "005d" });
    await flush();
    expect(q(el, "input").value).toBe("Annika Lundberg");
    const empty = mount({ value: "" });
    await flush();
    expect(q(empty, "input").value).toBe("My own book");
  });

  it("lists my own book first, then every advisor A to Z", async () => {
    const el = mount();
    await flush();
    q(el, "input").dispatchEvent(new CustomEvent("focus"));
    await flush();
    expect(q(el, ".slds-combobox").classList).toContain("slds-is-open");
    expect(names(el)).toEqual([
      "My own book",
      "Annika Lundberg",
      "Åse Østby",
      "jonas Abraham",
      "Nina Wiik"
    ]);
  });

  it("filters as you type, ignoring case and accents", async () => {
    const el = mount();
    await flush();
    q(el, "input").dispatchEvent(new CustomEvent("focus"));
    await type(el, "ase");
    expect(names(el)).toEqual(["Åse Østby"]);
    await type(el, "AN");
    expect(names(el)).toEqual(["Annika Lundberg"]);
    expect(q(el, ".c360-ap__count").textContent).toContain(
      "1 of 4 advisors in your department"
    );
  });

  it("says when nobody sits in the viewer's department", async () => {
    const el = mount({ advisors: [] });
    await flush();
    q(el, "input").dispatchEvent(new CustomEvent("focus"));
    await flush();
    expect(q(el, ".c360-ap__count").textContent.trim()).toBe(
      "No advisors in your department"
    );
    // My own book is always there to go back to.
    expect(names(el)).toEqual(["My own book"]);
  });

  it("says it is loading while the roster is on its way, never 'nobody'", async () => {
    const el = mount({ advisors: [], loading: true, value: "005d" });
    await flush();
    // A remembered advisor whose name has not arrived is not "My own book".
    expect(q(el, "input").value).toBe("Loading advisors…");
    q(el, "input").dispatchEvent(new CustomEvent("focus"));
    await flush();
    expect(q(el, ".c360-ap__count").textContent.trim()).toBe(
      "Loading advisors…"
    );
  });

  it("says so when nobody matches", async () => {
    const el = mount();
    await flush();
    q(el, "input").dispatchEvent(new CustomEvent("focus"));
    await type(el, "zzz");
    expect(names(el)).toEqual([]);
    expect(el.shadowRoot.textContent).toContain("No advisor matches");
  });

  it("emits the picked advisor on mouse pick", async () => {
    const el = mount();
    const change = jest.fn();
    el.addEventListener("change", change);
    await flush();
    q(el, "input").dispatchEvent(new CustomEvent("focus"));
    await flush();
    q(el, '[role="option"][data-value="005c"]').dispatchEvent(
      new CustomEvent("mousedown")
    );
    await flush();
    expect(change.mock.calls[0][0].detail.value).toBe("005c");
    expect(q(el, ".slds-combobox").classList).not.toContain("slds-is-open");
  });

  it("moves with the arrow keys and picks with Enter", async () => {
    const el = mount({ value: "" });
    const change = jest.fn();
    el.addEventListener("change", change);
    await flush();
    const input = q(el, "input");
    input.dispatchEvent(new CustomEvent("focus"));
    await flush();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    await flush();
    expect(input.getAttribute("aria-activedescendant")).toBeTruthy();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await flush();
    expect(change.mock.calls[0][0].detail.value).toBe("005d");
  });

  it("closes on Escape without changing anything", async () => {
    const el = mount({ value: "005b" });
    const change = jest.fn();
    el.addEventListener("change", change);
    await flush();
    const input = q(el, "input");
    input.dispatchEvent(new CustomEvent("focus"));
    await flush();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flush();
    expect(q(el, ".slds-combobox").classList).not.toContain("slds-is-open");
    expect(input.value).toBe("Nina Wiik");
    expect(change).not.toHaveBeenCalled();
  });
});
