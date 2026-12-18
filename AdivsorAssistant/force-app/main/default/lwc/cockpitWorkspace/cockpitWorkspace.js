import { LightningElement, api, track, wire } from "lwc";
import { refreshApex } from "@salesforce/apex";
import { NavigationMixin } from "lightning/navigation";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import Toast from "lightning/toast";
import {
  EnclosingTabId,
  IsConsoleNavigation,
  openSubtab,
  openTab
} from "lightning/platformWorkspaceApi";
import {
  getObjectInfos,
  getPicklistValuesByRecordType
} from "lightning/uiObjectInfoApi";
import TASK_OBJECT from "@salesforce/schema/Task";
import EVENT_OBJECT from "@salesforce/schema/Event";
import getKpis from "@salesforce/apex/AdvisorCockpitService.getKpis";
import getPipeline from "@salesforce/apex/AdvisorCockpitService.getPipeline";
import getAdvisors from "@salesforce/apex/AdvisorCockpitService.getAdvisors";
import getViewerContext from "@salesforce/apex/AdvisorCockpitService.getViewerContext";
import getUnifiedList from "@salesforce/apex/AdvisorCockpitService.getUnifiedList";
import getRecordDetail from "@salesforce/apex/AdvisorCockpitService.getRecordDetail";
import getWorkQueue from "@salesforce/apex/AdvisorCockpitService.getWorkQueue";
import getTeamRoles from "@salesforce/apex/AdvisorCockpitService.getTeamRoles";
import clearCache from "@salesforce/apex/AdvisorCockpitService.clearCache";
import getBirthdays from "@salesforce/apex/AdvisorCockpitService.getBirthdays";
import getHouseholdLinks from "@salesforce/apex/AdvisorCockpitService.getHouseholdLinks";
import { fmtCount } from "c/cockpitFormat";
import CockpitActivityModal from "c/cockpitActivityModal";

const SCOPE_MINE = "mine";
const SCOPE_TEAM = "team";
/** My team narrowed to the records the advisor is on the team of but does not own. */
const SCOPE_TEAM_ONLY = "teamonly";
const RELATIONS = ["all", "owner", "team"];
const VIEW_QUEUE = "queue";
const VIEW_PIPELINE = "pipeline";
const VIEW_OVERVIEW = "overview";
/**
 * Household 360 is no longer a tab of its own: households are a column in the Overview,
 * and opening one shows the full Household 360 view beside it. The key stays here only so
 * a remembered "household360" tab can be sent to the Overview.
 */
const VIEW_HOUSEHOLD = "household360";
const VIEWS = [VIEW_QUEUE, VIEW_OVERVIEW, VIEW_PIPELINE];
/**
 * Retired views land on their replacement, not silently back on the queue: the
 * Households table became Household 360, the Board became Pipeline, and Follow up
 * ("browse") became Overview.
 */
const RETIRED_VIEWS = {
  table: VIEW_OVERVIEW,
  [VIEW_HOUSEHOLD]: VIEW_OVERVIEW,
  board: VIEW_PIPELINE,
  browse: VIEW_OVERVIEW
};
/** How a row's record type reads in the "Linked to" picker. */
const LINK_KIND = {
  household: "household",
  person: "person",
  business: "company",
  prospect: "lead",
  mandate: "opportunity"
};
/** A Lead can only be a task's Name (WhoId); every other record is its Related To. */
function linkDefaults(recordType, id) {
  return recordType === "prospect" ? { WhoId: id } : { WhatId: id };
}
const FOCUS_TYPES = [
  "household",
  "person",
  "business",
  "prospect",
  "mandate",
  "task"
];

const LABELS = {
  title: "Advisor 360 Cockpit",
  teamNote:
    "A team book adds the households, people, companies and opportunities you are on the account or opportunity team of. Records you are on the team of carry a Team badge.",
  bookMine: "{0}'s book",
  bookTeam: "{0}'s book and team",
  scopeMine: "My records",
  scopeTeam: "My records + team",
  scopeOwned: "My records",
  scopeTeamOnly: "Team only",
  viewingPrefix: "Viewing",
  viewingSuffix: "— read with your own access, not theirs",
  backToMine: "Back to my book",
  logged: "Touchpoint logged. The queue and the contact clock are updated.",
  taskSaved: "Task saved: {0}",
  eventSaved: "Event saved: {0}",
  popupBlocked:
    "Your browser blocked the new tab, so the record opened here instead.",
  openInNewTab: "Records now open in a new tab.",
  openHere: "Records now open in this tab.",
  you: "You",
  bookHouseholds: "Households",
  bookPersons: "Person Accounts",
  bookBusinesses: "Business Accounts",
  countOwned: "{0} owned",
  countTeam: "{0} team",
  bookSplitLabel: "{0}: {1} owned, {2} on a team",
  loadingView: "Loading {0}… this can take a few seconds",
  updating: "Updating {0}…",
  loaded: "{0} loaded",
  loadFigures: "Book figures",
  loadBirthdays: "Birthdays",
  loadQueue: "This week's work",
  loadOverview: "Leads, accounts and opportunities",
  loadHouseholds: "Households",
  loadPipeline: "Pipeline",
  loadDone: "done",
  loadWaiting: "loading",
  seconds: "{0} s"
};

/** How a record opens outside a console app, once the advisor has chosen. */
const OPEN_NEW_TAB = "newtab";
const OPEN_HERE = "here";

const STORAGE = {
  scope: "advisorCockpit360.scope",
  relation: "advisorCockpit360.relation",
  view: "advisorCockpit360.view",
  advisor: "advisorCockpit360.advisor",
  focusType: "advisorCockpit360.focusType",
  focusId: "advisorCockpit360.focusId",
  householdId: "advisorCockpit360.householdId",
  teamRole: "advisorCockpit360.teamRole"
};

/** sessionStorage throws in some contexts (private windows, previews); never let it break render. */
const readStored = (key) => {
  try {
    return window.sessionStorage?.getItem(key);
  } catch {
    return null;
  }
};
const writeStored = (key, value) => {
  try {
    window.sessionStorage?.setItem(key, value);
  } catch {
    /* ignore */
  }
};

/**
 * Preferences that outlive the session: the tab the advisor last chose to work in, and
 * how records open. Client data (selection, view-as advisor) stays per session.
 */
const PREFS = {
  startView: "advisorCockpit360.startView",
  openIn: "advisorCockpit360.openIn",
  queueLayout: "advisorCockpit360.queueLayout"
};

/** This week's layouts: columns side by side (the default) or the stacked list. */
const QUEUE_LAYOUTS = ["columns", "list"];
const readPref = (key) => {
  try {
    return window.localStorage?.getItem(key);
  } catch {
    return null;
  }
};
const writePref = (key, value) => {
  try {
    window.localStorage?.setItem(key, value);
  } catch {
    /* ignore */
  }
};

/** The longest the loading strip waits on a read that never answers, in ms. */
const BUSY_TIMEOUT = 30000;

/**
 * Gap between the reads a load starts, in ms. Lightning batches the cacheable Apex calls
 * started in one moment into a single request, and the server runs a batch one call after
 * another — so the page waited for the sum of every read and then drew everything at once.
 * Started a tick apart, each read leaves in its own request and they run side by side.
 */
const STAGGER_MS = 30;

/** Each staged read, the label it has in the loading checklist and the views it serves. */
const READS = {
  kpi: { label: LABELS.loadFigures },
  queue: { label: LABELS.loadQueue, view: VIEW_QUEUE },
  birthdays: { label: LABELS.loadBirthdays, view: VIEW_QUEUE },
  overview: { label: LABELS.loadOverview, view: VIEW_OVERVIEW },
  household360: { label: LABELS.loadHouseholds, view: VIEW_OVERVIEW },
  pipeline: { label: LABELS.loadPipeline, view: VIEW_PIPELINE }
};

/** How each tab reads in the loading strip. */
const VIEW_NAMES = {
  [VIEW_QUEUE]: "This week",
  [VIEW_OVERVIEW]: "Overview",
  [VIEW_PIPELINE]: "Pipeline"
};

/** Raised in a modal instead of navigating: the modal closes, the page behind navigates. */
const LEAVE_EVENT = "leave";

/**
 * The Advisor 360 Cockpit itself. `advisorCockpit360` places it on a page, either
 * directly (Standard) or inside `cockpitWorkspaceModal` behind a button (Modal).
 *
 * Owns scope, view, filter, search and the view-as advisor, and wires the cacheable Apex
 * reads with $-bound reactive properties as advisorAnalyticsDashboard does.
 *
 * Search reaches the server: the workspace list is the way into a record, so it has to
 * find records that were never loaded. It is debounced in the control bar.
 *
 * There is exactly one filter surface now — the list's own type and cohort bar. The KPI
 * cards and the control-bar pills both used to filter as well, which meant three
 * overlapping ways to narrow one list.
 */
export default class CockpitWorkspace extends NavigationMixin(
  LightningElement
) {
  /**
   * Set when the cockpit runs inside its full-screen modal. Opening a record then closes
   * the modal and opens the record on the page behind, rather than navigating underneath
   * a dialog that would hide it; toasts use the toast service, which shows above it.
   */
  @api inModal = false;

  /**
   * My records + team by default, so owned and team records both show — each marked —
   * without the advisor changing a setting. A choice made this session still wins.
   */
  @track scope = SCOPE_TEAM;
  /** Inside My team: `all`, `owner` or `team`. Ignored in Mine. */
  @track relationFilter = "all";
  /** Inside My team: narrow the team rows to one role. Blank for every role. */
  @track teamRole = "";
  /** The roles the advisor on screen holds, for the Role dropdown. */
  teamRoles = [];
  @track view = VIEW_QUEUE;
  @track searchTerm = "";
  @track advisorId = "";
  @track focusType = "household";
  @track pendingNav;
  @track activeGroup = "";
  /** This week as columns (default) or the stacked list; remembered across visits. */
  queueLayout = QUEUE_LAYOUTS.includes(readPref(PREFS.queueLayout))
    ? readPref(PREFS.queueLayout)
    : "columns";
  @track selectionReason;
  /** undefined (not "") so the detail wire stays gated while nothing is selected. */
  @track focusRecordId;
  /**
   * Which views have been asked for. An LWC wire does not fire while a parameter is
   * undefined, so these gate the scope passed to each list: the view you are on loads
   * immediately, and the rest warm quietly once it has arrived. Before this, one page
   * load fetched all four views — 66 SOQL and 20,302 rows on the largest book, for a
   * screen showing one of them.
   */
  @track wanted = {};
  household360Wanted = false;
  overviewWanted = false;
  /**
   * True while a scope/advisor/filter change or an explicit refresh is in flight. Each
   * list keeps its last data on screen, dimmed, rather than collapsing to a spinner and
   * shifting the layout. Cleared as soon as a wire settles.
   */
  @track refreshing = false;
  /** The reads a change is waiting on: { kpi: true, queue: true }. */
  pendingReads = {};

  /**
   * The scope and advisor each Apex read is wired to. Each pair is copied in from the live
   * scope one read at a time, a tick apart (see `stageReads`), so the reads leave in
   * separate requests and run in parallel instead of queuing behind one another in one
   * batch. Undefined keeps a wire gated. One pair of fields per read, so setting one never
   * makes another wire re-evaluate.
   */
  kpiScope;
  kpiAdvisor;
  queueScope;
  queueAdvisor;
  birthdaysScope;
  birthdaysAdvisor;
  overviewScope;
  overviewAdvisor;
  household360Scope;
  household360Advisor;
  pipelineScope;
  pipelineAdvisor;
  /** What each read was last scheduled with, so a re-stage only moves what changed. */
  _scheduled = {};
  _stageTimers = [];

  /** Seconds the loading strip has been showing, for its running timer. */
  @track busySeconds = 0;
  _busyClock;
  _busyStartedAt;
  /** Set after the first complete load, so the live region can say "loaded" once. */
  @track hasLoaded = false;

  /** The full View as roster loads when the picker is reached for, not with the page. */
  advisorsRequested = false;
  @track advisorsLoading = false;
  /** Team roles load when the Filters menu is opened, or at once if a role is set. */
  @track rolesWanted = false;

  /** The scope each read should run with right now, or undefined while it is not wanted. */
  get desiredReads() {
    const scope = this.effectiveScope;
    const queue = this.wanted[VIEW_QUEUE] ? scope : undefined;
    return {
      kpi: scope,
      queue,
      birthdays: queue,
      overview: this.overviewWanted ? scope : undefined,
      household360: this.household360Wanted ? scope : undefined,
      pipeline: this.wanted[VIEW_PIPELINE] ? scope : undefined
    };
  }

  /** The open tab's own reads first — what the advisor is looking at — then the figures. */
  get readOrder() {
    const own = Object.keys(READS).filter((k) => READS[k].view === this.view);
    const rest = Object.keys(READS).filter(
      (k) => k !== "kpi" && !own.includes(k)
    );
    return [...own, "kpi", ...rest];
  }

  /**
   * Point every read whose scope or advisor changed at the new book, one per tick. Called
   * after anything that changes the book or opens a view.
   */
  stageReads() {
    const desired = this.desiredReads;
    const advisorId = this.advisorId || "";
    const changed = this.readOrder.filter((key) => {
      const scope = desired[key];
      const last = this._scheduled[key];
      return (
        scope !== undefined &&
        (!last || last.scope !== scope || last.advisorId !== advisorId)
      );
    });
    if (!changed.length) {
      return;
    }
    this.startBusyClock();
    changed.forEach((key, i) => {
      const scope = desired[key];
      this._scheduled[key] = { scope, advisorId };
      this._stageTimers.push(
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        window.setTimeout(() => {
          this[`${key}Scope`] = scope;
          this[`${key}Advisor`] = advisorId;
        }, i * STAGGER_MS)
      );
    });
  }

  /** The strip's running timer: real elapsed seconds, never a made-up percentage. */
  startBusyClock() {
    if (this._busyClock) {
      return;
    }
    this._busyStartedAt = Date.now();
    this.busySeconds = 0;
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._busyClock = window.setInterval(() => {
      if (!this.busy) {
        this.stopBusyClock();
        return;
      }
      this.busySeconds = Math.round((Date.now() - this._busyStartedAt) / 1000);
    }, 1000);
  }

  stopBusyClock() {
    if (this._busyClock) {
      this.hasLoaded = true;
    }
    window.clearInterval(this._busyClock);
    this._busyClock = undefined;
  }

  /** Console apps open records as sub-tabs, so the cockpit never needs to be left. */
  @wire(IsConsoleNavigation) isConsole;
  @wire(EnclosingTabId) enclosingTabId;

  /** `newtab`, `here`, or unset (ask, with "Remember my choice"). Kept across sessions. */
  openIn = readPref(PREFS.openIn) || "";
  /**
   * The household open in the Household 360 view. Separate from `focusRecordId` on
   * purpose: that one drives the generic detail wire, and sharing it would fire a second,
   * heavier household read for a panel this view never shows.
   */
  @track householdId;
  /** True while a household is open beside the Overview's Households column. */
  @track householdOpen = false;

  kpis;
  kpiError;

  pipeline;
  pipelineError;

  advisors = [];
  canViewAny = false;
  currentUserName;

  queue;
  queueError;

  birthdays;
  birthdaysError;
  wiredBirthdaysResult;

  household360List;
  household360ListError;

  detail;
  detailError;
  /** Distinguishes "nothing selected" from "selected, but it came back empty". */
  detailRequested = false;

  wiredKpiResult;
  wiredPipelineResult;
  wiredQueueResult;
  wiredHousehold360Result;
  wiredDetailResult;

  /** A wire is "loading" only until it has settled once with either data or an error. */
  loaded(result) {
    return (
      !!result && (result.data !== undefined || result.error !== undefined)
    );
  }

  get kpiLoading() {
    return !this.loaded(this.wiredKpiResult);
  }

  get pipelineLoading() {
    return !this.loaded(this.wiredPipelineResult);
  }

  get queueLoading() {
    return !this.loaded(this.wiredQueueResult);
  }

  get household360ListLoading() {
    return !this.loaded(this.wiredHousehold360Result);
  }

  /**
   * The detail wire only fires once a record is requested, so "not settled" cannot mean
   * loading on its own. It is loading when a record has been asked for and the wire has
   * either not settled or settled on a *previous* record.
   */
  get detailLoading() {
    if (!this.detailRequested) {
      return false;
    }
    const r = this.wiredDetailResult;
    if (!this.loaded(r)) {
      return true;
    }
    return !!(r.data && this.focusRecordId && r.data.id !== this.focusRecordId);
  }

  /**
   * Signals that a change is in flight so the lists dim rather than clearing, and the
   * loading strip shows. `before` is the book key (`bookKey`) from before the change: if
   * the change left the book as it was, no read re-runs, so nothing is marked.
   *
   * The reads that will re-run are noted, and `refreshing` holds until every one of them
   * has settled — the KPIs usually land first, and clearing on the first result used to
   * undim a list that was still loading.
   */
  markRefreshing(before) {
    if (before !== undefined && before === this.bookKey) {
      return;
    }
    const reads = ["kpi"];
    if (this.wanted[VIEW_QUEUE]) {
      reads.push("queue", "birthdays");
    }
    if (this.wanted[VIEW_PIPELINE]) {
      reads.push("pipeline");
    }
    if (this.overviewWanted) {
      reads.push("overview");
    }
    if (this.household360Wanted) {
      reads.push("household360");
    }
    this.awaitReads(reads);
    this.stageReads();
  }

  /** Every read a scope, role or advisor change re-runs depends on these two. */
  get bookKey() {
    return `${this.effectiveScope}|${this.advisorId}`;
  }

  /** Note reads in flight; a safety timer clears them should one never answer. */
  awaitReads(reads) {
    if (!reads.length) {
      return;
    }
    this.pendingReads = { ...this.pendingReads };
    reads.forEach((r) => {
      this.pendingReads[r] = true;
    });
    this.refreshing = true;
    this.startBusyClock();
    window.clearTimeout(this._busyTimer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._busyTimer = window.setTimeout(() => this.settleAll(), BUSY_TIMEOUT);
  }

  /** One read has answered; the lists undim once the last one has. */
  settle(read) {
    if (!this.pendingReads[read]) {
      return;
    }
    const next = { ...this.pendingReads };
    delete next[read];
    this.pendingReads = next;
    if (!Object.keys(next).length) {
      this.settleAll();
    }
  }

  settleAll() {
    window.clearTimeout(this._busyTimer);
    this.pendingReads = {};
    this.refreshing = false;
  }

  disconnectedCallback() {
    window.clearTimeout(this._busyTimer);
    this._stageTimers.forEach((t) => window.clearTimeout(t));
    this._stageTimers = [];
    this.stopBusyClock();
  }

  connectedCallback() {
    const scope = readStored(STORAGE.scope);
    if (scope === SCOPE_MINE || scope === SCOPE_TEAM) {
      this.scope = scope;
    }
    const relation = readStored(STORAGE.relation);
    if (RELATIONS.includes(relation)) {
      this.relationFilter = relation;
    }
    this.teamRole = readStored(STORAGE.teamRole) || "";
    // This session's tab wins; a new session opens on the tab last chosen on purpose.
    const stored = readStored(STORAGE.view) || readPref(PREFS.startView);
    const view = RETIRED_VIEWS[stored] || stored;
    // A remembered Household 360 tab opens the Overview with that household open.
    const wasHousehold360 = stored === VIEW_HOUSEHOLD;
    if (VIEWS.includes(view)) {
      this.view = view;
      if (view !== stored) {
        writeStored(STORAGE.view, view);
      }
    }
    const focusType = readStored(STORAGE.focusType);
    if (FOCUS_TYPES.includes(focusType)) {
      this.focusType = focusType;
    }
    // A remembered record may since have been deleted or become invisible. It is loaded
    // optimistically and the panel renders a "no longer available" state if it is gone.
    const focusId = readStored(STORAGE.focusId);
    if (focusId) {
      this.focusRecordId = focusId;
      this.detailRequested = true;
    }
    const advisor = readStored(STORAGE.advisor);
    if (advisor) {
      this.advisorId = advisor;
    }
    const householdId = readStored(STORAGE.householdId);
    if (householdId && (wasHousehold360 || this.view === VIEW_OVERVIEW)) {
      this.householdId = householdId;
      this.householdOpen = true;
      // One open record at a time: a household open wins over a remembered panel.
      this.focusRecordId = undefined;
      this.detailRequested = false;
    }
    // A role or a view-as advisor carried over from earlier needs its list at once: the
    // Filters label counts the role, and the banner names the advisor.
    this.rolesWanted = !!this.teamRole;
    if (this.advisorId) {
      this.loadAdvisors();
    }
    this.want(this.view);
    this.stageReads();
  }

  /** Open the gate for a view, so its wire can run. */
  want(view) {
    if (this.wanted[view]) {
      return;
    }
    this.wanted = { ...this.wanted, [view]: true };
    if (view === VIEW_OVERVIEW) {
      // The Overview's Households column is the household read, loaded alongside it.
      this.overviewWanted = true;
      this.household360Wanted = true;
    }
    this.stageReads();
  }

  /**
   * Prefetch on intent rather than on a timer. A timed prefetch warmed all four views
   * 1.2 s after first paint — 66 SOQL and 20k rows on the largest book — competing with
   * the advisor's first click. Instead a view is warmed when the advisor hovers or
   * focuses its toggle (the control bar raises `prefetch`), so only a view that is about
   * to be used is ever fetched.
   */
  handlePrefetch(event) {
    const view = event.detail?.view;
    if (VIEWS.includes(view)) {
      this.want(view);
    }
  }

  /**
   * The scope Apex is asked for. The owned/team filter is applied on the server, not by
   * hiding rows here, so the KPIs, the queue, the lists and the pipeline always describe
   * the same book. "I own" is exactly Mine, so it reuses Mine's cached reads.
   */
  get effectiveScope() {
    if (this.scope !== SCOPE_TEAM) {
      return SCOPE_MINE;
    }
    if (this.relationFilter === "owner") {
      return SCOPE_MINE;
    }
    const base = this.relationFilter === "team" ? SCOPE_TEAM_ONLY : SCOPE_TEAM;
    // A team role rides on the scope ("team|Lawyer"), so every read narrows the same way
    // and each role gets its own cached result.
    return this.teamRole ? `${base}|${this.teamRole}` : base;
  }

  /**
   * Roles load only in My team, for the advisor on screen — and only once the Filters
   * menu is opened (or a role is already set), so they never join the page's first load.
   */
  get teamRolesAdvisor() {
    return this.scope === SCOPE_TEAM && (this.rolesWanted || this.teamRole)
      ? this.advisorId || ""
      : undefined;
  }

  /** The Filters menu opened: its Role list is about to be needed. */
  handleRolesNeeded() {
    this.rolesWanted = true;
  }

  @wire(getTeamRoles, { advisorId: "$teamRolesAdvisor" })
  wiredTeamRoles({ data }) {
    if (data) {
      this.teamRoles = data;
      // A remembered role the advisor no longer holds would narrow to nothing.
      if (this.teamRole && !data.some((r) => r.value === this.teamRole)) {
        this.setTeamRole("");
      }
    }
  }

  handleRoleChange(event) {
    const next = event.detail.role || "";
    if (next !== this.teamRole) {
      this.setTeamRole(next);
    }
  }

  setTeamRole(role) {
    const before = this.bookKey;
    this.teamRole = role;
    this.markRefreshing(before);
    writeStored(STORAGE.teamRole, role);
  }

  // Each list takes its scope through its staged fields rather than directly: a view that is not
  // wanted never issues a query, and the wanted ones start a tick apart (`stageReads`).

  /** Who is looking and whether View as is open to them: no query, so it loads at once. */
  @wire(getViewerContext)
  wiredViewer({ data }) {
    if (data) {
      this.canViewAny = data.canViewAny;
      this.currentUserName = data.currentUserName;
      // A remembered advisor is dropped if the permission has since been removed, so a
      // stale session can never keep showing somebody else's book.
      if (!data.canViewAny && this.advisorId) {
        const before = this.bookKey;
        this.advisorId = "";
        writeStored(STORAGE.advisor, "");
        this.markRefreshing(before);
      }
    }
  }

  /**
   * The View as roster: an aggregate over every household in the department, so it waits
   * until the picker is reached for (or a view-as advisor is already on screen and the
   * banner needs their name). Loaded once; cacheable, so a revisit is instant.
   */
  loadAdvisors() {
    if (this.advisorsRequested) {
      return;
    }
    this.advisorsRequested = true;
    this.advisorsLoading = true;
    getAdvisors()
      .then((data) => {
        this.advisors = data?.advisors || [];
      })
      .catch(() => {
        // Let the next reach for the picker try again.
        this.advisorsRequested = false;
      })
      .finally(() => {
        this.advisorsLoading = false;
      });
  }

  /** The picker was hovered, focused or opened: its list is about to be needed. */
  handleAdvisorsNeeded() {
    this.loadAdvisors();
  }

  // ── Warm the task/event dialog ─────────────────────────────────────────────
  //
  // The standard record form needs Task's and Event's field info and picklists before it
  // can draw. Fetched when the dialog opens, that was the wait advisors saw. These wires
  // put both in the Lightning Data Service cache the form reads from, once the open tab's
  // own list is on screen so they never compete with the page's own load. UI API reads,
  // not Apex, and cached for the session.

  /** undefined until the cockpit has painted; the wires do not fire before then. */
  activityObjects;
  taskRecordTypeId;
  eventRecordTypeId;

  @wire(getObjectInfos, { objectApiNames: "$activityObjects" })
  wiredActivityInfos({ data }) {
    const results = data?.results || [];
    const typeFor = (objectName) =>
      results.find((r) => r.result?.apiName === objectName)?.result
        ?.defaultRecordTypeId;
    this.taskRecordTypeId = typeFor("Task");
    this.eventRecordTypeId = typeFor("Event");
  }

  @wire(getPicklistValuesByRecordType, {
    objectApiName: TASK_OBJECT,
    recordTypeId: "$taskRecordTypeId"
  })
  taskPicklists;

  @wire(getPicklistValuesByRecordType, {
    objectApiName: EVENT_OBJECT,
    recordTypeId: "$eventRecordTypeId"
  })
  eventPicklists;

  warmActivityDialog() {
    if (!this.activityObjects) {
      this.activityObjects = [TASK_OBJECT, EVENT_OBJECT];
    }
  }

  @wire(getKpis, { scope: "$kpiScope", advisorId: "$kpiAdvisor" })
  wiredKpis(result) {
    this.wiredKpiResult = result;
    if (result.data) {
      this.kpis = result.data;
      this.kpiError = undefined;
      this.settle("kpi");
    } else if (result.error) {
      this.kpis = undefined;
      this.kpiError = this.messageFor(result.error);
      this.settle("kpi");
    }
  }

  @wire(getPipeline, {
    scope: "$pipelineScope",
    advisorId: "$pipelineAdvisor"
  })
  wiredPipeline(result) {
    this.wiredPipelineResult = result;
    if (result.data) {
      this.pipeline = result.data;
      this.pipelineError = undefined;
      this.settle("pipeline");
      this.warmActivityDialog();
    } else if (result.error) {
      this.pipeline = undefined;
      this.pipelineError = this.messageFor(result.error);
      this.settle("pipeline");
    }
  }

  /**
   * Overview: every lead, account and opportunity in the book, for its three columns.
   * The control bar's search runs on the server here, so it finds records past each
   * type's cap; last contact, annual review and sort are the Overview's own, client-side.
   */
  @wire(getUnifiedList, {
    scope: "$overviewScope",
    advisorId: "$overviewAdvisor",
    typeFilter: "",
    cohortFilter: "",
    searchTerm: "$searchTerm"
  })
  wiredOverview(result) {
    this.wiredOverviewResult = result;
    if (result.data) {
      this.overviewList = result.data;
      this.overviewError = undefined;
      this.settle("overview");
      this.warmActivityDialog();
    } else if (result.error) {
      this.overviewList = undefined;
      this.overviewError = this.messageFor(result.error);
      this.settle("overview");
    }
  }

  overviewList;
  overviewError;
  wiredOverviewResult;

  get overviewLoading() {
    return !this.loaded(this.wiredOverviewResult);
  }

  get isOverviewView() {
    return this.view === VIEW_OVERVIEW;
  }

  get overviewClass() {
    return `c360-overview${this.dimSuffix}`;
  }

  /** Back to the three columns: the open record closes, nothing else changes. */
  handleOverviewBack() {
    this.clearSelection();
    this.closeHousehold();
  }

  /** Birthdays in the next four weeks, for This week; same gate as the queue. */
  @wire(getBirthdays, {
    scope: "$birthdaysScope",
    advisorId: "$birthdaysAdvisor",
    days: 28
  })
  wiredBirthdays(result) {
    this.wiredBirthdaysResult = result;
    if (result.data) {
      this.birthdays = result.data;
      this.birthdaysError = undefined;
      this.settle("birthdays");
    } else if (result.error) {
      this.birthdays = undefined;
      this.birthdaysError = this.messageFor(result.error);
      this.settle("birthdays");
    }
  }

  get birthdaysLoading() {
    return !this.loaded(this.wiredBirthdaysResult);
  }

  @wire(getWorkQueue, {
    scope: "$queueScope",
    advisorId: "$queueAdvisor"
  })
  wiredQueue(result) {
    this.wiredQueueResult = result;
    if (result.data) {
      this.queue = result.data;
      this.queueError = undefined;
      this.settle("queue");
      this.warmActivityDialog();
    } else if (result.error) {
      this.queue = undefined;
      this.queueError = this.messageFor(result.error);
      this.settle("queue");
    }
  }

  /**
   * Households for the Overview's Households column. Its own wire, without the control
   * bar's search: the column filters households by name in the browser, so the read stays
   * cached whatever is typed.
   */
  @wire(getUnifiedList, {
    scope: "$household360Scope",
    advisorId: "$household360Advisor",
    typeFilter: "household",
    cohortFilter: "",
    searchTerm: ""
  })
  wiredHousehold360(result) {
    this.wiredHousehold360Result = result;
    if (result.data) {
      this.household360List = result.data;
      this.household360ListError = undefined;
      this.settle("household360");
      this.warmActivityDialog();
    } else if (result.error) {
      this.household360List = undefined;
      this.household360ListError = this.messageFor(result.error);
      this.settle("household360");
    }
  }

  @wire(getRecordDetail, {
    recordType: "$focusType",
    recordId: "$focusRecordId"
  })
  wiredDetail(result) {
    this.wiredDetailResult = result;
    if (result.data !== undefined) {
      this.detail = result.data;
      this.detailError = undefined;
    } else if (result.error) {
      this.detail = undefined;
      this.detailError = this.messageFor(result.error);
    }
  }

  get labels() {
    return LABELS;
  }

  get isQueueView() {
    return this.view === VIEW_QUEUE;
  }

  /** The household open beside the Overview's Households column, if any. */
  get activeHouseholdId() {
    return this.householdOpen ? this.householdId : undefined;
  }

  /** What the Overview marks as open: a household, or the record in the side panel. */
  get overviewSelectedId() {
    return this.householdOpen ? this.householdId : this.focusRecordId;
  }

  get overviewSelectedType() {
    return this.householdOpen ? "household" : this.focusType;
  }

  get showOverviewDetail() {
    return !this.householdOpen && this.hasSelection;
  }

  /** Close the household beside the Overview; the columns come back. */
  closeHousehold() {
    this.householdOpen = false;
    writeStored(STORAGE.householdId, "");
  }

  /**
   * Log call from Household 360: the household and its members as one-tap choices, none
   * picked in advance — a call with Kari is logged on Kari, not on the household.
   */
  handleHouseholdLogRequest(event) {
    const { recordId, label, links } = event.detail || {};
    this.openLog({ links, contextLabel: label || recordId });
  }

  /**
   * A write inside Household 360 (a stage, a close date, a ticked-off task) changes the
   * figures the lists and KPIs carry, so those are refreshed. The panel refreshes itself.
   */
  handleHouseholdDataChange() {
    this.refreshLists();
  }

  /**
   * Record which control opened a dialog so focus can return to it on close. The opener
   * lives in a child's shadow root, so the composed active element is walked to the real
   * button rather than stopping at the host.
   */
  captureFocus() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) {
      el = el.shadowRoot.activeElement;
    }
    this._restoreFocusTo = el;
  }

  restoreFocus() {
    const el = this._restoreFocusTo;
    this._restoreFocusTo = undefined;
    if (el && typeof el.focus === "function") {
      el.focus();
    }
  }

  /** The side panel's Edit task: the standard edit dialog, over the cockpit. */
  handleTaskEditRequest() {
    if (this.detail?.recordType === "task") {
      this.openActivity({
        objectApiName: "Task",
        recordId: this.detail.id,
        contextLabel: this.detail.name
      });
    }
  }

  /**
   * Every new or edited task and event opens the standard Salesforce dialog over the
   * cockpit, so the advisor never leaves their place. LightningModal returns focus to the
   * control that opened it. A save refreshes every list, since a task changes overdue
   * counts and an event the contact clock.
   */
  openActivity(options) {
    return CockpitActivityModal.openActivity(options).then((result) => {
      if (!result || !result.saved) {
        return undefined;
      }
      const label =
        result.objectApiName === "Event" ? LABELS.eventSaved : LABELS.taskSaved;
      this.showToast(label.replace("{0}", result.subject || ""), "success");
      return Promise.resolve()
        .then(() => clearCache())
        .catch(() => undefined)
        .then(() => this.refreshAll());
    });
  }

  /** Whose week it is: the viewed advisor when viewing as, otherwise the viewer. */
  get advisorName() {
    if (this.isViewingOther) {
      return this.viewingName;
    }
    return this.currentUserName;
  }

  get selectedLabel() {
    const rows = this.overviewList?.rows || [];
    const hit = rows.find((r) => r.id === this.focusRecordId);
    return hit ? hit.name : this.detail?.name;
  }

  get isTeamScope() {
    return this.scope === SCOPE_TEAM;
  }

  get isPipelineView() {
    return this.view === VIEW_PIPELINE;
  }

  /**
   * The count behind each tab, so the advisor sees where the work is before clicking.
   * All but This week come from the KPI read, which loads on every tab anyway; This week
   * uses the queue's own total once it has loaded (counting it in the KPI read would run
   * the queue logic twice). Unknown counts stay undefined, and the tab shows its name
   * alone rather than a misleading "(0)".
   */
  get tabCounts() {
    const k = this.kpis;
    const sum = (...parts) => {
      if (!parts.every((n) => typeof n === "number")) {
        return undefined;
      }
      return parts.reduce((a, b) => a + b, 0);
    };
    return {
      queue:
        typeof this.queue?.total === "number" ? this.queue.total : undefined,
      overview: k
        ? sum(k.accountCount, k.prospectCount, k.mandateCount, k.householdCount)
        : undefined,
      pipeline: k?.mandateCount
    };
  }

  get isViewingOther() {
    return !!this.advisorId && this.canViewAny;
  }

  get viewingName() {
    const match = (this.advisors || []).find((a) => a.value === this.advisorId);
    return match ? match.label : "";
  }

  handleScopeChange(event) {
    const next = event.detail.scope;
    if (next !== SCOPE_MINE && next !== SCOPE_TEAM) {
      return;
    }
    // Mine and "My team · I own" are the same book, so only a real change refreshes.
    const before = this.bookKey;
    this.scope = next;
    this.markRefreshing(before);
    writeStored(STORAGE.scope, next);
  }

  /** All · I own · On a team, inside My team. */
  handleRelationChange(event) {
    const next = event.detail.relation;
    if (!RELATIONS.includes(next) || next === this.relationFilter) {
      return;
    }
    const before = this.bookKey;
    this.relationFilter = next;
    this.markRefreshing(before);
    writeStored(STORAGE.relation, next);
  }

  /**
   * The Book choice sets scope and relation together, so one pick is one refresh rather
   * than two events racing each other.
   */
  handleBookChange(event) {
    const { scope, relation } = event.detail || {};
    if (
      (scope !== SCOPE_MINE && scope !== SCOPE_TEAM) ||
      !RELATIONS.includes(relation)
    ) {
      return;
    }
    const before = this.bookKey;
    this.scope = scope;
    this.relationFilter = relation;
    this.markRefreshing(before);
    writeStored(STORAGE.scope, scope);
    writeStored(STORAGE.relation, relation);
  }

  /** Who the page is about, and which slice of their book is on screen. */
  get bookTitle() {
    const name = this.advisorName;
    if (!name) {
      return LABELS.title;
    }
    return (this.isTeamScope ? LABELS.bookTeam : LABELS.bookMine).replace(
      "{0}",
      name
    );
  }

  get scopeLabel() {
    if (!this.isTeamScope) {
      return LABELS.scopeMine;
    }
    if (this.relationFilter === "owner") {
      return LABELS.scopeOwned;
    }
    return this.relationFilter === "team"
      ? LABELS.scopeTeamOnly
      : LABELS.scopeTeam;
  }

  get scopeIcon() {
    return this.isTeamScope && this.relationFilter !== "owner"
      ? "utility:groups"
      : "utility:user";
  }

  /** Whose relation a header badge states: "You", or the advisor viewed as. */
  get relationPrefix() {
    if (this.isViewingOther) {
      return (this.viewingName || "").split(" ")[0] || this.viewingName;
    }
    return LABELS.you;
  }

  /**
   * The book by type, owned and team, for the line under the page title. In My records
   * only owned records are in the book, and in Team only only team records, so each
   * figure shows just the part that is in scope.
   */
  get bookCounts() {
    const k = this.kpis;
    if (!k || typeof k.householdsOwned !== "number") {
      return [];
    }
    const showOwned = !(this.isTeamScope && this.relationFilter === "team");
    const showTeam = this.isTeamScope && this.relationFilter !== "owner";
    const defs = [
      {
        key: "household",
        label: LABELS.bookHouseholds,
        icon: "standard:household",
        owned: k.householdsOwned,
        team: k.householdsTeam
      },
      {
        key: "person",
        label: LABELS.bookPersons,
        icon: "standard:person_account",
        owned: k.personsOwned,
        team: k.personsTeam
      },
      {
        key: "business",
        label: LABELS.bookBusinesses,
        icon: "standard:account",
        owned: k.businessesOwned,
        team: k.businessesTeam
      }
    ];
    return defs.map((d) => {
      const owned = showOwned ? d.owned || 0 : 0;
      const team = showTeam ? d.team || 0 : 0;
      const parts = [];
      if (showOwned) {
        parts.push(LABELS.countOwned.replace("{0}", fmtCount(owned)));
      }
      if (showTeam) {
        parts.push(LABELS.countTeam.replace("{0}", fmtCount(team)));
      }
      return {
        key: d.key,
        label: d.label,
        icon: d.icon,
        totalText: fmtCount(owned + team),
        splitText: parts.length > 1 ? `(${parts.join(" · ")})` : "",
        ariaLabel: LABELS.bookSplitLabel
          .replace("{0}", d.label)
          .replace("{1}", fmtCount(owned))
          .replace("{2}", fmtCount(team))
      };
    });
  }

  get hasBookCounts() {
    return this.bookCounts.length > 0;
  }

  /** Owner or team for the household open in Household 360, from its list row. */
  get activeHouseholdRow() {
    const id = this.activeHouseholdId;
    return (this.household360List?.rows || []).find((r) => r.id === id);
  }

  get activeHouseholdRelation() {
    return this.activeHouseholdRow?.relation;
  }

  get activeHouseholdRelationLabel() {
    return this.activeHouseholdRow?.relationLabel;
  }

  /** Owner or team for the record open in the side panel, from its list row. */
  get selectedRow() {
    const rows = [
      ...(this.overviewList?.rows || []),
      ...(this.queue?.groups || []).flatMap((g) => g.items || [])
    ];
    return rows.find((r) => r.id === this.focusRecordId);
  }

  get selectedRelation() {
    return this.selectedRow?.relation;
  }

  get selectedRelationLabel() {
    return this.selectedRow?.relationLabel;
  }

  /** Drop the current record so no panel outlives the context it was opened in. */
  clearSelection() {
    this.focusRecordId = undefined;
    this.detailRequested = false;
    this.selectionReason = undefined;
    writeStored(STORAGE.focusId, "");
  }

  handleViewChange(event) {
    const next = event.detail.view;
    if (!VIEWS.includes(next)) {
      return;
    }
    this.view = next;
    this.want(next);
    // A task selected in the queue has no business sitting beside another view's list.
    this.clearSelection();
    this.closeHousehold();
    writeStored(STORAGE.view, next);
    writePref(PREFS.startView, next);
  }

  /**
   * Open one household, from wherever the advisor found it: the Overview with the full
   * Household 360 view beside its Households column.
   */
  openHousehold(id) {
    if (!id) {
      return;
    }
    this.clearSelection();
    this.householdId = id;
    this.householdOpen = true;
    writeStored(STORAGE.householdId, id);
    if (this.view !== VIEW_OVERVIEW) {
      this.view = VIEW_OVERVIEW;
      writeStored(STORAGE.view, VIEW_OVERVIEW);
      writePref(PREFS.startView, VIEW_OVERVIEW);
    }
    this.want(VIEW_OVERVIEW);
  }

  /** "Open household" on a household's detail panel. */
  handleHouseholdOpen(event) {
    this.openHousehold(event.detail?.id);
  }

  /** Selecting anywhere — a list row or a pipeline card — opens the workspace panel. */
  handleRecordSelect(event) {
    const { type, id, reason } = event.detail;
    // In the Overview a household opens the full Household 360 view, not the side panel.
    if (type === "household" && this.view === VIEW_OVERVIEW) {
      this.openHousehold(id);
      return;
    }
    this.selectionReason = reason;
    if (!FOCUS_TYPES.includes(type) || !id) {
      return;
    }
    if (this.householdOpen) {
      this.closeHousehold();
    }
    if (type !== this.focusType) {
      this.focusType = type;
      writeStored(STORAGE.focusType, type);
    }
    this.focusRecordId = id;
    this.detailRequested = true;
    // An explicit selection may move focus to the panel heading; a restore must not.
    this._userSelected = true;
    // This week, Overview and Pipeline each carry the side panel, so selecting stays put.
    writeStored(STORAGE.focusId, id);
  }

  handleGroupFilter(event) {
    this.activeGroup = event.detail.group || "";
  }

  /**
   * Log a touchpoint in the same standard dialog as New task, with the contact type
   * (call, meeting, email) chosen at the top. The dialog saves through the standard record
   * form; this only decides what happens after: the queue and the contact clock refresh,
   * and the queue moves on to the next item in the same group.
   */
  openLog({ recordId, recordType, label, links, contextLabel } = {}) {
    // A household is never logged on: offer its members instead, so a call with Kari
    // lands on Kari. Fetched first, then the same dialog opens.
    if (recordType === "household" && recordId && !links) {
      return this.householdLinks(recordId, label).then((hhLinks) =>
        this.openLog({
          recordId,
          recordType,
          label,
          contextLabel,
          links: hhLinks
        })
      );
    }
    const options = {
      mode: "log",
      kind: "call",
      contextLabel: contextLabel || label,
      links: links || [],
      defaults: {}
    };
    if (recordId) {
      options.defaults = linkDefaults(recordType, recordId);
      if (!links) {
        options.links = [
          { id: recordId, label, kind: LINK_KIND[recordType] || "person" }
        ];
      }
    }
    return CockpitActivityModal.openActivity(options).then((result) => {
      if (!result || !result.saved) {
        return undefined;
      }
      this.showToast(LABELS.logged, "success");
      // Save & next: rather than closing the panel and reflowing the queue to full
      // width, advance to the next item in the same group so triage stays a loop. Only
      // for the record in the panel — a call logged from another row's hover action
      // must not move the selection somewhere the advisor never asked for.
      if (recordId && recordId === this.focusRecordId) {
        this.advanceAfterLog(recordId);
      }
      return Promise.resolve()
        .then(() => clearCache())
        .catch(() => undefined)
        .then(() => this.refreshAll());
    });
  }

  /**
   * A household's members and companies, for a task, event or touchpoint opened on the
   * household from a list, the queue or the side panel. The household comes back typed
   * `household`, so the dialog leaves it out and refuses it as Related To. If the read
   * fails the dialog still opens, with the lookups to fill in by hand.
   */
  householdLinks(householdId, label) {
    const fallback = [{ id: householdId, label, kind: "household" }];
    return Promise.resolve()
      .then(() => getHouseholdLinks({ householdId }))
      .then((links) => (links && links.length ? links : fallback))
      .catch(() => fallback);
  }

  /** New task or event on a list row or the panel's record; a household offers its members. */
  openActivityOn({
    objectApiName,
    recordType,
    recordId,
    label,
    defaults,
    links
  }) {
    const open = (choices) =>
      this.openActivity({
        objectApiName,
        defaults: {
          ...linkDefaults(recordType, recordId),
          ...(defaults || {})
        },
        links: choices,
        contextLabel: label
      });
    if (recordType === "household" && recordId && !links) {
      return this.householdLinks(recordId, label).then(open);
    }
    return open(
      links || [
        { id: recordId, label, kind: LINK_KIND[recordType] || "person" }
      ]
    );
  }

  /** The next queue item in the same group as the one just logged, or null at the end. */
  nextQueueItem(currentId) {
    const groups = this.queue?.groups || [];
    for (const g of groups) {
      const items = g.items || [];
      const idx = items.findIndex((i) => i.id === currentId);
      if (idx !== -1) {
        const rest = items.slice(idx + 1);
        return rest.length ? { item: rest[0], group: g } : null;
      }
    }
    return null;
  }

  advanceAfterLog(currentId) {
    const next =
      this.view === VIEW_QUEUE ? this.nextQueueItem(currentId) : null;
    if (!next) {
      this.clearSelection();
      return;
    }
    const { item, group } = next;
    this.focusType = item.recordType;
    this.focusRecordId = item.id;
    this.detailRequested = true;
    this._userSelected = true;
    this.selectionReason = `${group.title} — ${item.ageLabel}`;
    writeStored(STORAGE.focusType, item.recordType);
    writeStored(STORAGE.focusId, item.id);
  }

  // ── Row actions: Log call and New task straight from a list row ──────────

  /**
   * One handler for every list. The row-actions component raises a composed `rowaction`,
   * so it reaches here from This week, Overview, the household list and Pipeline alike.
   */
  handleRowAction(event) {
    const { action, id, type, label } = event.detail || {};
    if (!id) {
      return;
    }
    if (action === "log") {
      // Logged against the row's own record, exactly as from the side panel.
      this.openLog({ recordId: id, recordType: type, label });
    } else if (action === "task") {
      this.openActivityOn({
        objectApiName: "Task",
        recordType: type,
        recordId: id,
        label
      });
    }
  }

  /** Log from the detail panel: writes against the selected record. */
  handleLogRequest() {
    if (!this.focusRecordId || this.focusType === "task") {
      return;
    }
    this.openLog({
      recordId: this.focusRecordId,
      recordType: this.focusType,
      label: this.selectedLabel
    });
  }

  /**
   * A change in flight dims the data it is about to replace rather than collapsing it to
   * a spinner. The previous figures stay readable, the layout does not shift, and clicks
   * are suppressed until the fresh data lands.
   */
  get dimSuffix() {
    return this.refreshing ? " c360-dim" : "";
  }

  get kpiWrapClass() {
    return `c360-kpiwrap${this.dimSuffix}`;
  }

  /** Pipeline runs full width until a deal is selected into the panel beside it. */
  get pipelineSplitClass() {
    const base = this.focusRecordId
      ? "c360-split c360-split_pipeline"
      : "c360-split c360-split_single";
    return `${base}${this.dimSuffix}`;
  }

  /**
   * The list runs full width until something is selected, then the panel sits beside it.
   * The columns always take the full width: a selected record opens inside This week,
   * beside its own column, as in the Overview.
   */
  get splitClass() {
    const base =
      this.focusRecordId && !this.isQueueColumns
        ? "c360-split c360-split_wide"
        : "c360-split c360-split_single";
    return `${base}${this.dimSuffix}`;
  }

  get isQueueColumns() {
    return this.queueLayout === "columns";
  }

  /** In the columns layout, the side panel is slotted into This week. */
  get queueDetailInside() {
    return this.hasSelection && this.isQueueColumns;
  }

  /** In the list layout, the side panel sits beside the whole queue, as before. */
  get queueDetailBeside() {
    return this.hasSelection && !this.isQueueColumns;
  }

  handleQueueLayout(event) {
    const layout = event.detail?.layout;
    if (!QUEUE_LAYOUTS.includes(layout)) {
      return;
    }
    this.queueLayout = layout;
    writePref(PREFS.queueLayout, layout);
  }

  /** Back to all of This week's columns: the open record closes. */
  handleQueueBack() {
    this.clearSelection();
  }

  get hasSelection() {
    return !!this.focusRecordId;
  }

  // ── Navigation, funnelled through one confirmation ───────────────────────
  //
  // Nothing in the cockpit navigates directly. Children raise a request, this holds it
  // until the advisor chooses, so there is exactly one place that can lose their place.

  handleNavRequest(event) {
    const nav = event.detail;
    // A new task or event never leaves the cockpit: it opens the standard dialog here.
    if (nav?.intent === "newActivity") {
      this.openActivityOn({
        objectApiName: nav.objectApiName,
        recordType: nav.recordType,
        recordId: nav.recordId,
        label: nav.label,
        defaults: nav.defaults,
        links: nav.links
      });
      return;
    }
    // In the modal, leaving is the point: close it and open the record behind, with no
    // question, because the page it would open on is the one under the dialog.
    if (this.inModal) {
      this.dispatchEvent(
        new CustomEvent(LEAVE_EVENT, {
          detail: { pageReference: this.pageRefFor(nav) }
        })
      );
      return;
    }
    // A console app opens records as sub-tabs of the cockpit's own tab: nothing is left,
    // so there is nothing to confirm.
    if (this.isConsole) {
      this.openInConsole(nav);
      return;
    }
    // A remembered choice skips the question. The URL is built synchronously, so
    // window.open still runs inside the click's user gesture and is not blocked.
    if (this.openIn === OPEN_NEW_TAB) {
      this.openNewTab(nav);
      return;
    }
    if (this.openIn === OPEN_HERE) {
      this[NavigationMixin.Navigate](this.pageRefFor(nav));
      return;
    }
    this.captureFocus();
    this.pendingNav = nav;
  }

  openInConsole(nav) {
    const pageReference = this.pageRefFor(nav);
    // A new record or activity opens as a dialog over the current tab in a console.
    if (nav.intent !== "record") {
      this[NavigationMixin.Navigate](pageReference);
      return;
    }
    const open = this.enclosingTabId
      ? openSubtab(this.enclosingTabId, { pageReference, focus: true })
      : openTab({ pageReference, focus: true });
    Promise.resolve(open).catch(() => {
      this[NavigationMixin.Navigate](pageReference);
    });
  }

  /** Open in a new browser tab; if the browser blocks it, open here instead. */
  openNewTab(nav) {
    const url = this.urlFor(nav);
    const opened = url ? window.open(url, "_blank", "noopener") : null;
    if (!opened) {
      // Better than a click that seems to do nothing.
      this.showToast(LABELS.popupBlocked);
      this[NavigationMixin.Navigate](this.pageRefFor(nav));
    }
  }

  /**
   * A URL built without the async GenerateUrl, so it can be opened inside the click's
   * user gesture. `/<Id>` is the standard short link to a record; new records use the
   * documented `/lightning/o/<Object>/new?defaultFieldValues=` form.
   */
  urlFor(nav) {
    if (nav.intent === "record") {
      return nav.recordId ? `/${nav.recordId}` : null;
    }
    const ref = this.pageRefFor(nav);
    const object = ref.attributes.objectApiName;
    const defaults = ref.state?.defaultFieldValues;
    return defaults
      ? `/lightning/o/${object}/new?defaultFieldValues=${encodeURIComponent(defaults)}`
      : `/lightning/o/${object}/new`;
  }

  get navPending() {
    return !!this.pendingNav;
  }

  get navLabel() {
    return this.pendingNav?.label;
  }

  handleNavChoice(event) {
    const { choice, remember } = event.detail;
    const nav = this.pendingNav;
    this.pendingNav = undefined;
    if (!nav || choice === "cancel") {
      // Cancelling leaves the advisor where they were, so focus returns to the opener.
      this.restoreFocus();
      return;
    }
    if (remember) {
      this.setOpenIn(choice === "newtab" ? OPEN_NEW_TAB : OPEN_HERE, false);
    }
    if (choice === "newtab") {
      this.openNewTab(nav);
      // The cockpit stays put, so focus returns to the control that was used.
      this.restoreFocus();
      return;
    }
    this[NavigationMixin.Navigate](this.pageRefFor(nav));
  }

  /** The control bar's "Open records in" setting, and the dialog's "Remember my choice". */
  handleOpenInChange(event) {
    this.setOpenIn(event.detail.value, true);
  }

  setOpenIn(value, announce) {
    const next = value === OPEN_NEW_TAB || value === OPEN_HERE ? value : "";
    this.openIn = next;
    writePref(PREFS.openIn, next);
    if (announce && next) {
      this.showToast(
        next === OPEN_NEW_TAB ? LABELS.openInNewTab : LABELS.openHere,
        "success"
      );
    }
  }

  pageRefFor(nav) {
    if (nav.intent === "newRecord") {
      // Defaults are record Ids from Apex, so plain `field=value` pairs are safe here.
      const defaults = Object.entries(nav.defaults || {})
        .map(([field, value]) => `${field}=${value}`)
        .join(",");
      return {
        type: "standard__objectPage",
        attributes: { objectApiName: nav.objectApiName, actionName: "new" },
        state: defaults ? { defaultFieldValues: defaults } : {}
      };
    }
    return {
      type: "standard__recordPage",
      attributes: { recordId: nav.recordId, actionName: "view" }
    };
  }

  handleAdvisorChange(event) {
    const before = this.bookKey;
    this.advisorId = event.detail.advisorId || "";
    // The banner names the advisor, so their name has to be at hand.
    if (this.advisorId) {
      this.loadAdvisors();
    }
    this.resetRoleForNewBook();
    this.markRefreshing(before);
    writeStored(STORAGE.advisor, this.advisorId);
  }

  handleBackToMine() {
    const before = this.bookKey;
    this.advisorId = "";
    this.resetRoleForNewBook();
    this.markRefreshing(before);
    writeStored(STORAGE.advisor, "");
  }

  /** Another advisor holds other roles: start their book unfiltered. */
  resetRoleForNewBook() {
    if (this.teamRole) {
      this.teamRole = "";
      writeStored(STORAGE.teamRole, "");
    }
  }

  handleSearchChange(event) {
    const changed = (event.detail.term || "") !== this.searchTerm;
    this.searchTerm = event.detail.term || "";
    // Search only reaches the Overview, so typing anywhere else used to do nothing
    // visible. Rather than hide the box or wire a second search, typing takes you to
    // the view where searching means something — and clears any selection the same way
    // a view change does, so a task panel never sits beside the three columns.
    if (this.searchTerm && this.view !== VIEW_OVERVIEW) {
      this.view = VIEW_OVERVIEW;
      this.want(VIEW_OVERVIEW);
      this.clearSelection();
      writeStored(STORAGE.view, VIEW_OVERVIEW);
    }
    // Only the Overview's read carries the search; a first visit shows its own loading.
    if (changed && this.loaded(this.wiredOverviewResult)) {
      this.awaitReads(["overview"]);
    }
  }

  /** The wired result behind each staged read, for refreshing them in turn. */
  get wiredByRead() {
    return {
      kpi: this.wiredKpiResult,
      queue: this.wiredQueueResult,
      birthdays: this.wiredBirthdaysResult,
      overview: this.wiredOverviewResult,
      household360: this.wiredHousehold360Result,
      pipeline: this.wiredPipelineResult
    };
  }

  /**
   * Every cached list, the KPIs and the detail panel — not the Household 360 panel.
   * Started a tick apart in the same order as a first load, so a refresh also runs its
   * reads side by side instead of as one batch; each ticks off in the strip as it lands.
   */
  refreshLists() {
    const byRead = this.wiredByRead;
    const keys = this.readOrder.filter((k) => byRead[k]);
    const jobs = keys.map((k) => ({ key: k, result: byRead[k] }));
    if (this.wiredDetailResult) {
      jobs.push({ key: "detail", result: this.wiredDetailResult });
    }
    this.awaitReads(keys);
    return Promise.all(
      jobs.map(
        (job, i) =>
          new Promise((resolve) => {
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            window.setTimeout(() => {
              refreshApex(job.result)
                .catch(() => undefined)
                .then(() => {
                  this.settle(job.key);
                  resolve();
                });
            }, i * STAGGER_MS);
          })
      )
    );
  }

  /** Refresh every cached read, including the Household 360 panel, which owns its own. */
  refreshAll() {
    const panel = this.template.querySelector("c-cockpit-household360");
    return Promise.all([
      this.refreshLists(),
      panel && panel.refresh ? panel.refresh() : Promise.resolve()
    ]);
  }

  /** Refresh means fresh: the server's cached last-contact rollup is cleared first. */
  handleRefresh() {
    this.awaitReads(["refresh"]);
    Promise.resolve()
      .then(() => clearCache())
      .catch(() => undefined)
      .then(() => this.refreshAll())
      .finally(() => {
        this.settleAll();
      });
  }

  // ── Loading strip ───────────────────────────────────────────────────────────
  //
  // A slow first load or a change of book used to show only a skeleton or a dimmed list,
  // which reads as "stuck" after a second or two. One strip under the controls says that
  // something is on its way and what: a running bar and a short line, announced politely.

  /** The open tab's own read has not answered yet (first visit to the tab). */
  get viewLoading() {
    switch (this.view) {
      case VIEW_OVERVIEW:
        return this.overviewLoading || this.household360ListLoading;
      case VIEW_PIPELINE:
        return this.pipelineLoading;
      default:
        return this.queueLoading;
    }
  }

  get busy() {
    return this.refreshing || this.kpiLoading || this.viewLoading;
  }

  /** The reads behind the open tab: the figures and the tab's own list(s). */
  get visibleReads() {
    return [
      ...Object.keys(READS).filter((k) => READS[k].view === this.view),
      "kpi"
    ];
  }

  /** Is this read still on its way — never answered yet, or re-running after a change? */
  readPending(key) {
    return !this.loaded(this.wiredByRead[key]) || !!this.pendingReads[key];
  }

  /**
   * The checklist in the loading strip: what is being fetched, ticked off as each part
   * arrives, so a slow load reads as progress rather than a frozen page.
   */
  get busyItems() {
    return this.visibleReads.map((key) => {
      const done = !this.readPending(key);
      return {
        key,
        label: READS[key].label,
        done,
        icon: done ? "utility:check" : "",
        cssClass: done
          ? "c360-busy__item c360-busy__item_done"
          : "c360-busy__item",
        state: done ? LABELS.loadDone : LABELS.loadWaiting
      };
    });
  }

  get busyClock() {
    return this.busySeconds > 0
      ? LABELS.seconds.replace("{0}", this.busySeconds)
      : "";
  }

  /**
   * What the live region says: one line while loading and one when done — never each
   * tick or each second, which would talk over the advisor.
   */
  get busyAnnouncement() {
    if (this.busy) {
      return this.busyText;
    }
    return this.hasLoaded
      ? LABELS.loaded.replace("{0}", VIEW_NAMES[this.view] || LABELS.title)
      : "";
  }

  get busyText() {
    if (!this.busy) {
      return "";
    }
    const name = VIEW_NAMES[this.view] || LABELS.title;
    return (this.refreshing ? LABELS.updating : LABELS.loadingView).replace(
      "{0}",
      name
    );
  }

  /**
   * Selecting into the side panel would leave keyboard focus on the row it came from.
   * Hand it to the panel heading instead.
   */
  renderedCallback() {
    // Only move focus into the panel after an explicit selection. Doing it on a restored
    // selection (a remembered record on page load) stole focus the moment the page opened.
    const panelView = this.isPipelineView || this.isOverviewView;
    if (!panelView || !this.detail || !this._userSelected) {
      this.lastFocused = panelView ? this.lastFocused : null;
      return;
    }
    if (this.lastFocused === this.detail.id) {
      return;
    }
    this.lastFocused = this.detail.id;
    this._userSelected = false;
    const panel = this.template.querySelector("c-cockpit-record-detail");
    if (panel && panel.focusHeading) {
      panel.focusHeading();
    }
  }

  /**
   * Successes are dismissible and clear themselves; errors are sticky so a failed save is
   * never missed. The old single sticky "info" toast dressed errors and successes alike.
   */
  showToast(message, variant = "info") {
    const mode = variant === "error" ? "sticky" : "dismissible";
    // A toast event raised inside a modal does not reach the page's toast container; the
    // toast service shows above the dialog.
    if (this.inModal) {
      Toast.show({ label: message, variant, mode }, this);
      return;
    }
    this.dispatchEvent(
      new ShowToastEvent({
        message,
        variant,
        mode: variant === "error" ? "sticky" : "dismissible"
      })
    );
  }

  messageFor(error) {
    return error?.body?.message || error?.message || "Unknown error";
  }
}
