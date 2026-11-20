import { createElement } from "lwc";
import AdvisorCockpit360 from "c/advisorCockpit360";
import getKpis from "@salesforce/apex/AdvisorCockpitService.getKpis";
import getBoard from "@salesforce/apex/AdvisorCockpitService.getBoard";
import getAdvisors from "@salesforce/apex/AdvisorCockpitService.getAdvisors";
import getUnifiedList from "@salesforce/apex/AdvisorCockpitService.getUnifiedList";
import getRecordDetail from "@salesforce/apex/AdvisorCockpitService.getRecordDetail";
import getWorkQueue from "@salesforce/apex/AdvisorCockpitService.getWorkQueue";
import logTouchpoint from "@salesforce/apex/AdvisorCockpitService.logTouchpoint";

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getKpis",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getBoard",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getUnifiedList",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getWorkQueue",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.logTouchpoint",
  () => ({ default: jest.fn(() => Promise.resolve("00Ta")) }),
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getRecordDetail",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getHouseholdOverview",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getAdvisors",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);

const KPIS = {
  householdCount: 12,
  overdueCount: 5,
  neverContacted: 2,
  contactedCount: 10,
  prospectCount: 7,
  mandateCount: 3,
  openPipeline: 1000000,
  overdueDays: 60,
  criticalDays: 90,
  asOf: "2026-11-17",
  viewingOwnBook: true
};

const ROWS = [
  {
    householdId: "1",
    householdUrl: "/1",
    name: "Stale",
    lastContact: "2026-01-01",
    daysSinceContact: 320,
    nextPortfolioReview: null,
    status: "critical",
    mandateCount: 0,
    mandateValue: 0
  },
  {
    householdId: "2",
    householdUrl: "/2",
    name: "Fresh",
    lastContact: "2026-11-10",
    daysSinceContact: 7,
    nextPortfolioReview: null,
    status: "ok",
    mandateCount: 0,
    mandateValue: 0
  }
];

const BOARD = {
  prospects: [],
  households: ROWS,
  mandates: [],
  prospectTotal: 0,
  householdTotal: 2,
  mandateTotal: 0,
  columnLimit: 200
};

const ADVISORS = {
  canViewAny: true,
  currentUserId: "005me",
  currentUserName: "Me",
  advisors: [
    { label: "Jonas Abraham", value: "005a", detail: "242 households" }
  ]
};

const mount = () => {
  const el = createElement("c-advisor-cockpit-360", { is: AdvisorCockpit360 });
  document.body.appendChild(el);
  return el;
};

const UNIFIED = {
  totalCount: 3,
  householdCount: 2,
  prospectCount: 1,
  mandateCount: 0,
  shown: 3,
  cohorts: [
    { key: "never", count: 0 },
    { key: "over2y", count: 1 },
    { key: "y1to2", count: 1 },
    { key: "m6to12", count: 0 },
    { key: "recent", count: 0 }
  ],
  rows: [
    {
      id: "1",
      url: "/1",
      recordType: "household",
      typeLabel: "Household",
      name: "Stale",
      subtitle: "2 members",
      badge: null,
      attentionDays: 320,
      attentionLabel: "320 d since contact",
      attentionVariant: "critical",
      amount: null
    },
    {
      id: "2",
      url: "/2",
      recordType: "household",
      typeLabel: "Household",
      name: "Fresh",
      subtitle: "1 member",
      badge: null,
      attentionDays: 7,
      attentionLabel: "7 d since contact",
      attentionVariant: "ok",
      amount: null
    }
  ]
};

const DETAIL = {
  recordType: "household",
  id: "1",
  url: "/1",
  name: "Stale",
  subtitle: "Owner",
  statusVariant: "critical",
  stats: [],
  chips: [],
  sections: [],
  nudge: null,
  stages: null
};

const QUEUE = {
  total: 1,
  doneThisWeek: 0,
  groups: [
    {
      title: "Clients you have never spoken to",
      subtitle: "No call, meeting or email",
      count: 1,
      items: [
        {
          id: "1",
          recordType: "household",
          typeLabel: "Household",
          title: "Stale",
          detail: "Prospect",
          ageLabel: "Never contacted",
          ageDays: null,
          value: 102016000
        }
      ]
    }
  ]
};

const emitAll = () => {
  getAdvisors.emit(ADVISORS);
  getKpis.emit(KPIS);
  getBoard.emit(BOARD);
  getUnifiedList.emit(UNIFIED);
  getWorkQueue.emit(QUEUE);
  getRecordDetail.emit(DETAIL);
};

describe("c-advisor-cockpit-360", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    try {
      window.sessionStorage.clear();
    } catch {
      /* ignore */
    }
  });

  it("passes KPI data down to the strip", async () => {
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-kpi-strip").kpis).toEqual(KPIS);
  });

  it("opens on the week's work and switches between all four views", async () => {
    // This week · Follow up · Household 360 · Board. The Households table is retired.
    const el = mount();
    emitAll();
    await flush();
    // The queue is the default: it is the only view that is finite.
    expect(q(el, "c-cockpit-work-queue")).not.toBeNull();

    const switchTo = async (view) => {
      q(el, "c-cockpit-control-bar").dispatchEvent(
        new CustomEvent("viewchange", { detail: { view } })
      );
      await flush();
    };

    await switchTo("household360");
    expect(q(el, "c-cockpit-household360")).not.toBeNull();

    await switchTo("browse");
    expect(q(el, "c-cockpit-unified-list")).not.toBeNull();

    await switchTo("board");
    expect(q(el, "c-cockpit-board")).not.toBeNull();
    expect(q(el, "c-cockpit-unified-list")).toBeNull();
  });

  it("searches the whole book on the server, not just the loaded rows", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("searchchange", { detail: { term: "stale" } })
    );
    await flush();
    // The workspace list is the way into a record, so its search has to reach records
    // that were never loaded.
    expect(getUnifiedList.getLastConfig().searchTerm).toBe("stale");
  });

  it("does not fetch views the advisor is not looking at", async () => {
    // One page load used to fetch all four views: 66 SOQL and 20,302 rows on the
    // largest book, for a screen showing one of them.
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-work-queue")).not.toBeNull();
    expect(getBoard.getLastConfig().scope).toBeUndefined();
  });

  it("clears the selection when the view changes", async () => {
    // A task selected in the queue has no business sitting beside another view's list.
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-work-queue").dispatchEvent(
      new CustomEvent("recordselect", { detail: { type: "task", id: "00Ta" } })
    );
    await flush();
    expect(getRecordDetail.getLastConfig().recordId).toBe("00Ta");

    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("viewchange", { detail: { view: "browse" } })
    );
    await flush();
    // The detail wire is gated off (recordId undefined) rather than re-queried with a
    // blank id, and nothing is left selected in the view switched to.
    expect(q(el, "c-cockpit-unified-list").selectedId).toBeUndefined();
  });

  it("sends a remembered Households-table session to Household 360", async () => {
    // The table view is retired. A session that still remembers it must land on its
    // replacement, not silently fall back to the queue.
    window.sessionStorage.setItem("advisorCockpit360.view", "table");
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-household360")).not.toBeNull();
    expect(window.sessionStorage.getItem("advisorCockpit360.view")).toBe(
      "household360"
    );
  });

  it("keeps the book-wide KPIs to one quiet line in Household 360", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("viewchange", { detail: { view: "household360" } })
    );
    await flush();
    expect(q(el, "c-cockpit-kpi-strip").compact).toBe(true);
  });

  it("filters the list by cohort, which is the one filter surface now", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("viewchange", { detail: { view: "browse" } })
    );
    await flush();
    q(el, "c-cockpit-unified-list").dispatchEvent(
      new CustomEvent("cohortfilter", { detail: { cohortFilter: "over2y" } })
    );
    await flush();
    expect(getUnifiedList.getLastConfig().cohortFilter).toBe("over2y");
  });

  it("filters the list by type without losing the selected record", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("viewchange", { detail: { view: "browse" } })
    );
    await flush();
    q(el, "c-cockpit-unified-list").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "1" }
      })
    );
    await flush();

    q(el, "c-cockpit-unified-list").dispatchEvent(
      new CustomEvent("typefilter", { detail: { typeFilter: "prospect" } })
    );
    await flush();

    expect(getUnifiedList.getLastConfig().typeFilter).toBe("prospect");
    expect(q(el, "c-cockpit-unified-list").selectedId).toBe("1");
  });

  it("requests the chosen advisor's book and shows the viewing banner", async () => {
    const el = mount();
    emitAll();
    await flush();

    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("advisorchange", { detail: { advisorId: "005a" } })
    );
    await flush();

    expect(getKpis.getLastConfig()).toEqual({
      scope: "mine",
      advisorId: "005a"
    });
    // The board is gated off until its view is asked for, so only the active view and
    // the always-on KPIs re-query for the new advisor.
    expect(getWorkQueue.getLastConfig()).toEqual({
      scope: "mine",
      advisorId: "005a"
    });
    const banner = q(el, ".c360-viewas");
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain("Jonas Abraham");
    expect(banner.textContent).toContain("your own access");
  });

  it("returns to my own book from the banner", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("advisorchange", { detail: { advisorId: "005a" } })
    );
    await flush();

    q(el, ".c360-viewas__back").click();
    await flush();
    expect(getKpis.getLastConfig()).toEqual({ scope: "mine", advisorId: "" });
    expect(q(el, ".c360-viewas")).toBeNull();
  });

  it("drops a remembered advisor when the permission is absent", async () => {
    window.sessionStorage.setItem("advisorCockpit360.advisor", "005a");
    const el = mount();
    getAdvisors.emit({ ...ADVISORS, canViewAny: false, advisors: [] });
    getKpis.emit(KPIS);
    getBoard.emit(BOARD);
    await flush();

    expect(q(el, ".c360-viewas")).toBeNull();
    expect(getKpis.getLastConfig()).toEqual({ scope: "mine", advisorId: "" });
  });

  it("requests the team scope when the toggle changes, and remembers it", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("scopechange", { detail: { scope: "team" } })
    );
    await flush();
    expect(getKpis.getLastConfig()).toEqual({ scope: "team", advisorId: "" });
    expect(window.sessionStorage.getItem("advisorCockpit360.scope")).toBe(
      "team"
    );
  });

  it("ignores a scope value it does not recognise", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("scopechange", { detail: { scope: "everything" } })
    );
    await flush();
    expect(getKpis.getLastConfig()).toEqual({ scope: "mine", advisorId: "" });
  });

  it("opens the workspace on the selected record when a board card is clicked", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("viewchange", { detail: { view: "board" } })
    );
    await flush();

    q(el, "c-cockpit-board").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "mandate", id: "006x" }
      })
    );
    await flush();

    const list = q(el, "c-cockpit-unified-list");
    expect(list).not.toBeNull();
    expect(list.selectedId).toBe("006x");
    expect(getRecordDetail.getLastConfig()).toEqual({
      recordType: "mandate",
      recordId: "006x"
    });
    expect(q(el, "c-cockpit-board")).toBeNull();
  });

  it("opens a household card from the board straight in Household 360", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("viewchange", { detail: { view: "board" } })
    );
    await flush();

    q(el, "c-cockpit-board").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "2" }
      })
    );
    await flush();

    expect(q(el, "c-cockpit-board")).toBeNull();
    expect(q(el, "c-cockpit-household360").householdId).toBe("2");
    // The generic detail read is not spent on a panel this view never shows.
    expect(getRecordDetail.getLastConfig().recordId).toBeUndefined();
  });

  it("opens a household from its detail panel in Household 360", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-work-queue").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "1" }
      })
    );
    await flush();

    q(el, "c-cockpit-record-detail").dispatchEvent(
      new CustomEvent("householdopen", { detail: { id: "1" } })
    );
    await flush();

    expect(q(el, "c-cockpit-work-queue")).toBeNull();
    expect(q(el, "c-cockpit-household360").householdId).toBe("1");
  });

  it("tells the panel a record was requested so it can say when one is gone", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-work-queue").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "1" }
      })
    );
    getRecordDetail.emit(null);
    await flush();

    const panel = q(el, "c-cockpit-record-detail");
    expect(panel.requested).toBe(true);
    expect(panel.detail).toBeNull();
  });

  it("logs a touchpoint and clears the selection so the queue moves on", async () => {
    // The cockpit's one write, and the reason it exists: ranking neglect more cleverly
    // never reduces it.
    const el = mount();
    emitAll();
    await flush();

    q(el, "c-cockpit-work-queue").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "1" }
      })
    );
    await flush();
    expect(q(el, "c-cockpit-quick-log").recordId).toBe("1");

    q(el, "c-cockpit-quick-log").dispatchEvent(
      new CustomEvent("logtouchpoint", {
        detail: { recordId: "1", subject: "Called", note: "Wants a review." }
      })
    );
    await flush();
    await flush();

    expect(logTouchpoint).toHaveBeenCalledWith({
      recordId: "1",
      subject: "Called",
      note: "Wants a review."
    });
    // The one queue item was logged, so there is no next item and the selection clears
    // (recordId gated back to undefined).
    expect(q(el, "c-cockpit-quick-log").recordId).toBeUndefined();
  });

  it("opens the log dialog from the detail panel, not a permanent column", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-work-queue").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "1" }
      })
    );
    await flush();

    expect(q(el, "c-cockpit-quick-log").open).toBe(false);
    q(el, "c-cockpit-record-detail").dispatchEvent(
      new CustomEvent("logrequest")
    );
    await flush();
    expect(q(el, "c-cockpit-quick-log").open).toBe(true);
  });

  it("takes you to browse when you start typing, where search actually works", async () => {
    // getWorkQueue has no search term, so typing in the queue view used to do nothing.
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-work-queue")).not.toBeNull();

    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("searchchange", { detail: { term: "hansen" } })
    );
    await flush();

    expect(q(el, "c-cockpit-unified-list")).not.toBeNull();
    expect(getUnifiedList.getLastConfig().searchTerm).toBe("hansen");
  });

  it("gives the queue the full width until something is selected", async () => {
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-record-detail")).toBeNull();

    q(el, "c-cockpit-work-queue").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "1" }
      })
    );
    await flush();
    expect(q(el, "c-cockpit-record-detail")).not.toBeNull();
  });

  it("surfaces a KPI error without breaking the list", async () => {
    const el = mount();
    getAdvisors.emit(ADVISORS);
    getKpis.error({ message: "No access" });
    getUnifiedList.emit(UNIFIED);
    getWorkQueue.emit(QUEUE);
    await flush();
    expect(q(el, '[role="alert"]').textContent).toContain("No access");
    // A KPI failure must not take the week's work down with it.
    expect(q(el, "c-cockpit-work-queue").queue).toEqual(QUEUE);
  });

  it("does not query a record detail until one is selected", async () => {
    // focusRecordId is undefined (not ""), so the detail wire stays gated and no record
    // is fetched on load — one wasted Apex call on every page view, before.
    mount();
    emitAll();
    await flush();
    expect(getRecordDetail.getLastConfig()?.recordId).toBeUndefined();
  });

  it("advances to the next queue item after logging (Save & next)", async () => {
    const TWO = {
      total: 2,
      doneThisWeek: 0,
      groups: [
        {
          title: "Clients you have never spoken to",
          subtitle: "No call, meeting or email",
          count: 2,
          items: [
            {
              id: "A",
              recordType: "household",
              typeLabel: "Household",
              title: "First",
              detail: "",
              ageLabel: "Never contacted",
              ageDays: null,
              value: 1
            },
            {
              id: "B",
              recordType: "household",
              typeLabel: "Household",
              title: "Second",
              detail: "",
              ageLabel: "Never contacted",
              ageDays: null,
              value: 1
            }
          ]
        }
      ]
    };
    const el = mount();
    getAdvisors.emit(ADVISORS);
    getKpis.emit(KPIS);
    getWorkQueue.emit(TWO);
    await flush();

    q(el, "c-cockpit-work-queue").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "A" }
      })
    );
    await flush();
    expect(q(el, "c-cockpit-quick-log").recordId).toBe("A");

    q(el, "c-cockpit-quick-log").dispatchEvent(
      new CustomEvent("logtouchpoint", {
        detail: { recordId: "A", subject: "Called", note: "" }
      })
    );
    await flush();
    await flush();
    // Rather than closing the panel, triage advances to the next item in the group.
    expect(q(el, "c-cockpit-quick-log").recordId).toBe("B");
  });

  it("clears any selected record when the advisor starts searching", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-work-queue").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "1" }
      })
    );
    await flush();
    expect(getRecordDetail.getLastConfig().recordId).toBe("1");

    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("searchchange", { detail: { term: "hansen" } })
    );
    await flush();
    // Jumping to browse on a search must not leave a queue selection beside the list.
    expect(q(el, "c-cockpit-unified-list").selectedId).toBeUndefined();
  });

  it("passes a list error down to the child", async () => {
    const el = mount();
    getAdvisors.emit(ADVISORS);
    getKpis.emit(KPIS);
    getWorkQueue.error({ message: "Query failed" });
    await flush();
    expect(q(el, "c-cockpit-work-queue").error).toBe("Query failed");
  });

  describe("Household 360", () => {
    const openHousehold360 = async () => {
      const el = mount();
      emitAll();
      await flush();
      q(el, "c-cockpit-control-bar").dispatchEvent(
        new CustomEvent("viewchange", { detail: { view: "household360" } })
      );
      await flush();
      getUnifiedList.emit(UNIFIED);
      await flush();
      return el;
    };

    it("shows the household list beside the household workspace", async () => {
      const el = await openHousehold360();
      expect(q(el, "c-cockpit-household-list")).not.toBeNull();
      expect(q(el, "c-cockpit-household360")).not.toBeNull();
    });

    it("reads its own list without the shared search or cohort filter", async () => {
      await openHousehold360();
      const cfg = getUnifiedList.getLastConfig();
      expect(cfg.typeFilter).toBe("household");
      expect(cfg.searchTerm).toBe("");
      expect(cfg.cohortFilter).toBe("");
    });

    it("opens on the first household rather than an empty panel", async () => {
      const el = await openHousehold360();
      expect(q(el, "c-cockpit-household360").householdId).toBe("1");
      expect(q(el, "c-cockpit-household-list").selectedId).toBe("1");
    });

    it("opens the household picked on the left, and remembers it", async () => {
      const el = await openHousehold360();
      q(el, "c-cockpit-household-list").dispatchEvent(
        new CustomEvent("householdselect", { detail: { id: "2" } })
      );
      await flush();
      expect(q(el, "c-cockpit-household360").householdId).toBe("2");
      expect(
        window.sessionStorage.getItem("advisorCockpit360.householdId")
      ).toBe("2");
    });

    it("logs a call against the household the button was pressed on", async () => {
      const el = await openHousehold360();
      q(el, "c-cockpit-household360").dispatchEvent(
        new CustomEvent("logrequest", {
          detail: { recordId: "2", label: "Fresh" }
        })
      );
      await flush();
      const log = q(el, "c-cockpit-quick-log");
      expect(log.open).toBe(true);
      expect(log.recordId).toBe("2");
      expect(log.recordLabel).toBe("Fresh");
    });
  });
});
