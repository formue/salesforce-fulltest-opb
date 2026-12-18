import { createElement } from "lwc";
import CockpitOverview from "c/cockpitOverview";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const row = (over) => ({
  url: `/${over.id}`,
  attentionDays: 120,
  attentionVariant: "overdue",
  attentionLabel: "120 d",
  relation: "owner",
  relationLabel: "Owner",
  ...over
});

const LIST = {
  prospectCount: 2,
  personCount: 2,
  businessCount: 1,
  mandateCount: 1,
  rows: [
    row({ id: "00Q1", recordType: "prospect", name: "Liv Kristensen" }),
    row({ id: "00Q2", recordType: "prospect", name: "Jorunn Berg" }),
    row({
      id: "001P1",
      recordType: "person",
      name: "Kari Dale",
      value: 2000000,
      lastContactKind: "call"
    }),
    row({
      id: "001P2",
      recordType: "person",
      name: "Arvid Dale",
      value: 0,
      attentionDays: null
    }),
    row({ id: "001B1", recordType: "business", name: "Dale Holding AS" }),
    row({
      id: "006A",
      recordType: "mandate",
      name: "Dale - Proposal",
      amount: 5000000,
      stage: "Present Proposal",
      probability: 60,
      daysInStage: 12,
      attentionLabel: "42 days overdue"
    })
  ]
};

const HOUSEHOLDS = {
  householdCount: 2,
  rows: [
    row({
      id: "001H1",
      recordType: "household",
      name: "Dale Household",
      value: 9000000,
      subtitle: "2 members",
      lastContactKind: "event"
    }),
    row({
      id: "001H2",
      recordType: "household",
      name: "Åse Berg Household",
      attentionDays: null,
      reviewDays: -3,
      reviewDate: "2026-12-14"
    })
  ]
};

const mount = (props = {}) => {
  const el = createElement("c-cockpit-overview", { is: CockpitOverview });
  Object.assign(el, { list: LIST, ...props });
  document.body.appendChild(el);
  return el;
};

const columnTitles = (el) =>
  qa(el, ".c360-ov-col__title").map((t) => t.textContent.trim());
const namesIn = (col) =>
  Array.from(col.querySelectorAll(".c360-ov-row__name")).map((n) =>
    n.textContent.trim()
  );

const buttons = (el) =>
  qa(el, ".c360-ovp__colbtn").map((b) => ({
    key: b.dataset.key,
    label: b.textContent.trim(),
    pressed: b.getAttribute("aria-pressed"),
    disabled: b.disabled
  }));
const toggle = (el, key) =>
  q(el, `.c360-ovp__colbtn[data-key="${key}"]`).click();

describe("c-cockpit-overview", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    try {
      window.localStorage.clear();
    } catch {
      /* ignore */
    }
  });

  it("shows Leads, Accounts and Opportunities as three columns with their counts", async () => {
    const el = mount();
    await flush();
    expect(columnTitles(el)).toEqual(["Leads", "Accounts", "Opportunities"]);
    const cols = qa(el, ".c360-ov-col");
    expect(namesIn(cols[0])).toEqual(["Liv Kristensen", "Jorunn Berg"]);
    // Person and Business Accounts share the Accounts column.
    expect(namesIn(cols[1])).toEqual([
      "Kari Dale",
      "Arvid Dale",
      "Dale Holding AS"
    ]);
    expect(namesIn(cols[2])).toEqual(["Dale - Proposal"]);
    expect(
      cols.map((c) => c.querySelector(".slds-badge_inverse").textContent)
    ).toEqual(["2", "3", "1"]);
    // Each column wears its record type's colour.
    expect(cols[0].classList).toContain("c360-tone_prospect");
    expect(cols[2].classList).toContain("c360-tone_mandate");
    expect(q(el, ".c360-ov").classList).not.toContain("c360-ov_focus");
  });

  it("keeps each row simple: how the account was last contacted, the deal's stage", async () => {
    const el = mount();
    await flush();
    const cols = qa(el, ".c360-ov-col");
    const kari = cols[1].querySelector(".c360-ov-row");
    expect(kari.querySelector(".c360-ov-status").textContent).toContain(
      "Call ·"
    );
    expect(kari.querySelector(".c360-ov-row__value")).not.toBeNull();
    // No contact at all says so, and a zero value stays blank.
    const arvid = cols[1].querySelectorAll(".c360-ov-row")[1];
    expect(arvid.querySelector(".c360-ov-status").textContent).toContain(
      "Never contacted"
    );
    expect(arvid.querySelector(".c360-ov-row__value")).toBeNull();
    const deal = cols[2].querySelector(".c360-ov-row");
    expect(deal.querySelector(".c360-ov-stage").textContent).toBe(
      "Present Proposal"
    );
    expect(deal.querySelector(".c360-ov-status").textContent).toContain(
      "42 days overdue"
    );
    // Log call and New task sit beside every row.
    expect(qa(el, "c-cockpit-row-actions")).toHaveLength(6);
  });

  it("selects a record with its type and why it is here", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("recordselect", handler);
    await flush();
    qa(el, ".c360-ov-col")[2].querySelector("a.c360-ov-row__select").click();
    expect(handler.mock.calls[0][0].detail).toEqual({
      id: "006A",
      type: "mandate",
      reason: "42 days overdue"
    });
  });

  it("leaves a modified click to the browser", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("recordselect", handler);
    await flush();
    q(el, "a.c360-ov-row__select").dispatchEvent(
      new MouseEvent("click", { bubbles: true, ctrlKey: true })
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it("keeps the record's column on the left third and opens it on the right", async () => {
    const el = mount({ selectedId: "001P1", selectedType: "person" });
    await flush();
    const layout = q(el, ".c360-ov");
    expect(layout.classList).toContain("c360-ov_focus");
    // The way back across the top, then the record's column, then the record itself.
    const order = Array.from(layout.children).map((c) => {
      return c.classList.contains("c360-ov-col") ? "column" : c.className;
    });
    expect(order).toEqual(["c360-ov__back", "column", "c360-ov__detail"]);
    expect(layout.querySelector('slot[name="detail"]')).not.toBeNull();
    expect(columnTitles(el)).toEqual(["Accounts"]);
    const selected = q(el, ".c360-ov-row_selected");
    expect(selected.querySelector(".c360-ov-row__name").textContent).toBe(
      "Kari Dale"
    );
    expect(q(el, ".c360-ov-row_selected a").getAttribute("aria-current")).toBe(
      "true"
    );
  });

  it("goes back to the three columns", async () => {
    const el = mount({ selectedId: "006A", selectedType: "mandate" });
    const back = jest.fn();
    el.addEventListener("back", back);
    await flush();
    expect(q(el, ".c360-ov__crumb").textContent).toBe(
      "Overview · Opportunities"
    );
    q(el, ".c360-ov__back lightning-button").click();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("says what the search matched, and steps an empty column aside", async () => {
    // The server applied the search; a column with nothing in it gives up its space.
    const matches = {
      ...LIST,
      rows: LIST.rows.filter((r) => r.name.includes("Dale"))
    };
    const el = mount({ list: matches, searchTerm: "dale" });
    await flush();
    expect(q(el, ".c360-ovp__searching").textContent).toContain("dale");
    expect(columnTitles(el)).toEqual(["Accounts", "Opportunities"]);
    expect(q(el, ".c360-ov").className).toContain("c360-ov_cols-2");
    const cols = qa(el, ".c360-ov-col");
    expect(namesIn(cols[0])).toHaveLength(3);
    expect(namesIn(cols[1])).toEqual(["Dale - Proposal"]);
    // Its button greys out and says why.
    const leads = q(el, '.c360-ovp__colbtn[data-key="leads"]');
    expect(leads.disabled).toBe(true);
    expect(leads.title).toBe("No leads to show");
  });

  describe("column buttons", () => {
    it("offers Leads, Accounts and Opportunities, all on by default, with counts", async () => {
      const el = mount();
      await flush();
      expect(buttons(el)).toEqual([
        {
          key: "leads",
          label: "Leads (2)",
          pressed: "true",
          disabled: false
        },
        {
          // No households read here: greyed out, its column steps aside.
          key: "households",
          label: "Households (0)",
          pressed: "false",
          disabled: true
        },
        {
          key: "accounts",
          label: "Accounts (3)",
          pressed: "true",
          disabled: false
        },
        {
          key: "opportunities",
          label: "Opportunities (1)",
          pressed: "true",
          disabled: false
        }
      ]);
      expect(q(el, ".c360-ovp__cols").getAttribute("role")).toBe("group");
      expect(q(el, ".c360-ov").className).toContain("c360-ov_cols-3");
    });

    it("shows one, two or three columns as they are switched", async () => {
      const el = mount();
      await flush();
      toggle(el, "leads");
      await flush();
      expect(columnTitles(el)).toEqual(["Accounts", "Opportunities"]);
      expect(q(el, ".c360-ov").className).toContain("c360-ov_cols-2");
      toggle(el, "opportunities");
      await flush();
      expect(columnTitles(el)).toEqual(["Accounts"]);
      expect(q(el, ".c360-ov").className).toContain("c360-ov_cols-1");
      expect(buttons(el)[0].pressed).toBe("false");
      toggle(el, "leads");
      await flush();
      expect(columnTitles(el)).toEqual(["Leads", "Accounts"]);
    });

    it("never lets the last column showing be switched off", async () => {
      const el = mount();
      await flush();
      toggle(el, "leads");
      toggle(el, "opportunities");
      await flush();
      const accounts = q(el, '.c360-ovp__colbtn[data-key="accounts"]');
      expect(accounts.disabled).toBe(true);
      expect(accounts.getAttribute("aria-pressed")).toBe("true");
      expect(accounts.title).toBe("At least one column stays on");
      expect(columnTitles(el)).toEqual(["Accounts"]);
    });

    it("remembers which columns are off across visits", async () => {
      let el = mount();
      await flush();
      toggle(el, "opportunities");
      await flush();
      document.body.removeChild(el);
      el = mount();
      await flush();
      expect(columnTitles(el)).toEqual(["Leads", "Accounts"]);
      expect(buttons(el)[3].pressed).toBe("false");
    });

    it("says so across the panel when every column showing is empty", async () => {
      const el = mount({ list: { ...LIST, rows: [] } });
      await flush();
      expect(qa(el, ".c360-ov-col")).toHaveLength(0);
      expect(buttons(el).every((b) => b.disabled)).toBe(true);
      expect(q(el, ".c360-ov__allempty")).not.toBeNull();
    });

    it("leaves the open record's column alone", async () => {
      const el = mount({ selectedId: "00Q1", selectedType: "prospect" });
      await flush();
      toggle(el, "leads");
      await flush();
      // Hiding Leads in the overview never closes the lead that is open.
      expect(columnTitles(el)).toEqual(["Leads"]);
    });
  });

  it("narrows only the Accounts column by last contact and annual review", async () => {
    const list = {
      ...LIST,
      rows: [
        ...LIST.rows.slice(0, 4),
        row({
          id: "001B1",
          recordType: "business",
          name: "Dale Holding AS",
          reviewDays: -12,
          reviewDate: "2026-12-03"
        }),
        LIST.rows[5]
      ]
    };
    const el = mount({ list });
    await flush();
    const [, , review] = qa(el, "lightning-combobox");
    review.dispatchEvent(
      new CustomEvent("change", { detail: { value: "expired" } })
    );
    await flush();
    const cols = qa(el, ".c360-ov-col");
    // Leads and opportunities have no annual review; they stay as they were.
    expect(namesIn(cols[0])).toHaveLength(2);
    expect(namesIn(cols[1])).toEqual(["Dale Holding AS"]);
    expect(namesIn(cols[2])).toHaveLength(1);
    // The expired review shows on the row, in the error colour.
    const badge = cols[1].querySelector(".c360-ov-review");
    expect(badge.classList).toContain("c360-ov-review_expired");
    expect(badge.textContent).toContain("Expired");
  });

  it("uses This week's header, with the buttons and filters on the row below", async () => {
    const el = mount();
    await flush();
    // Headline with the count and a line under it, as on This week; no help icon.
    expect(q(el, ".c360-ovp__title").textContent).toMatch(
      /^Overview: \d+ records in your book$/
    );
    expect(q(el, ".c360-ovp__sub").textContent).toContain("side by side");
    expect(q(el, ".c360-ovp__help")).toBeNull();
    // The column buttons and the filters share the row on the grey, not the header.
    const filterRow = q(el, ".c360-ovp__filters");
    expect(q(el, ".c360-ovp__head .c360-ovp__filters")).toBeNull();
    expect(filterRow.querySelector(".c360-ovp__cols")).not.toBeNull();
    expect(filterRow.querySelectorAll("lightning-combobox")).toHaveLength(4);
    // Column headers match This week's: title and one line under it, no icon.
    const head = q(el, ".c360-ov-col__head");
    expect(head.querySelector(".c360-ov-col__sub").textContent).not.toBe("");
    expect(head.querySelector("lightning-icon")).toBeNull();
    const boxes = qa(el, "lightning-combobox");
    // Captions hidden on screen, still there for screen readers.
    expect(boxes.map((b) => b.variant)).toEqual([
      "label-hidden",
      "label-hidden",
      "label-hidden",
      "label-hidden"
    ]);
    expect(boxes.map((b) => b.label)).toEqual([
      "Accounts by type",
      "Accounts by last contact",
      "Accounts by annual review",
      "Sort"
    ]);
    // So each option has to name what it is about.
    expect(boxes[0].options.map((o) => o.label)).toEqual([
      "All account types",
      "Customers",
      "Prospects",
      "Other accounts"
    ]);
    expect(boxes[2].options.map((o) => o.label)).toContain("Review expired");
    expect(boxes[3].options.map((o) => o.label)).toEqual([
      "Sort: Needs contact",
      "Sort: Annual review due soonest",
      "Sort: Value",
      "Sort: Name"
    ]);
  });

  it("narrows the Accounts column to customers, prospects or other types", async () => {
    const list = {
      ...LIST,
      rows: LIST.rows.map((r) => {
        const segment = {
          "001P1": "customer",
          "001P2": "prospect",
          "001B1": undefined
        }[r.id];
        return r.id in { "001P1": 1, "001P2": 1, "001B1": 1 }
          ? { ...r, segment }
          : r;
      })
    };
    const el = mount({ list });
    await flush();
    const pick = async (value) => {
      qa(el, "lightning-combobox")[0].dispatchEvent(
        new CustomEvent("change", { detail: { value } })
      );
      await flush();
      return qa(el, ".c360-ov-col");
    };
    let cols = await pick("customer");
    expect(namesIn(cols[1])).toEqual(["Kari Dale"]);
    // Leads and opportunities have no account type; they stay as they were.
    expect(namesIn(cols[0])).toHaveLength(2);
    expect(namesIn(cols[2])).toHaveLength(1);
    cols = await pick("prospect");
    expect(namesIn(cols[1])).toEqual(["Arvid Dale"]);
    // A row with no segment (no Account Type) counts as other.
    cols = await pick("other");
    expect(namesIn(cols[1])).toEqual(["Dale Holding AS"]);
    cols = await pick("");
    expect(namesIn(cols[1])).toHaveLength(3);
  });

  it("draws a long column a page at a time", async () => {
    const many = Array.from({ length: 45 }, (_, i) =>
      row({ id: `00Q${i}`, recordType: "prospect", name: `Lead ${i}` })
    );
    const el = mount({ list: { ...LIST, prospectCount: 45, rows: many } });
    await flush();
    const leads = () => qa(el, ".c360-ov-col")[0];
    expect(namesIn(leads())).toHaveLength(30);
    const more = leads().querySelector(".c360-ov-col__more lightning-button");
    expect(more.label).toBe("Show 15 more");
    more.click();
    await flush();
    expect(namesIn(leads())).toHaveLength(45);
  });

  it("says when the server capped a column", async () => {
    const el = mount({ list: { ...LIST, mandateCount: 900 } });
    await flush();
    expect(qa(el, ".c360-ov-col")[2].textContent).toContain("Showing 1 of 900");
  });

  it("lets the columns reach the bottom of the window, level with each other", async () => {
    const el = mount();
    await flush();
    await flush();
    const expected = Math.max(window.innerHeight - 24, 352);
    const cols = qa(el, ".c360-ov-col");
    expect(cols.length).toBeGreaterThan(1);
    // Every column gets the same cap, measured from the window, and fills it.
    cols.forEach((col) => {
      expect(col.style.maxHeight).toBe(`${expected}px`);
      expect(col.classList).toContain("c360-ov-col_fit");
    });
  });

  it("fits the columns to a scrolling modal body, not to what sits above the panel", async () => {
    // In Modal mode the modal body scrolls. The columns fill its visible height, whatever
    // the page header and figures above the panel measured while they were settling.
    const body = document.createElement("div");
    body.style.overflowY = "auto";
    Object.defineProperty(body, "clientHeight", { value: 640 });
    document.body.appendChild(body);
    const el = createElement("c-cockpit-overview", { is: CockpitOverview });
    el.list = LIST;
    body.appendChild(el);
    await flush();
    await flush();
    q(el, ".c360-ov-col").getBoundingClientRect = () => ({ top: 900 });
    q(el, ".c360-ovp").getBoundingClientRect = () => ({ top: 840 });
    window.dispatchEvent(new CustomEvent("resize"));
    await flush();
    // 640 visible, less the 60 px of panel header above the columns, less the gap.
    expect(q(el, ".c360-ov-col").style.maxHeight).toBe(`${640 - 60 - 24}px`);
  });

  it("measures again once the layout has settled, as the modal opens", async () => {
    jest.useFakeTimers();
    try {
      const el = mount();
      await flush();
      const col = q(el, ".c360-ov-col");
      const spy = jest
        .spyOn(col, "getBoundingClientRect")
        .mockReturnValue({ top: 100 });
      jest.advanceTimersByTime(500);
      await flush();
      expect(spy).toHaveBeenCalled();
      expect(q(el, ".c360-ov-col").style.maxHeight).toBe(
        `${Math.max(window.innerHeight - 100 - 24, 352)}px`
      );
    } finally {
      jest.useRealTimers();
    }
  });

  describe("households", () => {
    it("adds a Households column after Leads, in the household colour", async () => {
      const el = mount({ households: HOUSEHOLDS });
      await flush();
      expect(columnTitles(el)).toEqual([
        "Leads",
        "Households",
        "Accounts",
        "Opportunities"
      ]);
      expect(q(el, ".c360-ov").className).toContain("c360-ov_cols-4");
      const col = qa(el, ".c360-ov-col")[1];
      expect(col.classList).toContain("c360-tone_household");
      expect(namesIn(col)).toEqual(["Dale Household", "Åse Berg Household"]);
      expect(col.querySelector(".slds-badge_inverse").textContent).toBe("2");
      expect(buttons(el)[1]).toEqual({
        key: "households",
        label: "Households (2)",
        pressed: "true",
        disabled: false
      });
      // Last contact by type, the members line, the expired review.
      const [dale, ase] = col.querySelectorAll(".c360-ov-row");
      expect(dale.querySelector(".c360-ov-status").textContent).toContain(
        "Event ·"
      );
      expect(dale.querySelector(".c360-ov-row__sub").textContent).toBe(
        "2 members"
      );
      expect(ase.querySelector(".c360-ov-review").classList).toContain(
        "c360-ov-review_expired"
      );
    });

    it("matches households by name, ignoring case and accents", async () => {
      const el = mount({ households: HOUSEHOLDS, searchTerm: "ase" });
      await flush();
      const col = qa(el, ".c360-ov-col").find(
        (c) =>
          c.querySelector(".c360-ov-col__title").textContent.trim() ===
          "Households"
      );
      expect(namesIn(col)).toEqual(["Åse Berg Household"]);
    });

    it("narrows households by annual review, but not by account type", async () => {
      const el = mount({ households: HOUSEHOLDS });
      await flush();
      const boxes = qa(el, "lightning-combobox");
      boxes[0].dispatchEvent(
        new CustomEvent("change", { detail: { value: "customer" } })
      );
      await flush();
      expect(namesIn(qa(el, ".c360-ov-col")[1])).toHaveLength(2);
      boxes[2].dispatchEvent(
        new CustomEvent("change", { detail: { value: "expired" } })
      );
      await flush();
      expect(namesIn(qa(el, ".c360-ov-col")[1])).toEqual([
        "Åse Berg Household"
      ]);
    });

    it("selects a household as a household, for its full view", async () => {
      const el = mount({ households: HOUSEHOLDS });
      const handler = jest.fn();
      el.addEventListener("recordselect", handler);
      await flush();
      qa(el, ".c360-ov-col")[1].querySelector("a.c360-ov-row__select").click();
      expect(handler.mock.calls[0][0].detail).toMatchObject({
        id: "001H1",
        type: "household"
      });
    });

    it("keeps an open household's column on the left beside its view", async () => {
      const el = mount({
        households: HOUSEHOLDS,
        selectedId: "001H2",
        selectedType: "household"
      });
      await flush();
      expect(q(el, ".c360-ov").classList).toContain("c360-ov_focus");
      expect(columnTitles(el)).toEqual(["Households"]);
      expect(q(el, ".c360-ov__crumb").textContent).toBe(
        "Overview · Households"
      );
      expect(
        q(el, ".c360-ov-row_selected .c360-ov-row__name").textContent
      ).toBe("Åse Berg Household");
    });

    it("shows placeholder rows in its column while its read is on the way", async () => {
      const el = mount({ households: undefined, householdsLoading: true });
      await flush();
      expect(columnTitles(el)).toContain("Households");
      const col = qa(el, ".c360-ov-col")[1];
      expect(col.querySelector("c-cockpit-skeleton")).not.toBeNull();
      expect(col.querySelector(".slds-badge_inverse").textContent).toBe("…");
      // Not greyed out while it loads; the count follows once it is known.
      expect(buttons(el)[1]).toMatchObject({
        label: "Households",
        disabled: false
      });
    });

    it("shows its own error without hiding the other columns", async () => {
      const el = mount({ householdsError: "No access" });
      await flush();
      expect(columnTitles(el)).toEqual([
        "Leads",
        "Households",
        "Accounts",
        "Opportunities"
      ]);
      expect(
        qa(el, ".c360-ov-col")[1].querySelector('[role="alert"]').textContent
      ).toContain("No access");
    });
  });

  it("shows placeholders on first load and the error when it fails", async () => {
    const loading = mount({ list: undefined, loading: true });
    await flush();
    expect(q(loading, "c-cockpit-skeleton")).not.toBeNull();
    const failed = mount({ list: undefined, error: "No access" });
    await flush();
    expect(q(failed, '[role="alert"]').textContent).toBe("No access");
  });
});
