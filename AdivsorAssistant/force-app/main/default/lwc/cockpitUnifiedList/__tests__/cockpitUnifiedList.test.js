import { createElement } from "lwc";
import CockpitUnifiedList from "c/cockpitUnifiedList";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const row = (over = {}) => ({
  id: "001a",
  url: "/001a",
  recordType: "household",
  typeLabel: "Household",
  name: "Arvid Dale Household",
  subtitle: "2 members",
  badge: "1 open opp",
  attentionDays: 686,
  attentionLabel: "686 d since contact",
  attentionVariant: "critical",
  amount: 8000000,
  ...over
});

const COHORTS = [
  { key: "never", count: 18 },
  { key: "over2y", count: 39 },
  { key: "y1to2", count: 163 },
  { key: "m6to12", count: 112 },
  { key: "recent", count: 1 }
];

const list = (over = {}) => ({
  cohorts: COHORTS,
  totalCount: 981,
  personCount: 614,
  businessCount: 276,
  householdCount: 441,
  prospectCount: 26,
  mandateCount: 65,
  shown: 504,
  rows: [row()],
  ...over
});

const mount = (props = {}) => {
  const el = createElement("c-cockpit-unified-list", {
    is: CockpitUnifiedList
  });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-unified-list", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("shows the recency spread, which is what replaced the overdue flag", async () => {
    // "Overdue" was true of 249 of 250 households and told an advisor nothing. The
    // spread across these five is what tells them where to start.
    const el = mount({ list: list() });
    await flush();
    const counts = qa(el, ".c360-cohort__n").map((n) => n.textContent);
    expect(counts).toEqual(["333", "18", "39", "163", "112", "1"]);
    const labels = qa(el, ".c360-cohort__l").map((l) => l.textContent);
    expect(labels).toEqual([
      "Any",
      "Never",
      "Over 2y",
      "1–2y",
      "6–12m",
      "Recent"
    ]);
  });

  it("marks the active cohort and emits cohortfilter", async () => {
    const el = mount({ list: list(), cohortFilter: "over2y" });
    const handler = jest.fn();
    el.addEventListener("cohortfilter", handler);
    await flush();

    const chips = qa(el, ".c360-cohort");
    expect(chips[2].getAttribute("aria-pressed")).toBe("true");
    expect(chips[0].getAttribute("aria-pressed")).toBe("false");

    chips[1].click();
    expect(handler.mock.calls[0][0].detail.cohortFilter).toBe("never");
  });

  it("clears the cohort from the Any chip", async () => {
    const el = mount({ list: list(), cohortFilter: "never" });
    const handler = jest.fn();
    el.addEventListener("cohortfilter", handler);
    await flush();
    qa(el, ".c360-cohort")[0].click();
    expect(handler.mock.calls[0][0].detail.cohortFilter).toBe("");
  });

  it("offers people and businesses, not households", async () => {
    // The advisor follows up a person or a company; the household is context, and has
    // its own view. LastActivityDate is set on 369 of 614 person accounts against 2 of
    // 242 households, so this is also where the data actually is.
    const el = mount({ list: list() });
    await flush();
    const chips = qa(el, ".c360-chipbtn").map((c) => c.textContent.trim());
    expect(chips).toHaveLength(5);
    expect(chips[0]).toContain("981");
    expect(chips[1]).toContain("614");
    expect(chips[2]).toContain("276");
    expect(chips[3]).toContain("26");
    expect(chips[4]).toContain("65");
    expect(chips.join(" ")).not.toContain("441");
  });

  it("marks the active type chip for assistive technology", async () => {
    const el = mount({ list: list(), typeFilter: "person" });
    await flush();
    const chips = qa(el, ".c360-chipbtn");
    expect(chips[1].getAttribute("aria-pressed")).toBe("true");
    expect(chips[0].getAttribute("aria-pressed")).toBe("false");
  });

  it("emits typefilter when a chip is clicked", async () => {
    const el = mount({ list: list() });
    const handler = jest.fn();
    el.addEventListener("typefilter", handler);
    await flush();
    qa(el, ".c360-chipbtn")[2].click();
    expect(handler.mock.calls[0][0].detail.typeFilter).toBe("business");
  });

  it("renders a row with its type, badge and attention label", async () => {
    const el = mount({ list: list() });
    await flush();
    const text = el.shadowRoot.textContent;
    expect(text).toContain("Arvid Dale Household");
    expect(text).toContain("Household");
    expect(text).toContain("1 open opp");
    // Relative to read, exact on hover.
    expect(text).toContain("almost 2 years ago");
    expect(q(el, ".c360-tag_critical").title).toBe("686 d since contact");
  });

  it("colours the attention tag by variant", async () => {
    const el = mount({
      list: list({
        rows: [
          row({ attentionVariant: "never", attentionLabel: "Never contacted" })
        ]
      })
    });
    await flush();
    expect(q(el, ".c360-tag_never")).not.toBeNull();
  });

  it("formats the amount compactly rather than showing raw digits", async () => {
    const el = mount({ list: list() });
    await flush();
    const amount = q(el, ".c360-item__amount").textContent;
    expect(amount).not.toContain("8000000");
  });

  it("marks the selected row", async () => {
    const el = mount({ list: list(), selectedId: "001a" });
    await flush();
    const item = q(el, ".c360-item");
    expect(item.className).toContain("c360-item_selected");
    expect(item.getAttribute("aria-current")).toBe("true");
  });

  it("emits recordselect on a plain click and suppresses navigation", async () => {
    const el = mount({ list: list() });
    const handler = jest.fn();
    el.addEventListener("recordselect", handler);
    await flush();

    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    q(el, ".c360-item").dispatchEvent(event);

    expect(handler.mock.calls[0][0].detail).toEqual({
      type: "household",
      id: "001a"
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves a ctrl-click alone, which is the one way out that never prompts", async () => {
    const el = mount({ list: list() });
    const handler = jest.fn();
    el.addEventListener("recordselect", handler);
    await flush();

    const event = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true
    });
    q(el, ".c360-item").dispatchEvent(event);
    expect(handler).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("distinguishes an empty scope from a search with no match", async () => {
    const empty = mount({ list: list({ rows: [] }) });
    await flush();
    expect(empty.shadowRoot.textContent).toContain("Nothing in scope");
    document.body.removeChild(empty);

    const noMatch = mount({ list: list({ rows: [] }), searchTerm: "zzz" });
    await flush();
    expect(noMatch.shadowRoot.textContent).toContain("No match");
  });

  it("admits when the list is capped", async () => {
    const el = mount({ list: list({ totalCount: 900, shown: 500 }) });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Showing 500 of 900");
  });

  it("still admits the cap while a type filter is active", async () => {
    // Suppressing the notice under a filter hid the truncation in the case most likely
    // to mislead: 500 of 3,658 leads looked like the whole book.
    const el = mount({
      list: list({ prospectCount: 3658, shown: 500 }),
      typeFilter: "prospect"
    });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Showing 500 of 3658");
  });

  it("still admits the cap while searching", async () => {
    const el = mount({
      list: list({ totalCount: 900, shown: 500 }),
      searchTerm: "a"
    });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Showing 500 of 900");
  });

  it("counts against the right type under the People and Businesses filters", async () => {
    // These fell through to totalCount, so 300 people on screen read "300 of 981".
    const people = mount({
      list: list({ personCount: 614, shown: 300 }),
      typeFilter: "person"
    });
    await flush();
    expect(people.shadowRoot.textContent).toContain("Showing 300 of 614");
    document.body.removeChild(people);

    const biz = mount({
      list: list({ businessCount: 276, shown: 200 }),
      typeFilter: "business"
    });
    await flush();
    expect(biz.shadowRoot.textContent).toContain("Showing 200 of 276");
  });

  it("shows the error state instead of rows", async () => {
    const el = mount({ error: "Boom" });
    await flush();
    expect(q(el, '[role="alert"]').textContent).toContain("Boom");
    expect(q(el, ".c360-item")).toBeNull();
  });
});
