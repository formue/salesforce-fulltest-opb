import { createElement } from "lwc";
import CockpitBoard from "c/cockpitBoard";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const household = (over = {}) => ({
  householdId: "001a",
  householdUrl: "/001a",
  name: "Hansen Household",
  lastContact: "2026-09-01",
  daysSinceContact: 77,
  nextPortfolioReview: null,
  status: "overdue",
  mandateCount: 0,
  mandateValue: 0,
  ...over
});

const prospect = (over = {}) => ({
  id: "00Qa",
  url: "/00Qa",
  name: "Kari Nordmann",
  company: "Nordmann AS",
  status: "Open",
  rating: "Warm",
  source: "Web",
  daysOld: 12,
  lastActivity: "2026-11-01",
  daysSinceContact: 16,
  contactStatus: "ok",
  ...over
});

const mandate = (over = {}) => ({
  id: "006a",
  url: "/006a",
  name: "Discretionary mandate",
  accountName: "Ola Nordmann",
  accountUrl: "/001b",
  stage: "Present Proposal",
  amount: 4000000,
  closeDate: "2026-12-20",
  daysToClose: 33,
  probability: 60,
  nextStep: null,
  ...over
});

const boardData = (over = {}) => ({
  prospects: [prospect()],
  households: [household()],
  mandates: [mandate()],
  prospectTotal: 1,
  householdTotal: 1,
  mandateTotal: 1,
  columnLimit: 200,
  ...over
});

const mount = (props = {}) => {
  const el = createElement("c-cockpit-board", { is: CockpitBoard });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-board", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("shows a spinner and no columns while loading", async () => {
    const el = mount({ loading: true });
    await flush();
    expect(q(el, "lightning-spinner")).not.toBeNull();
    expect(q(el, ".c360-col")).toBeNull();
  });

  it("renders three columns with a card in each", async () => {
    const el = mount({ board: boardData() });
    await flush();
    expect(qa(el, ".c360-col")).toHaveLength(3);
    expect(qa(el, ".c360-card")).toHaveLength(3);
  });

  it("links every card to its record", async () => {
    const el = mount({ board: boardData() });
    await flush();
    expect(qa(el, ".c360-card").map((a) => a.getAttribute("href"))).toEqual([
      "/00Qa",
      "/001a",
      "/006a"
    ]);
  });

  it("filters all columns by the search term", async () => {
    const el = mount({ board: boardData(), searchTerm: "hansen" });
    await flush();
    // Only the household matches, so the other two columns show a no-match message.
    expect(qa(el, ".c360-card")).toHaveLength(1);
    expect(el.shadowRoot.textContent).toContain("Nothing matches your search");
  });

  it("admits that a capped column was only searched as far as it is loaded", async () => {
    // Denying a client exists when it is simply not loaded is worse than saying nothing.
    const el = mount({
      board: boardData({ householdTotal: 242 }),
      searchTerm: "nobody"
    });
    await flush();
    expect(el.shadowRoot.textContent).toContain("No match in the 1 loaded");
  });

  it("does not apply the household recency filters to prospects", async () => {
    const el = mount({
      board: boardData({ prospects: [prospect({ contactStatus: "ok" })] }),
      activeFilter: "never"
    });
    await flush();
    const hrefs = qa(el, ".c360-card").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/00Qa");
  });

  it("labels a lead with no logged activity without calling it never contacted", async () => {
    const el = mount({
      board: boardData({
        prospects: [
          prospect({ contactStatus: "never", daysSinceContact: null })
        ]
      })
    });
    await flush();
    expect(el.shadowRoot.textContent).toContain("No activity logged");
    expect(el.shadowRoot.textContent).not.toContain("Never contacted");
  });

  it("hides decorative avatars from assistive technology", async () => {
    const el = mount({ board: boardData() });
    await flush();
    qa(el, ".c360-avatar").forEach((a) =>
      expect(a.getAttribute("aria-hidden")).toBe("true")
    );
  });

  it("matches a mandate on its client name, not only its own name", async () => {
    const el = mount({ board: boardData(), searchTerm: "ola nordmann" });
    await flush();
    const hrefs = qa(el, ".c360-card").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/006a");
  });

  it("applies the overdue filter to households", async () => {
    const el = mount({
      board: boardData({
        households: [
          household(),
          household({ householdId: "001b", name: "Fresh", status: "ok" })
        ]
      }),
      activeFilter: "overdue"
    });
    await flush();
    const names = qa(el, ".c360-card__title").map((n) => n.textContent);
    expect(names).toContain("Hansen Household");
    expect(names).not.toContain("Fresh");
  });

  it("leaves mandates alone under a recency filter, which they have no notion of", async () => {
    const el = mount({ board: boardData(), activeFilter: "never" });
    await flush();
    const hrefs = qa(el, ".c360-card").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/006a");
  });

  it("labels a never-contacted household rather than showing a blank", async () => {
    const el = mount({
      board: boardData({
        households: [
          household({
            lastContact: null,
            daysSinceContact: null,
            status: "never"
          })
        ]
      })
    });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Never contacted");
  });

  it("formats mandate amounts as compact NOK", async () => {
    const el = mount({ board: boardData() });
    await flush();
    const amount = q(el, ".c360-card__amount").textContent;
    expect(amount).not.toContain("4000000");
    expect(amount).toMatch(/4/);
  });

  it("flags a mandate whose close date has passed", async () => {
    const el = mount({
      board: boardData({ mandates: [mandate({ daysToClose: -9 })] })
    });
    await flush();
    expect(el.shadowRoot.textContent).toContain("9 days overdue");
  });

  it("says when a column is showing only part of the total", async () => {
    const el = mount({ board: boardData({ householdTotal: 242 }) });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Showing 1 of 242");
  });

  it("distinguishes an empty column from a column with no matches", async () => {
    const el = mount({ board: boardData({ prospects: [], prospectTotal: 0 }) });
    await flush();
    expect(el.shadowRoot.textContent).toContain("No prospects");
    expect(el.shadowRoot.textContent).not.toContain("Nothing matches");
  });

  it("emits recordselect on a plain click and suppresses navigation", async () => {
    const el = mount({ board: boardData() });
    const handler = jest.fn();
    el.addEventListener("recordselect", handler);
    await flush();

    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    qa(el, ".c360-card")[1].dispatchEvent(event);

    expect(handler.mock.calls[0][0].detail).toEqual({
      type: "household",
      id: "001a"
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves a modified click to the browser so cards still work as links", async () => {
    // Turning a card into a panel-opener must not cost ctrl/cmd/middle-click.
    const el = mount({ board: boardData() });
    const handler = jest.fn();
    el.addEventListener("recordselect", handler);
    await flush();

    for (const init of [{ metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        ...init
      });
      q(el, ".c360-card").dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("carries the right type for each column", async () => {
    const el = mount({ board: boardData() });
    const handler = jest.fn();
    el.addEventListener("recordselect", handler);
    await flush();

    qa(el, ".c360-card").forEach((card) =>
      card.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      )
    );
    expect(handler.mock.calls.map((c) => c[0].detail.type)).toEqual([
      "prospect",
      "household",
      "mandate"
    ]);
  });

  it("renders the error state instead of columns", async () => {
    const el = mount({ error: "Boom" });
    await flush();
    expect(q(el, '[role="alert"]').textContent).toContain("Boom");
    expect(q(el, ".c360-col")).toBeNull();
  });
});
