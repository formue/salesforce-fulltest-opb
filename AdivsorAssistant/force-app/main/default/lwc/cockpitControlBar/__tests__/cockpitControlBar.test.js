import { createElement } from "lwc";
import CockpitControlBar from "c/cockpitControlBar";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const mount = (props = {}) => {
  const el = createElement("c-cockpit-control-bar", { is: CockpitControlBar });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

const ADVISORS = [
  { label: "Jonas Abraham", value: "005a", detail: "242 households" },
  { label: "Nina Wiik", value: "005b", detail: "657 households" }
];

describe("c-cockpit-control-bar", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("hides the advisor picker without the permission", async () => {
    const el = mount({ canViewAny: false, advisors: ADVISORS });
    await flush();
    expect(q(el, "lightning-combobox")).toBeNull();
  });

  it("shows the advisor picker with the permission", async () => {
    const el = mount({ canViewAny: true, advisors: ADVISORS });
    await flush();
    expect(q(el, "lightning-combobox")).not.toBeNull();
  });

  it("offers my own book as the first option and labels advisors with their size", async () => {
    const el = mount({ canViewAny: true, advisors: ADVISORS });
    await flush();
    const options = q(el, "lightning-combobox").options;
    expect(options[0]).toEqual({ label: "My own book", value: "" });
    expect(options[1].label).toBe("Jonas Abraham · 242 households");
  });

  it("emits advisorchange when an advisor is picked", async () => {
    const el = mount({ canViewAny: true, advisors: ADVISORS });
    const handler = jest.fn();
    el.addEventListener("advisorchange", handler);
    await flush();
    q(el, "lightning-combobox").dispatchEvent(
      new CustomEvent("change", { detail: { value: "005a" } })
    );
    expect(handler.mock.calls[0][0].detail.advisorId).toBe("005a");
  });

  it("debounces searchchange, because search now hits the server", async () => {
    jest.useFakeTimers();
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("searchchange", handler);
    await flush();

    const input = q(el, "lightning-input");
    for (const term of ["h", "ha", "han", "hansen"]) {
      input.value = term;
      input.dispatchEvent(new CustomEvent("change"));
    }
    expect(handler).not.toHaveBeenCalled();

    jest.runAllTimers();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail.term).toBe("hansen");
    jest.useRealTimers();
  });

  it("offers the four views, with the week's work first", async () => {
    // The Households table is retired; Household 360 is where households live.
    const el = mount();
    await flush();
    const views = qa(el, "lightning-radio-group")[1].options;
    expect(views.map((v) => v.value)).toEqual([
      "queue",
      "browse",
      "household360",
      "board"
    ]);
  });

  it("no longer carries its own filter pills", async () => {
    const el = mount();
    await flush();
    expect(q(el, ".c360-pill-btn")).toBeNull();
  });

  it("emits scopechange and viewchange from the toggles", async () => {
    const el = mount();
    const scope = jest.fn();
    const view = jest.fn();
    el.addEventListener("scopechange", scope);
    el.addEventListener("viewchange", view);
    await flush();
    const groups = qa(el, "lightning-radio-group");
    groups[0].dispatchEvent(
      new CustomEvent("change", { detail: { value: "team" } })
    );
    groups[1].dispatchEvent(
      new CustomEvent("change", { detail: { value: "board" } })
    );
    expect(scope.mock.calls[0][0].detail.scope).toBe("team");
    expect(view.mock.calls[0][0].detail.view).toBe("board");
  });

  it("emits refresh", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("refresh", handler);
    await flush();
    q(el, "lightning-button-icon").dispatchEvent(new CustomEvent("click"));
    expect(handler).toHaveBeenCalled();
  });
});
