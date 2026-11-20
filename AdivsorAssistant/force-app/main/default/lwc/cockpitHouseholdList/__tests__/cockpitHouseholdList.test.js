import { createElement } from "lwc";
import CockpitHouseholdList from "c/cockpitHouseholdList";

const flush = () => Promise.resolve().then(() => Promise.resolve());

const LIST = {
  householdCount: 3,
  shown: 3,
  rows: [
    {
      id: "001A",
      name: "Arvid Dale Household",
      subtitle: "2 members",
      badge: "1 open opp",
      attentionDays: 686,
      attentionLabel: "686 d since contact",
      attentionVariant: "critical",
      cohort: "y1to2",
      value: 12000000
    },
    {
      id: "001B",
      name: "Agata Wojcik Household",
      subtitle: "1 member",
      attentionDays: null,
      attentionLabel: "Never contacted",
      attentionVariant: "never",
      cohort: "never",
      value: null
    },
    {
      id: "001C",
      name: "Aasmund Rygnestad Household",
      subtitle: "3 members",
      attentionDays: 20,
      attentionLabel: "20 d since contact",
      attentionVariant: "ok",
      cohort: "recent",
      value: 500000
    }
  ]
};

const mount = (props = {}) => {
  const el = createElement("c-cockpit-household-list", {
    is: CockpitHouseholdList
  });
  Object.assign(el, { list: LIST, ...props });
  document.body.appendChild(el);
  return el;
};

const rowButtons = (el) =>
  el.shadowRoot.querySelectorAll("button.c360-hl-row__button");

describe("c-cockpit-household-list", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("lists every household as a keyboard-reachable button", async () => {
    const el = mount({ selectedId: "001B" });
    await flush();
    const buttons = rowButtons(el);
    expect(buttons).toHaveLength(3);
    expect(buttons[1].getAttribute("aria-current")).toBe("true");
    expect(buttons[0].getAttribute("aria-current")).toBe("false");
    expect(buttons[1].textContent).toContain("Never contacted");
  });

  it("raises householdselect with the id when a row is chosen", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("householdselect", handler);
    await flush();
    rowButtons(el)[2].click();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail).toEqual({ id: "001C" });
  });

  it("filters by name instantly, without a server round trip", async () => {
    const el = mount();
    await flush();
    const input = el.shadowRoot.querySelector("lightning-input");
    input.value = "wojcik";
    input.dispatchEvent(new CustomEvent("change"));
    await flush();
    const buttons = rowButtons(el);
    expect(buttons).toHaveLength(1);
    expect(buttons[0].dataset.id).toBe("001B");
  });

  it("filters by recency cohort and only offers cohorts that have rows", async () => {
    const el = mount();
    await flush();
    const combo = el.shadowRoot.querySelector("lightning-combobox");
    // Any + the three cohorts present; Over 2 years and 6–12 months have no rows.
    expect(combo.options.map((o) => o.value)).toEqual([
      "",
      "never",
      "y1to2",
      "recent"
    ]);
    expect(combo.options[1].label).toBe("Never contacted (1)");
    combo.dispatchEvent(
      new CustomEvent("change", { detail: { value: "never" } })
    );
    await flush();
    expect(rowButtons(el)).toHaveLength(1);
    expect(rowButtons(el)[0].dataset.id).toBe("001B");
    expect(combo.value).toBe("never");
  });

  it("shows contact health as a standard icon in the row's badge", async () => {
    const el = mount();
    await flush();
    const icons = el.shadowRoot.querySelectorAll(
      ".c360-hl-status lightning-icon"
    );
    expect(Array.from(icons).map((i) => i.variant)).toEqual([
      "error",
      "error",
      "success"
    ]);
  });

  it("says so when the filter matches nothing, rather than going blank", async () => {
    const el = mount();
    await flush();
    const input = el.shadowRoot.querySelector("lightning-input");
    input.value = "zzz";
    input.dispatchEvent(new CustomEvent("change"));
    await flush();
    expect(
      el.shadowRoot.querySelector(".c360-hl__empty").textContent
    ).toContain("No household matches");
  });

  it("shows stencils on first load instead of a spinner", async () => {
    const el = mount({ list: undefined, loading: true });
    await flush();
    expect(
      el.shadowRoot.querySelectorAll(".c360-hl-skel").length
    ).toBeGreaterThan(0);
    expect(rowButtons(el)).toHaveLength(0);
  });
});
