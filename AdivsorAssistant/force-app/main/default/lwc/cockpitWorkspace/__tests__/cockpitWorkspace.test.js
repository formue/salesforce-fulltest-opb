import { createElement } from "lwc";
import CockpitWorkspace from "c/cockpitWorkspace";
import getKpis from "@salesforce/apex/AdvisorCockpitService.getKpis";
import getPipeline from "@salesforce/apex/AdvisorCockpitService.getPipeline";
import getAdvisors from "@salesforce/apex/AdvisorCockpitService.getAdvisors";
import getViewerContext from "@salesforce/apex/AdvisorCockpitService.getViewerContext";
import getUnifiedList from "@salesforce/apex/AdvisorCockpitService.getUnifiedList";
import getRecordDetail from "@salesforce/apex/AdvisorCockpitService.getRecordDetail";
import getWorkQueue from "@salesforce/apex/AdvisorCockpitService.getWorkQueue";
import CockpitActivityModal from "c/cockpitActivityModal";
import getTeamRoles from "@salesforce/apex/AdvisorCockpitService.getTeamRoles";
import getBirthdays from "@salesforce/apex/AdvisorCockpitService.getBirthdays";
import getHouseholdLinks from "@salesforce/apex/AdvisorCockpitService.getHouseholdLinks";
import { getObjectInfos } from "lightning/uiObjectInfoApi";
import {
  IsConsoleNavigation,
  EnclosingTabId,
  openSubtab
} from "lightning/platformWorkspaceApi";

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getKpis",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getPipeline",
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
  "@salesforce/apex/AdvisorCockpitService.getTeamRoles",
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

// The roster is an imperative read now, made when the View as picker is reached for.
jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getAdvisors",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getViewerContext",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getBirthdays",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

// An imperative read: the members a household's task or touchpoint can be logged on.
jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getHouseholdLinks",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const flush = () => Promise.resolve().then(() => Promise.resolve());
// Reads start a tick apart (STAGGER_MS) so they leave in separate requests; let every one
// of them be wired before a test reads a wire's config.
// eslint-disable-next-line @lwc/lwc/no-async-operation
const staged = () => new Promise((resolve) => setTimeout(resolve, 200));
// A household's members are read before its dialog opens; let that read land.
// eslint-disable-next-line @lwc/lwc/no-async-operation
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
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

const PIPELINE = {
  total: 1,
  shown: 1,
  totalAmount: 5000000,
  limitSize: 500,
  stages: [
    {
      key: "Present Proposal",
      label: "Present Proposal",
      sortOrder: 3,
      count: 1,
      amount: 5000000,
      cards: [
        { id: "006x", name: "Dale - Proposal", stage: "Present Proposal" }
      ]
    }
  ]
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
  const el = createElement("c-cockpit-workspace", { is: CockpitWorkspace });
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
      title: "Customers you have never spoken to",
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
  getViewerContext.emit(ADVISORS);
  getKpis.emit(KPIS);
  getPipeline.emit(PIPELINE);
  getUnifiedList.emit(UNIFIED);
  getWorkQueue.emit(QUEUE);
  getRecordDetail.emit(DETAIL);
};

const spyLog = (
  result = {
    saved: true,
    id: "00Tlog",
    subject: "Call",
    objectApiName: "Task",
    mode: "log",
    kind: "call"
  }
) => jest.spyOn(CockpitActivityModal, "openActivity").mockResolvedValue(result);

describe("c-advisor-cockpit-360", () => {
  beforeEach(() => {
    getAdvisors.mockResolvedValue(ADVISORS);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    try {
      window.sessionStorage.clear();
      window.localStorage.clear();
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

  it("opens on the week's work and switches between the three views", async () => {
    // This week · Overview · Pipeline. The table, Board, Follow up and the Household 360
    // tab are retired; households open inside the Overview.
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

    // The Household 360 tab is gone: asking for it changes nothing.
    await switchTo("household360");
    expect(q(el, "c-cockpit-work-queue")).not.toBeNull();

    await switchTo("overview");
    expect(q(el, "c-cockpit-overview")).not.toBeNull();

    await switchTo("pipeline");
    expect(q(el, "c-cockpit-pipeline")).not.toBeNull();
    expect(q(el, "c-cockpit-overview")).toBeNull();
    // Follow up is gone: asking for it changes nothing.
    await switchTo("browse");
    expect(q(el, "c-cockpit-pipeline")).not.toBeNull();
  });

  it("searches the whole book on the server, not just the loaded rows", async () => {
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("searchchange", { detail: { term: "stale" } })
    );
    await flush();
    // The Overview is the way into a record, so its search has to reach records that
    // were never loaded.
    expect(getUnifiedList.getLastConfig().searchTerm).toBe("stale");
  });

  it("does not fetch views the advisor is not looking at", async () => {
    // One page load used to fetch all four views: 66 SOQL and 20,302 rows on the
    // largest book, for a screen showing one of them.
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-work-queue")).not.toBeNull();
    expect(getPipeline.getLastConfig().scope).toBeUndefined();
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
      new CustomEvent("viewchange", { detail: { view: "overview" } })
    );
    await flush();
    // The detail wire is gated off (recordId undefined) rather than re-queried with a
    // blank id, and nothing is left selected in the view switched to.
    expect(q(el, "c-cockpit-overview").selectedId).toBeUndefined();
  });

  it("sends a remembered Follow up session to the Overview", async () => {
    // Follow up is retired; the Overview's three columns cover the same records.
    window.sessionStorage.setItem("advisorCockpit360.view", "browse");
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-overview")).not.toBeNull();
    expect(window.sessionStorage.getItem("advisorCockpit360.view")).toBe(
      "overview"
    );
  });

  it("sends a remembered Households-table session to the Overview", async () => {
    // The table view is retired. A session that still remembers it must land on its
    // replacement, not silently fall back to the queue.
    window.sessionStorage.setItem("advisorCockpit360.view", "table");
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-overview")).not.toBeNull();
    expect(window.sessionStorage.getItem("advisorCockpit360.view")).toBe(
      "overview"
    );
  });

  it("sends a remembered Household 360 tab to the Overview, household open", async () => {
    window.sessionStorage.setItem("advisorCockpit360.view", "household360");
    window.sessionStorage.setItem("advisorCockpit360.householdId", "2");
    const el = mount();
    emitAll();
    await flush();
    const overview = q(el, "c-cockpit-overview");
    expect(overview).not.toBeNull();
    expect(overview.selectedId).toBe("2");
    expect(overview.selectedType).toBe("household");
    expect(q(el, "c-cockpit-household360").householdId).toBe("2");
    expect(window.sessionStorage.getItem("advisorCockpit360.view")).toBe(
      "overview"
    );
  });

  it("shows the same key figures in the page header on every tab", async () => {
    // There used to be a compact mode on two tabs, so the top of the page changed with
    // every switch. Now one strip lives in the header and stays put.
    const el = mount();
    emitAll();
    await flush();
    for (const view of ["queue", "overview", "pipeline"]) {
      q(el, "c-cockpit-control-bar").dispatchEvent(
        new CustomEvent("viewchange", { detail: { view } })
      );
      // eslint-disable-next-line no-await-in-loop
      await flush();
      const strips = el.shadowRoot.querySelectorAll(
        ".c360-page c-cockpit-kpi-strip"
      );
      expect(strips).toHaveLength(1);
      expect(strips[0].kpis).toEqual(KPIS);
      expect(strips[0].compact).toBeUndefined();
    }
  });

  it("requests the chosen advisor's book and shows the viewing banner", async () => {
    const el = mount();
    emitAll();
    await staged();

    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("advisorchange", { detail: { advisorId: "005a" } })
    );
    await staged();

    expect(getKpis.getLastConfig()).toEqual({
      scope: "team",
      advisorId: "005a"
    });
    // Pipeline is gated off until its view is asked for, so only the active view and
    // the always-on KPIs re-query for the new advisor.
    expect(getWorkQueue.getLastConfig()).toEqual({
      scope: "team",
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
    await staged();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("advisorchange", { detail: { advisorId: "005a" } })
    );
    await staged();

    q(el, ".c360-viewas__back").click();
    await staged();
    expect(getKpis.getLastConfig()).toEqual({ scope: "team", advisorId: "" });
    expect(q(el, ".c360-viewas")).toBeNull();
  });

  it("loads the View as roster only when the picker is reached for", async () => {
    const el = mount();
    emitAll();
    await staged();
    expect(getAdvisors).not.toHaveBeenCalled();
    const bar = q(el, "c-cockpit-control-bar");
    bar.dispatchEvent(new CustomEvent("advisorsneeded"));
    await staged();
    expect(getAdvisors).toHaveBeenCalledTimes(1);
    expect(bar.advisors).toEqual(ADVISORS.advisors);
    expect(bar.advisorsLoading).toBe(false);
    // Once loaded it stays loaded.
    bar.dispatchEvent(new CustomEvent("advisorsneeded"));
    await flush();
    expect(getAdvisors).toHaveBeenCalledTimes(1);
  });

  it("loads the roster at once when a view-as advisor is remembered", async () => {
    window.sessionStorage.setItem("advisorCockpit360.advisor", "005a");
    const el = mount();
    emitAll();
    await staged();
    expect(getAdvisors).toHaveBeenCalledTimes(1);
    expect(q(el, ".c360-viewas").textContent).toContain("Jonas Abraham");
  });

  it("drops a remembered advisor when the permission is absent", async () => {
    window.sessionStorage.setItem("advisorCockpit360.advisor", "005a");
    const el = mount();
    getViewerContext.emit({ ...ADVISORS, canViewAny: false, advisors: [] });
    getKpis.emit(KPIS);
    getPipeline.emit(PIPELINE);
    await staged();

    expect(q(el, ".c360-viewas")).toBeNull();
    expect(getKpis.getLastConfig()).toEqual({ scope: "team", advisorId: "" });
  });

  it("requests the team scope when the toggle changes, and remembers it", async () => {
    const el = mount();
    emitAll();
    await staged();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("scopechange", { detail: { scope: "team" } })
    );
    await staged();
    expect(getKpis.getLastConfig()).toEqual({ scope: "team", advisorId: "" });
    expect(window.sessionStorage.getItem("advisorCockpit360.scope")).toBe(
      "team"
    );
  });

  it("narrows My team to owned or team records on the server, and remembers it", async () => {
    // Filtering in Apex, not by hiding rows, keeps the KPIs, queue and lists on one book.
    const el = mount();
    emitAll();
    await staged();
    const bar = q(el, "c-cockpit-control-bar");
    bar.dispatchEvent(
      new CustomEvent("scopechange", { detail: { scope: "team" } })
    );
    await staged();
    bar.dispatchEvent(
      new CustomEvent("relationchange", { detail: { relation: "team" } })
    );
    await staged();
    expect(getKpis.getLastConfig()).toEqual({
      scope: "teamonly",
      advisorId: ""
    });
    expect(getWorkQueue.getLastConfig().scope).toBe("teamonly");
    expect(bar.relationFilter).toBe("team");
    expect(window.sessionStorage.getItem("advisorCockpit360.relation")).toBe(
      "team"
    );

    // "I own" inside My team is exactly Mine, so it reuses Mine's reads.
    bar.dispatchEvent(
      new CustomEvent("relationchange", { detail: { relation: "owner" } })
    );
    await staged();
    expect(getKpis.getLastConfig().scope).toBe("mine");
  });

  it("ignores the owned/team filter outside My team", async () => {
    window.sessionStorage.setItem("advisorCockpit360.scope", "mine");
    const el = mount();
    emitAll();
    await staged();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("relationchange", { detail: { relation: "team" } })
    );
    await staged();
    expect(getKpis.getLastConfig().scope).toBe("mine");
  });

  it("names whose book is on screen in the page header", async () => {
    window.sessionStorage.setItem("advisorCockpit360.scope", "mine");
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, ".c360-head__title").textContent).toContain("book");
    expect(q(el, ".c360-page__scope").textContent).toContain("My records");
    // The team note is help on request, not a line on every tab.
    expect(q(el, ".c360-page__scopehelp")).toBeNull();
    expect(q(el, ".c360-teamnote")).toBeNull();
  });

  it("puts the five figures in the same header row as the book's name", async () => {
    const el = mount();
    emitAll();
    await flush();
    const row = q(el, ".c360-page__row");
    // Name and figures are siblings in one row, not a second row under the name.
    expect(
      row.querySelector(".c360-page__id .c360-head__title")
    ).not.toBeNull();
    expect(
      row.querySelector(".c360-page__kpis c-cockpit-kpi-strip")
    ).not.toBeNull();
    expect(q(el, ".slds-page-header__detail-row")).toBeNull();
    // The scope badge sits on the title's line.
    expect(q(el, ".c360-page__name .c360-page__scope")).not.toBeNull();
  });

  it("applies a Book choice as one scope change, and explains a team book on request", async () => {
    const el = mount();
    emitAll();
    await staged();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("bookchange", {
        detail: { scope: "team", relation: "team" }
      })
    );
    await staged();
    expect(getKpis.getLastConfig()).toEqual({
      scope: "teamonly",
      advisorId: ""
    });
    expect(q(el, ".c360-page__scope").textContent).toContain("Team only");
    expect(q(el, ".c360-page__scopehelp")).not.toBeNull();

    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("bookchange", {
        detail: { scope: "everything", relation: "team" }
      })
    );
    await staged();
    expect(getKpis.getLastConfig().scope).toBe("teamonly");
  });

  it("ignores a scope value it does not recognise", async () => {
    const el = mount();
    emitAll();
    await staged();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("scopechange", { detail: { scope: "everything" } })
    );
    await staged();
    expect(getKpis.getLastConfig()).toEqual({ scope: "team", advisorId: "" });
  });

  it("opens a Pipeline card in the side panel beside the columns", async () => {
    // Pipeline keeps the advisor on the tab: the deal opens beside the stage columns.
    const el = mount();
    emitAll();
    await staged();
    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("viewchange", { detail: { view: "pipeline" } })
    );
    await staged();
    expect(getPipeline.getLastConfig()).toEqual({
      scope: "team",
      advisorId: ""
    });
    expect(q(el, "c-cockpit-record-detail")).toBeNull();

    q(el, "c-cockpit-pipeline").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "mandate", id: "006x", reason: "Present Proposal" }
      })
    );
    await staged();

    expect(q(el, "c-cockpit-pipeline")).not.toBeNull();
    expect(q(el, "c-cockpit-pipeline").selectedId).toBe("006x");
    expect(q(el, "c-cockpit-record-detail")).not.toBeNull();
    expect(getRecordDetail.getLastConfig()).toEqual({
      recordType: "mandate",
      recordId: "006x"
    });
  });

  it("opens Pipeline for a session that still remembers the Board", async () => {
    window.sessionStorage.setItem("advisorCockpit360.view", "board");
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-pipeline")).not.toBeNull();
    expect(window.sessionStorage.getItem("advisorCockpit360.view")).toBe(
      "pipeline"
    );
  });

  describe("tab counts", () => {
    it("shows each tab's count once it is known, never a guessed zero", async () => {
      const el = mount();
      // Before anything loads, no tab claims a count.
      await flush();
      expect(q(el, "c-cockpit-control-bar").tabCounts).toEqual({
        queue: undefined,
        overview: undefined,
        pipeline: undefined
      });

      getKpis.emit({ ...KPIS, accountCount: 40 });
      getWorkQueue.emit(QUEUE);
      await flush();
      // Overview = Households + Accounts + Leads + Opportunities; Pipeline from the
      // KPIs; This week from the queue's own total.
      expect(q(el, "c-cockpit-control-bar").tabCounts).toEqual({
        queue: 1,
        overview: 62,
        pipeline: 3
      });
    });

    it("leaves the Overview uncounted when the account count is missing", async () => {
      const el = mount();
      getKpis.emit(KPIS);
      await flush();
      expect(q(el, "c-cockpit-control-bar").tabCounts.overview).toBeUndefined();
    });
  });

  describe("row actions", () => {
    const rowAction = (el, host, detail) =>
      q(el, host).dispatchEvent(
        new CustomEvent("rowaction", { detail, bubbles: true, composed: true })
      );

    it("logs a call against the row's record without touching the selection", async () => {
      const members = [
        { id: "2", label: "Fresh", kind: "household" },
        { id: "001P2", label: "Kari Fresh", kind: "person" }
      ];
      getHouseholdLinks.mockResolvedValue(members);
      const modal = spyLog();
      const el = mount();
      emitAll();
      await flush();
      q(el, "c-cockpit-work-queue").dispatchEvent(
        new CustomEvent("recordselect", {
          detail: { type: "household", id: "1" }
        })
      );
      await flush();

      rowAction(el, "c-cockpit-work-queue", {
        action: "log",
        id: "2",
        type: "household",
        label: "Fresh"
      });
      await flush();
      await flush();
      await flush();
      // The same standard dialog as New task, in log mode. A household row offers its
      // members to log on; the dialog leaves the household itself out.
      expect(getHouseholdLinks).toHaveBeenCalledWith({ householdId: "2" });
      expect(modal).toHaveBeenCalledWith({
        mode: "log",
        kind: "call",
        contextLabel: "Fresh",
        defaults: { WhatId: "2" },
        links: members
      });
      // Logging another row must not move or drop the record in the panel.
      expect(q(el, "c-cockpit-record-detail")).not.toBeNull();
      expect(getRecordDetail.getLastConfig().recordId).toBe("1");
    });

    it("opens the standard New Task dialog linked to the row's record", async () => {
      const modal = jest
        .spyOn(CockpitActivityModal, "openActivity")
        .mockResolvedValue({
          saved: true,
          id: "00Tnew",
          subject: "Send the proposal",
          objectApiName: "Task"
        });
      const el = mount();
      emitAll();
      await flush();
      q(el, "c-cockpit-control-bar").dispatchEvent(
        new CustomEvent("viewchange", { detail: { view: "pipeline" } })
      );
      await flush();

      rowAction(el, "c-cockpit-pipeline", {
        action: "task",
        id: "006x",
        type: "mandate",
        label: "Dale - Proposal"
      });
      await flush();
      expect(modal).toHaveBeenCalledWith({
        objectApiName: "Task",
        defaults: { WhatId: "006x" },
        links: [{ id: "006x", label: "Dale - Proposal", kind: "opportunity" }],
        contextLabel: "Dale - Proposal"
      });
      // Nothing navigates: the dialog opens over the cockpit.
      expect(q(el, "c-cockpit-nav-confirm").open).toBeFalsy();
      modal.mockRestore();
    });

    it("links a lead's new task by Name, since a Lead cannot be Related To", async () => {
      const modal = jest
        .spyOn(CockpitActivityModal, "openActivity")
        .mockResolvedValue(undefined);
      const el = mount();
      emitAll();
      await flush();
      rowAction(el, "c-cockpit-work-queue", {
        action: "task",
        id: "00Qa",
        type: "prospect",
        label: "Liv Kristensen"
      });
      await flush();
      expect(modal.mock.calls[0][0].defaults).toEqual({ WhoId: "00Qa" });
      modal.mockRestore();
    });
  });

  describe("tasks and events in the standard dialog", () => {
    it("opens New Event from the side panel over the cockpit instead of navigating", async () => {
      const members = [
        { id: "1", label: "Dale", kind: "household" },
        { id: "001P1", label: "Kari Dale", kind: "person" }
      ];
      getHouseholdLinks.mockResolvedValue(members);
      const modal = jest
        .spyOn(CockpitActivityModal, "openActivity")
        .mockResolvedValue(undefined);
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
        new CustomEvent("navrequest", {
          detail: {
            intent: "newActivity",
            objectApiName: "Event",
            recordId: "1",
            recordType: "household",
            label: "Dale"
          }
        })
      );
      await flush();
      await flush();
      // A household offers its members: the dialog drops the household itself.
      expect(getHouseholdLinks).toHaveBeenCalledWith({ householdId: "1" });
      expect(modal).toHaveBeenCalledWith({
        objectApiName: "Event",
        defaults: { WhatId: "1" },
        links: members,
        contextLabel: "Dale"
      });
      expect(q(el, "c-cockpit-nav-confirm").open).toBeFalsy();
      modal.mockRestore();
    });

    it("edits the selected task in the standard dialog", async () => {
      const modal = jest
        .spyOn(CockpitActivityModal, "openActivity")
        .mockResolvedValue(undefined);
      const el = mount();
      emitAll();
      await flush();
      q(el, "c-cockpit-work-queue").dispatchEvent(
        new CustomEvent("recordselect", {
          detail: { type: "task", id: "00T1" }
        })
      );
      await flush();
      getRecordDetail.emit({
        id: "00T1",
        name: "Follow up",
        recordType: "task",
        stats: [],
        sections: []
      });
      await flush();
      q(el, "c-cockpit-record-detail").dispatchEvent(
        new CustomEvent("taskeditrequest")
      );
      await flush();
      expect(modal).toHaveBeenCalledWith({
        objectApiName: "Task",
        recordId: "00T1",
        contextLabel: "Follow up"
      });
      modal.mockRestore();
    });

    it("refreshes the lists after a save, and not after a cancel", async () => {
      const modal = jest
        .spyOn(CockpitActivityModal, "openActivity")
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({
          saved: true,
          subject: "Review",
          objectApiName: "Task"
        });
      const el = mount();
      emitAll();
      await flush();
      const action = {
        action: "task",
        id: "001a",
        type: "household",
        label: "Sölve Household"
      };
      const toasts = jest.fn();
      el.addEventListener("lightning__showtoast", toasts);
      q(el, "c-cockpit-work-queue").dispatchEvent(
        new CustomEvent("rowaction", {
          detail: action,
          bubbles: true,
          composed: true
        })
      );
      await flush();
      await flush();
      expect(toasts).not.toHaveBeenCalled();
      q(el, "c-cockpit-work-queue").dispatchEvent(
        new CustomEvent("rowaction", {
          detail: action,
          bubbles: true,
          composed: true
        })
      );
      await flush();
      await flush();
      expect(toasts).toHaveBeenCalled();
      expect(toasts.mock.calls[0][0].detail.message).toBe("Task saved: Review");
      modal.mockRestore();
    });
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
    // The write the cockpit exists for: ranking neglect more cleverly never reduces it.
    spyLog();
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
      new CustomEvent("logrequest")
    );
    await flush();
    await flush();
    await flush();
    // The one queue item was logged, so there is no next item and the selection clears.
    expect(q(el, "c-cockpit-record-detail")).toBeNull();
  });

  it("opens the log dialog from the detail panel, linked to the selected record", async () => {
    const modal = spyLog(null);
    const el = mount();
    emitAll();
    await flush();
    q(el, "c-cockpit-work-queue").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "1" }
      })
    );
    await flush();
    expect(modal).not.toHaveBeenCalled();
    q(el, "c-cockpit-record-detail").dispatchEvent(
      new CustomEvent("logrequest")
    );
    await settle();
    expect(modal).toHaveBeenCalledTimes(1);
    expect(modal.mock.calls[0][0]).toMatchObject({
      mode: "log",
      defaults: { WhatId: "1" }
    });
    // A cancelled dialog leaves the selection where it was.
    await flush();
    expect(q(el, "c-cockpit-record-detail")).not.toBeNull();
  });

  describe("Overview", () => {
    const openOverview = async () => {
      const el = mount();
      emitAll();
      await flush();
      q(el, "c-cockpit-control-bar").dispatchEvent(
        new CustomEvent("viewchange", { detail: { view: "overview" } })
      );
      await staged();
      return el;
    };

    it("reads its records and, beside them, the book's households", async () => {
      const el = await openOverview();
      expect(q(el, "c-cockpit-overview")).not.toBeNull();
      // The households read is staged right after the records read, and is never
      // searched, so it stays cached whatever is typed.
      expect(getUnifiedList.getLastConfig()).toEqual({
        scope: "team",
        advisorId: "",
        typeFilter: "household",
        cohortFilter: "",
        searchTerm: ""
      });
      getUnifiedList.emit(UNIFIED);
      await staged();
      expect(q(el, "c-cockpit-overview").list).toEqual(UNIFIED);
      expect(q(el, "c-cockpit-overview").households).toEqual(UNIFIED);
      // Nothing is open yet: three columns, no side panel.
      expect(q(el, "c-cockpit-record-detail")).toBeNull();
    });

    it("hands the control bar's search to its own read and to the columns", async () => {
      const el = await openOverview();
      q(el, "c-cockpit-control-bar").dispatchEvent(
        new CustomEvent("searchchange", { detail: { term: "dale" } })
      );
      await flush();
      expect(getUnifiedList.getLastConfig().searchTerm).toBe("dale");
      expect(q(el, "c-cockpit-overview").searchTerm).toBe("dale");
    });

    it("opens a selected record beside its column, and goes back to the columns", async () => {
      const el = await openOverview();
      const overview = q(el, "c-cockpit-overview");
      overview.dispatchEvent(
        new CustomEvent("recordselect", {
          detail: { type: "person", id: "001P1", reason: "Call · 3 months" }
        })
      );
      await flush();
      expect(overview.selectedId).toBe("001P1");
      expect(overview.selectedType).toBe("person");
      expect(getRecordDetail.getLastConfig()).toEqual({
        recordType: "person",
        recordId: "001P1"
      });
      // The standard side panel is slotted into the overview's right two thirds.
      const panel = q(el, "c-cockpit-record-detail");
      expect(panel.slot).toBe("detail");
      expect(panel.reason).toBe("Call · 3 months");

      overview.dispatchEvent(new CustomEvent("back"));
      await flush();
      expect(overview.selectedId).toBeUndefined();
      expect(q(el, "c-cockpit-record-detail")).toBeNull();
    });

    it("counts its tab as households, accounts, leads and opportunities", async () => {
      const el = mount();
      getKpis.emit({ ...KPIS, accountCount: 40 });
      await flush();
      expect(q(el, "c-cockpit-control-bar").tabCounts.overview).toBe(62);
    });
  });

  describe("inside its modal", () => {
    const mountInModal = async () => {
      const el = createElement("c-cockpit-workspace", { is: CockpitWorkspace });
      el.inModal = true;
      document.body.appendChild(el);
      emitAll();
      await flush();
      q(el, "c-cockpit-work-queue").dispatchEvent(
        new CustomEvent("recordselect", {
          detail: { type: "household", id: "1" }
        })
      );
      await flush();
      return el;
    };

    it("leaves with the record's page instead of asking or navigating", async () => {
      const el = await mountInModal();
      const leave = jest.fn();
      el.addEventListener("leave", leave);
      q(el, "c-cockpit-record-detail").dispatchEvent(
        new CustomEvent("navrequest", {
          detail: { intent: "record", recordId: "001A", label: "Dale" }
        })
      );
      await flush();
      expect(leave).toHaveBeenCalledTimes(1);
      expect(leave.mock.calls[0][0].detail.pageReference).toEqual(
        expect.objectContaining({
          type: "standard__recordPage",
          attributes: expect.objectContaining({ recordId: "001A" })
        })
      );
      // No "new tab or here?" question: the modal is what is being left.
      expect(q(el, "c-cockpit-nav-confirm").open).toBeFalsy();
    });

    it("still opens a new task over the cockpit without leaving", async () => {
      const modal = jest
        .spyOn(CockpitActivityModal, "openActivity")
        .mockResolvedValue(undefined);
      const el = await mountInModal();
      const leave = jest.fn();
      el.addEventListener("leave", leave);
      q(el, "c-cockpit-record-detail").dispatchEvent(
        new CustomEvent("navrequest", {
          detail: {
            intent: "newActivity",
            objectApiName: "Task",
            recordId: "1",
            recordType: "household",
            label: "Dale"
          }
        })
      );
      await settle();
      expect(modal).toHaveBeenCalled();
      expect(leave).not.toHaveBeenCalled();
      modal.mockRestore();
    });
  });

  it("has no separate quick-log dialog any more", async () => {
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-quick-log")).toBeNull();
  });

  it("takes you to the Overview when you start typing, where search actually works", async () => {
    // getWorkQueue has no search term, so typing in the queue view used to do nothing.
    const el = mount();
    emitAll();
    await flush();
    expect(q(el, "c-cockpit-work-queue")).not.toBeNull();

    q(el, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("searchchange", { detail: { term: "hansen" } })
    );
    await flush();

    expect(q(el, "c-cockpit-overview")).not.toBeNull();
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
    getViewerContext.emit(ADVISORS);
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
          title: "Customers you have never spoken to",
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
    getViewerContext.emit(ADVISORS);
    getKpis.emit(KPIS);
    getWorkQueue.emit(TWO);
    await flush();

    q(el, "c-cockpit-work-queue").dispatchEvent(
      new CustomEvent("recordselect", {
        detail: { type: "household", id: "A" }
      })
    );
    await flush();
    const modal = spyLog();
    q(el, "c-cockpit-record-detail").dispatchEvent(
      new CustomEvent("logrequest")
    );
    await flush();
    await flush();
    await flush();
    // Rather than closing the panel, triage advances to the next item in the group.
    expect(getRecordDetail.getLastConfig().recordId).toBe("B");
    q(el, "c-cockpit-record-detail").dispatchEvent(
      new CustomEvent("logrequest")
    );
    await settle();
    expect(modal.mock.calls[1][0].defaults).toEqual({ WhatId: "B" });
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
    // Jumping to the Overview on a search must not leave a queue selection open there.
    expect(q(el, "c-cockpit-overview").selectedId).toBeUndefined();
  });

  it("passes a list error down to the child", async () => {
    const el = mount();
    getViewerContext.emit(ADVISORS);
    getKpis.emit(KPIS);
    getWorkQueue.error({ message: "Query failed" });
    await flush();
    expect(q(el, "c-cockpit-work-queue").error).toBe("Query failed");
  });

  describe("Households in the Overview", () => {
    const openOverviewHousehold = async (id = "2") => {
      const el = mount();
      emitAll();
      await flush();
      q(el, "c-cockpit-control-bar").dispatchEvent(
        new CustomEvent("viewchange", { detail: { view: "overview" } })
      );
      await staged();
      getUnifiedList.emit(UNIFIED);
      await flush();
      q(el, "c-cockpit-overview").dispatchEvent(
        new CustomEvent("recordselect", {
          detail: { type: "household", id }
        })
      );
      await flush();
      return el;
    };

    it("opens the full Household 360 view beside the Households column", async () => {
      const el = await openOverviewHousehold();
      const overview = q(el, "c-cockpit-overview");
      expect(overview.selectedId).toBe("2");
      expect(overview.selectedType).toBe("household");
      const panel = q(el, "c-cockpit-household360");
      expect(panel.slot).toBe("detail");
      expect(panel.householdId).toBe("2");
      // Not the side panel, and not its heavier read.
      expect(q(el, "c-cockpit-record-detail")).toBeNull();
      expect(getRecordDetail.getLastConfig()?.recordId).toBeUndefined();
      expect(
        window.sessionStorage.getItem("advisorCockpit360.householdId")
      ).toBe("2");
    });

    it("goes back to the columns, and forgets the household", async () => {
      const el = await openOverviewHousehold();
      q(el, "c-cockpit-overview").dispatchEvent(new CustomEvent("back"));
      await flush();
      expect(q(el, "c-cockpit-household360")).toBeNull();
      expect(q(el, "c-cockpit-overview").selectedId).toBeUndefined();
      expect(
        window.sessionStorage.getItem("advisorCockpit360.householdId")
      ).toBe("");
    });

    it("swaps the household for a record picked in another column", async () => {
      const el = await openOverviewHousehold();
      q(el, "c-cockpit-overview").dispatchEvent(
        new CustomEvent("recordselect", {
          detail: { type: "person", id: "001P1" }
        })
      );
      await flush();
      expect(q(el, "c-cockpit-household360")).toBeNull();
      expect(q(el, "c-cockpit-record-detail")).not.toBeNull();
      expect(q(el, "c-cockpit-overview").selectedType).toBe("person");
    });

    it("opens a household from the side panel in the Overview", async () => {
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
      expect(q(el, "c-cockpit-overview")).not.toBeNull();
      expect(q(el, "c-cockpit-household360").householdId).toBe("1");
      expect(window.sessionStorage.getItem("advisorCockpit360.view")).toBe(
        "overview"
      );
    });

    it("logs a call from Household 360 with the household and members to pick from", async () => {
      const modal = spyLog(null);
      const el = await openOverviewHousehold();
      const links = [
        { id: "2", label: "Fresh", kind: "household" },
        { id: "001P", label: "Kari", kind: "person" }
      ];
      q(el, "c-cockpit-household360").dispatchEvent(
        new CustomEvent("logrequest", {
          detail: { recordId: "2", label: "Fresh", links }
        })
      );
      await flush();
      // Nobody is picked in advance: a call with Kari is logged on Kari.
      expect(modal).toHaveBeenCalledWith({
        mode: "log",
        kind: "call",
        contextLabel: "Fresh",
        defaults: {},
        links
      });
    });
  });

  // ── Slice 21: team role, start tab, opening records ──────────────────────

  describe("team role", () => {
    it("narrows My team to one role on the server and offers only held roles", async () => {
      const el = mount();
      emitAll();
      await staged();
      const bar = q(el, "c-cockpit-control-bar");
      bar.dispatchEvent(
        new CustomEvent("scopechange", { detail: { scope: "team" } })
      );
      await staged();
      // Roles join no first load: they are read when the Filters menu opens.
      expect(getTeamRoles.getLastConfig()?.advisorId).toBeUndefined();
      bar.dispatchEvent(new CustomEvent("rolesneeded"));
      await staged();
      expect(getTeamRoles.getLastConfig()).toEqual({ advisorId: "" });
      getTeamRoles.emit([
        { value: "Advisor", count: 151 },
        { value: "Lawyer", count: 4 }
      ]);
      await staged();
      expect(bar.teamRoles).toHaveLength(2);

      bar.dispatchEvent(
        new CustomEvent("rolechange", { detail: { role: "Lawyer" } })
      );
      await staged();
      expect(getKpis.getLastConfig().scope).toBe("team|Lawyer");
      expect(getWorkQueue.getLastConfig().scope).toBe("team|Lawyer");
      expect(bar.teamRole).toBe("Lawyer");
    });

    it("does not load roles in Mine", async () => {
      window.sessionStorage.setItem("advisorCockpit360.scope", "mine");
      mount();
      emitAll();
      await flush();
      expect(getTeamRoles.getLastConfig()).toEqual({ advisorId: undefined });
    });
  });

  it("reopens on the tab last chosen, in a new session", async () => {
    const first = mount();
    emitAll();
    await flush();
    q(first, "c-cockpit-control-bar").dispatchEvent(
      new CustomEvent("viewchange", { detail: { view: "pipeline" } })
    );
    await flush();
    expect(window.localStorage.getItem("advisorCockpit360.startView")).toBe(
      "pipeline"
    );
    document.body.removeChild(first);
    window.sessionStorage.clear();

    const next = mount();
    emitAll();
    await flush();
    expect(q(next, "c-cockpit-pipeline")).not.toBeNull();
  });

  describe("opening records", () => {
    const requestOpen = async (el) => {
      q(el, "c-cockpit-work-queue").dispatchEvent(
        new CustomEvent("navrequest", {
          detail: { intent: "record", recordId: "001X", label: "Dale" }
        })
      );
      await flush();
    };

    it("opens a console sub-tab without asking", async () => {
      const el = mount();
      emitAll();
      IsConsoleNavigation.emit(true);
      EnclosingTabId.emit("tab0");
      await flush();
      await requestOpen(el);
      expect(openSubtab).toHaveBeenCalledWith("tab0", {
        pageReference: {
          type: "standard__recordPage",
          attributes: { recordId: "001X", actionName: "view" }
        },
        focus: true
      });
      expect(q(el, "c-cockpit-nav-confirm").open).toBe(false);
    });

    it("asks once, then remembers a new-tab choice", async () => {
      const open = jest.spyOn(window, "open").mockReturnValue({});
      const el = mount();
      emitAll();
      await flush();
      await requestOpen(el);
      const confirm = q(el, "c-cockpit-nav-confirm");
      expect(confirm.open).toBe(true);
      confirm.dispatchEvent(
        new CustomEvent("choose", {
          detail: { choice: "newtab", remember: true }
        })
      );
      await flush();
      expect(open).toHaveBeenCalledWith("/001X", "_blank", "noopener");
      expect(window.localStorage.getItem("advisorCockpit360.openIn")).toBe(
        "newtab"
      );

      // Remembered: the next Open goes straight to a new tab.
      await requestOpen(el);
      expect(confirm.open).toBe(false);
      expect(open).toHaveBeenCalledTimes(2);
      open.mockRestore();
    });

    it("lets the control bar change the choice back to asking", async () => {
      window.localStorage.setItem("advisorCockpit360.openIn", "newtab");
      const el = mount();
      emitAll();
      await flush();
      const bar = q(el, "c-cockpit-control-bar");
      expect(bar.openIn).toBe("newtab");
      bar.dispatchEvent(
        new CustomEvent("openinchange", { detail: { value: "" } })
      );
      await flush();
      await requestOpen(el);
      expect(q(el, "c-cockpit-nav-confirm").open).toBe(true);
    });
  });
  describe("book, contact type and birthdays", () => {
    const BOOK_KPIS = {
      ...KPIS,
      householdsOwned: 148,
      householdsTeam: 70,
      personsOwned: 559,
      personsTeam: 110,
      businessesOwned: 155,
      businessesTeam: 23
    };

    it("opens on My records + team, so owned and team records both show", async () => {
      mount();
      emitAll();
      await staged();
      expect(getKpis.getLastConfig()).toEqual({ scope: "team", advisorId: "" });
    });

    it("shows the book by type, owned and team, under the title", async () => {
      const el = mount();
      emitAll();
      getKpis.emit(BOOK_KPIS);
      await flush();
      const items = el.shadowRoot.querySelectorAll(".c360-page__bookitem");
      expect(items).toHaveLength(3);
      expect(items[0].textContent).toContain("Households");
      expect(items[0].textContent).toContain("218");
      expect(items[0].textContent).toContain("148 owned");
      expect(items[0].textContent).toContain("70 team");
      expect(items[1].getAttribute("aria-label")).toBe(
        "Person Accounts: 559 owned, 110 on a team"
      );
    });

    it("shows only the owned figures in My records", async () => {
      window.sessionStorage.setItem("advisorCockpit360.scope", "mine");
      const el = mount();
      emitAll();
      getKpis.emit({ ...BOOK_KPIS, householdsTeam: 0, personsTeam: 0 });
      await flush();
      const first = q(el, ".c360-page__bookitem");
      expect(first.textContent).toContain("148");
      expect(first.textContent).not.toContain("team");
    });

    it("loads birthdays with This week and hands them to the queue", async () => {
      const el = mount();
      emitAll();
      await staged();
      expect(getBirthdays.getLastConfig()).toEqual({
        scope: "team",
        advisorId: "",
        days: 28
      });
      const birthdays = { days: 28, rows: [], placeholderCount: 0 };
      getBirthdays.emit(birthdays);
      await staged();
      expect(q(el, "c-cockpit-work-queue").birthdays).toEqual(birthdays);
    });

    it("opens an annual review event from Household 360 without leaving", async () => {
      const modal = jest
        .spyOn(CockpitActivityModal, "openActivity")
        .mockResolvedValue(undefined);
      window.sessionStorage.setItem("advisorCockpit360.view", "overview");
      window.sessionStorage.setItem("advisorCockpit360.householdId", "001HH");
      const el = mount();
      emitAll();
      await flush();
      q(el, "c-cockpit-household360").dispatchEvent(
        new CustomEvent("navrequest", {
          detail: {
            intent: "newActivity",
            objectApiName: "Event",
            recordId: "001HH",
            recordType: "household",
            label: "Dale",
            defaults: { Type: "Annual Review" }
          }
        })
      );
      await settle();
      expect(modal.mock.calls[0][0].defaults).toEqual({
        WhatId: "001HH",
        Type: "Annual Review"
      });
      expect(q(el, "c-cockpit-nav-confirm").open).toBeFalsy();
      modal.mockRestore();
    });
  });

  describe("loading strip", () => {
    const strip = (el) => q(el, ".c360-busy__pill");

    const items = (el) =>
      [...el.shadowRoot.querySelectorAll(".c360-busy__item")].map((li) => ({
        label: li.textContent.trim(),
        state: li.dataset.state
      }));
    const live = (el) => q(el, '.c360-busy [role="status"]');

    it("says the tab is loading until its figures and list have arrived", async () => {
      const el = mount();
      await flush();
      expect(strip(el).textContent).toContain("Loading This week");
      expect(live(el).textContent).toContain("Loading This week");
      // The open tab's own reads first, then the figures.
      expect(items(el)).toEqual([
        { label: "This week's work", state: "loading" },
        { label: "Birthdays", state: "loading" },
        { label: "Book figures", state: "loading" }
      ]);
      getKpis.emit(KPIS);
      await flush();
      // The KPIs alone are not the tab: the queue is still on its way.
      expect(strip(el)).not.toBeNull();
      expect(items(el)[2]).toEqual({ label: "Book figures", state: "done" });
      getWorkQueue.emit(QUEUE);
      getBirthdays.emit({ total: 0, rows: [] });
      await flush();
      expect(strip(el)).toBeNull();
    });

    it("ticks off each part in the checklist without announcing every tick", async () => {
      const el = mount();
      await flush();
      const said = live(el).textContent;
      getWorkQueue.emit(QUEUE);
      await flush();
      expect(items(el)[0]).toEqual({
        label: "This week's work",
        state: "done"
      });
      // The ticks are visual; the live line is unchanged until the load is done.
      expect(live(el).textContent).toBe(said);
      expect(strip(el).getAttribute("aria-hidden")).toBe("true");
    });

    it("starts each read a tick apart, the open tab's list before the figures", async () => {
      const order = [];
      const seen = new Set();
      const watch = (name, adapter) => {
        if (!seen.has(name) && adapter.getLastConfig()?.scope) {
          seen.add(name);
          order.push(name);
        }
      };
      mount();
      await flush();
      // Nothing is wired in the first tick: every read waits for its own turn.
      expect(getWorkQueue.getLastConfig()?.scope).toBeUndefined();
      expect(getKpis.getLastConfig()?.scope).toBeUndefined();
      for (let i = 0; i < 12; i++) {
        // eslint-disable-next-line no-await-in-loop, @lwc/lwc/no-async-operation
        await new Promise((resolve) => setTimeout(resolve, 15));
        watch("queue", getWorkQueue);
        watch("birthdays", getBirthdays);
        watch("kpi", getKpis);
      }
      expect(order).toEqual(["queue", "birthdays", "kpi"]);
    });

    it("holds through a change of book until every read it re-ran has answered", async () => {
      const el = mount();
      emitAll();
      await flush();
      expect(strip(el)).toBeNull();
      q(el, "c-cockpit-control-bar").dispatchEvent(
        new CustomEvent("bookchange", {
          detail: { scope: "mine", relation: "all" }
        })
      );
      await flush();
      expect(strip(el).textContent).toContain("Updating This week");
      getKpis.emit(KPIS);
      await flush();
      expect(strip(el)).not.toBeNull();
      getWorkQueue.emit(QUEUE);
      getBirthdays.emit({ total: 0, rows: [] });
      await flush();
      expect(strip(el)).toBeNull();
    });

    it("stays away when a choice leaves the book as it was", async () => {
      const el = mount();
      emitAll();
      await flush();
      q(el, "c-cockpit-control-bar").dispatchEvent(
        new CustomEvent("bookchange", {
          detail: { scope: "team", relation: "all" }
        })
      );
      await flush();
      expect(strip(el)).toBeNull();
    });
  });

  it("warms the task and event form only once the open tab's list is on screen", async () => {
    mount();
    await flush();
    // The adapter sees the config, but an undefined parameter keeps the wire from firing.
    expect(getObjectInfos.getLastConfig()?.objectApiNames).toBeUndefined();
    getKpis.emit(KPIS);
    await flush();
    // The figures alone no longer start it: the tab's own list comes first.
    expect(getObjectInfos.getLastConfig()?.objectApiNames).toBeUndefined();
    getWorkQueue.emit(QUEUE);
    await flush();
    expect(getObjectInfos.getLastConfig().objectApiNames).toEqual([
      expect.objectContaining({ objectApiName: "Task" }),
      expect.objectContaining({ objectApiName: "Event" })
    ]);
  });
  describe("This week layout", () => {
    it("opens This week as columns, and remembers a switch to the list", async () => {
      const el = mount();
      emitAll();
      await flush();
      const queueEl = q(el, "c-cockpit-work-queue");
      expect(queueEl.layout).toBe("columns");
      queueEl.dispatchEvent(
        new CustomEvent("layoutchange", { detail: { layout: "list" } })
      );
      await flush();
      expect(q(el, "c-cockpit-work-queue").layout).toBe("list");
      expect(window.localStorage.getItem("advisorCockpit360.queueLayout")).toBe(
        "list"
      );
    });

    it("slots the record into This week in columns, and beside it in the list", async () => {
      const el = mount();
      emitAll();
      await flush();
      q(el, "c-cockpit-work-queue").dispatchEvent(
        new CustomEvent("recordselect", {
          detail: { type: "task", id: "00Ta" }
        })
      );
      await flush();
      const inside = q(el, "c-cockpit-work-queue c-cockpit-record-detail");
      expect(inside).not.toBeNull();
      expect(inside.getAttribute("slot")).toBe("detail");

      q(el, "c-cockpit-work-queue").dispatchEvent(
        new CustomEvent("layoutchange", { detail: { layout: "list" } })
      );
      await flush();
      expect(q(el, "c-cockpit-work-queue c-cockpit-record-detail")).toBeNull();
      expect(q(el, "c-cockpit-record-detail")).not.toBeNull();
    });

    it("goes back to all the columns from the open record", async () => {
      const el = mount();
      emitAll();
      await flush();
      q(el, "c-cockpit-work-queue").dispatchEvent(
        new CustomEvent("recordselect", {
          detail: { type: "task", id: "00Ta" }
        })
      );
      await flush();
      q(el, "c-cockpit-work-queue").dispatchEvent(new CustomEvent("back"));
      await flush();
      expect(q(el, "c-cockpit-work-queue").selectedId).toBeUndefined();
      expect(q(el, "c-cockpit-record-detail")).toBeNull();
    });
  });
});
