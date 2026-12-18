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

const ROLES = [
  { value: "Advisor", count: 151 },
  { value: "Lawyer", count: 4 }
];

const tabs = (el) => qa(el, 'button[role="tab"]');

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
    expect(q(el, ".c360-bar__advisor")).toBeNull();
  });

  it("hands the advisors and the current choice to the searchable picker", async () => {
    const el = mount({
      canViewAny: true,
      advisors: ADVISORS,
      advisorId: "005b"
    });
    await flush();
    const picker = q(el, "c-cockpit-advisor-picker");
    expect(picker.advisors).toEqual(ADVISORS);
    expect(picker.value).toBe("005b");
  });

  it("asks for the View as roster once, when the picker is reached for", async () => {
    const el = mount({ canViewAny: true, advisors: [], advisorsLoading: true });
    const handler = jest.fn();
    el.addEventListener("advisorsneeded", handler);
    await flush();
    expect(q(el, "c-cockpit-advisor-picker").loading).toBe(true);
    const viewAs = q(el, ".c360-bar__viewas");
    viewAs.dispatchEvent(new CustomEvent("mouseenter"));
    viewAs.dispatchEvent(new CustomEvent("focusin"));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("asks for the team roles when the Filters menu opens", async () => {
    const el = mount({ scope: "team" });
    const handler = jest.fn();
    el.addEventListener("rolesneeded", handler);
    await flush();
    q(el, ".c360-bar__filters").dispatchEvent(new CustomEvent("open"));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("emits advisorchange when an advisor is picked", async () => {
    const el = mount({ canViewAny: true, advisors: ADVISORS });
    const handler = jest.fn();
    el.addEventListener("advisorchange", handler);
    await flush();
    q(el, ".c360-bar__advisor").dispatchEvent(
      new CustomEvent("change", { detail: { value: "005a" } })
    );
    expect(handler.mock.calls[0][0].detail.advisorId).toBe("005a");
  });

  it("debounces searchchange, because search hits the server", async () => {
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

  // ── View tabs ──────────────────────────────────────────────────────────────

  it("shows the views as real tabs, the week's work first and Pipeline last", async () => {
    const el = mount({ view: "overview" });
    await flush();
    expect(q(el, '[role="tablist"]')).not.toBeNull();
    expect(tabs(el).map((t) => t.dataset.view)).toEqual([
      "queue",
      "overview",
      "pipeline"
    ]);
    // Follow up and Household 360 are retired; the Overview covers both.
    const names = tabs(el).map((t) => t.textContent);
    expect(names.join(" ")).not.toContain("Follow up");
    expect(names.join(" ")).not.toContain("Household 360");
    // Only the current view is selected and in the Tab order.
    expect(tabs(el).map((t) => t.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false"
    ]);
    expect(tabs(el).map((t) => t.getAttribute("tabindex"))).toEqual([
      "-1",
      "0",
      "-1"
    ]);
  });

  it("shows the count behind each tab, and just the name until it is known", async () => {
    const el = mount({ tabCounts: { queue: 20, overview: 1204, pipeline: 0 } });
    await flush();
    const counts = tabs(el).map(
      (t) => t.querySelector(".c360-tabs__count")?.textContent ?? null
    );
    expect(counts[0]).toBe("20");
    // Grouped in the user's locale; the separator depends on it.
    expect(counts[1]).toMatch(/^1.?204$/);
    // A real zero is a count like any other.
    expect(counts[2]).toBe("0");
  });

  it("shows just a tab's name until its count is known", async () => {
    const el = mount({ tabCounts: { queue: 20 } });
    await flush();
    const counts = tabs(el).map(
      (t) => t.querySelector(".c360-tabs__count")?.textContent ?? null
    );
    // Not loaded yet: no "(0)" claiming an empty tab.
    expect(counts[1]).toBeNull();
    expect(counts[2]).toBeNull();
  });

  it("emits viewchange from a tab click, and not for the tab already open", async () => {
    const el = mount({ view: "queue" });
    const handler = jest.fn();
    el.addEventListener("viewchange", handler);
    await flush();
    tabs(el)[0].click();
    expect(handler).not.toHaveBeenCalled();
    tabs(el)[2].click();
    expect(handler.mock.calls[0][0].detail.view).toBe("pipeline");
  });

  it("moves between tabs with the arrow keys, wrapping at the ends", async () => {
    const el = mount({ view: "queue" });
    const handler = jest.fn();
    el.addEventListener("viewchange", handler);
    await flush();
    const list = q(el, '[role="tablist"]');
    list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    list.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    expect(handler.mock.calls.map((c) => c[0].detail.view)).toEqual([
      "pipeline",
      "overview",
      "pipeline"
    ]);
  });

  it("warms the likeliest next view when the advisor reaches for the tabs", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("prefetch", handler);
    await flush();
    q(el, ".c360-tabs").dispatchEvent(new CustomEvent("mouseenter"));
    expect(handler.mock.calls[0][0].detail.view).toBe("overview");
  });

  it("no longer carries the view or scope button groups", async () => {
    const el = mount({ scope: "team" });
    await flush();
    expect(q(el, "lightning-radio-group")).toBeNull();
    expect(q(el, ".c360-pill-btn")).toBeNull();
  });

  // ── Whose records ──────────────────────────────────────────────────────────

  it("offers one Book choice and maps scope and relation onto it", async () => {
    const cases = [
      [{ scope: "mine", relationFilter: "all" }, "mine"],
      // My team narrowed to what you own is the same book as Mine.
      [{ scope: "team", relationFilter: "owner" }, "mine"],
      [{ scope: "team", relationFilter: "all" }, "mineteam"],
      [{ scope: "team", relationFilter: "team" }, "teamonly"]
    ];
    for (const [props, expected] of cases) {
      const el = mount(props);
      // eslint-disable-next-line no-await-in-loop
      await flush();
      const book = q(el, ".c360-bar__bookpick");
      expect(book.options.map((o) => o.label)).toEqual([
        "My records",
        "My records + team",
        "Team only"
      ]);
      expect(book.value).toBe(expected);
      document.body.removeChild(el);
    }
  });

  it("raises one bookchange with scope and relation together", async () => {
    const el = mount({ scope: "mine" });
    const handler = jest.fn();
    el.addEventListener("bookchange", handler);
    await flush();
    const book = q(el, ".c360-bar__bookpick");
    book.dispatchEvent(
      new CustomEvent("change", { detail: { value: "mine" } })
    );
    expect(handler).not.toHaveBeenCalled();
    book.dispatchEvent(
      new CustomEvent("change", { detail: { value: "teamonly" } })
    );
    expect(handler.mock.calls[0][0].detail).toEqual({
      scope: "team",
      relation: "team"
    });
  });

  // ── Filters menu ───────────────────────────────────────────────────────────

  it("offers team roles in the Filters menu only for a team book", async () => {
    const mine = mount({ scope: "mine", teamRoles: ROLES });
    await flush();
    expect(qa(mine, ".c360-bar__roleitem")).toHaveLength(0);

    const el = mount({ scope: "team", teamRoles: ROLES, teamRole: "Lawyer" });
    await flush();
    const items = qa(el, ".c360-bar__roleitem");
    expect(items.map((i) => i.label)).toEqual([
      "All roles",
      "Advisor (151)",
      "Lawyer (4)"
    ]);
    expect(items.map((i) => i.checked)).toEqual([false, false, true]);
    // A narrowed book never goes unnoticed.
    expect(q(el, ".c360-bar__filters").label).toBe("Filters (1)");
    expect(q(mine, ".c360-bar__filters").label).toBe("Filters");
  });

  it("raises rolechange and openinchange from the one Filters menu", async () => {
    const el = mount({ scope: "team", teamRoles: ROLES, openIn: "here" });
    const role = jest.fn();
    const openIn = jest.fn();
    el.addEventListener("rolechange", role);
    el.addEventListener("openinchange", openIn);
    await flush();

    const open = qa(el, ".c360-bar__openitem");
    expect(open.map((i) => i.checked)).toEqual([false, true, false]);

    const menu = q(el, ".c360-bar__filters");
    menu.dispatchEvent(
      new CustomEvent("select", { detail: { value: "role:Lawyer" } })
    );
    menu.dispatchEvent(
      new CustomEvent("select", { detail: { value: "role:" } })
    );
    menu.dispatchEvent(
      new CustomEvent("select", { detail: { value: "open:newtab" } })
    );
    expect(role.mock.calls.map((c) => c[0].detail.role)).toEqual([
      "Lawyer",
      ""
    ]);
    expect(openIn.mock.calls[0][0].detail).toEqual({ value: "newtab" });
  });

  it("emits refresh", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("refresh", handler);
    await flush();
    q(el, ".c360-bar__refresh").dispatchEvent(new CustomEvent("click"));
    expect(handler).toHaveBeenCalled();
  });
});
