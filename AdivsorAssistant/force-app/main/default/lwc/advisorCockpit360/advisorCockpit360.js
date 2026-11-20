import { LightningElement, track, wire } from "lwc";
import { refreshApex } from "@salesforce/apex";
import { NavigationMixin } from "lightning/navigation";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getKpis from "@salesforce/apex/AdvisorCockpitService.getKpis";
import getBoard from "@salesforce/apex/AdvisorCockpitService.getBoard";
import getAdvisors from "@salesforce/apex/AdvisorCockpitService.getAdvisors";
import getUnifiedList from "@salesforce/apex/AdvisorCockpitService.getUnifiedList";
import getRecordDetail from "@salesforce/apex/AdvisorCockpitService.getRecordDetail";
import getWorkQueue from "@salesforce/apex/AdvisorCockpitService.getWorkQueue";
import logTouchpoint from "@salesforce/apex/AdvisorCockpitService.logTouchpoint";
import updateTask from "@salesforce/apex/AdvisorCockpitService.updateTask";

const SCOPE_MINE = "mine";
const SCOPE_TEAM = "team";
const VIEW_QUEUE = "queue";
const VIEW_BROWSE = "browse";
const VIEW_BOARD = "board";
const VIEW_HOUSEHOLD = "household360";
const VIEWS = [VIEW_QUEUE, VIEW_BROWSE, VIEW_HOUSEHOLD, VIEW_BOARD];
/**
 * The Households table was retired in favour of Household 360. A session that still
 * remembers it lands on its replacement, not silently back on the queue.
 */
const RETIRED_VIEWS = { table: VIEW_HOUSEHOLD };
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
    "Team scope reaches households through account teams on the household or on its members.",
  viewingPrefix: "Viewing",
  viewingSuffix: "— read with your own access, not theirs",
  backToMine: "Back to my book",
  logged: "Touchpoint logged. The queue and the contact clock are updated.",
  taskSaved: "Task updated.",
  popupBlocked:
    "Your browser blocked the new tab, so the record opened here instead."
};

const STORAGE = {
  scope: "advisorCockpit360.scope",
  view: "advisorCockpit360.view",
  advisor: "advisorCockpit360.advisor",
  focusType: "advisorCockpit360.focusType",
  focusId: "advisorCockpit360.focusId",
  householdId: "advisorCockpit360.householdId"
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
 * Container for the Advisor 360 Cockpit.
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
export default class AdvisorCockpit360 extends NavigationMixin(
  LightningElement
) {
  @track scope = SCOPE_MINE;
  @track view = VIEW_QUEUE;
  @track searchTerm = "";
  @track advisorId = "";
  @track focusType = "household";
  @track typeFilter = "";
  @track cohortFilter = "";
  @track pendingNav;
  @track activeGroup = "";
  @track saving = false;
  @track selectionReason;
  @track logOpen = false;
  @track taskEditOpen = false;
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
  /**
   * True while a scope/advisor/filter change or an explicit refresh is in flight. Each
   * list keeps its last data on screen, dimmed, rather than collapsing to a spinner and
   * shifting the layout. Cleared as soon as a wire settles.
   */
  @track refreshing = false;
  /**
   * The household open in the Household 360 view. Separate from `focusRecordId` on
   * purpose: that one drives the generic detail wire, and sharing it would fire a second,
   * heavier household read for a panel this view never shows.
   */
  @track householdId;
  /** What the log dialog writes against; set by whichever view asked for it. */
  @track logTarget;

  kpis;
  kpiError;

  board;
  boardError;

  advisors = [];
  canViewAny = false;
  currentUserName;

  focusList;
  focusListError;

  queue;
  queueError;

  household360List;
  household360ListError;

  detail;
  detailError;
  /** Distinguishes "nothing selected" from "selected, but it came back empty". */
  detailRequested = false;

  wiredKpiResult;
  wiredBoardResult;
  wiredFocusListResult;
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

  get boardLoading() {
    return !this.loaded(this.wiredBoardResult);
  }

  get focusListLoading() {
    return !this.loaded(this.wiredFocusListResult);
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

  /** Signals that a change is in flight so the lists dim rather than clearing. */
  markRefreshing() {
    this.refreshing = true;
  }

  connectedCallback() {
    const scope = readStored(STORAGE.scope);
    if (scope === SCOPE_MINE || scope === SCOPE_TEAM) {
      this.scope = scope;
    }
    const stored = readStored(STORAGE.view);
    const view = RETIRED_VIEWS[stored] || stored;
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
    if (householdId) {
      this.householdId = householdId;
    }
    this.want(this.view);
  }

  /** Open the gate for a view, so its wire can run. */
  want(view) {
    if (this.wanted[view]) {
      return;
    }
    this.wanted = { ...this.wanted, [view]: true };
    if (view === VIEW_HOUSEHOLD) {
      this.household360Wanted = true;
    }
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

  // Each list takes its scope through a gate rather than directly, so an unwanted view
  // never issues a query.
  get queueScope() {
    return this.wanted[VIEW_QUEUE] ? this.scope : undefined;
  }

  get browseScope() {
    return this.wanted[VIEW_BROWSE] ? this.scope : undefined;
  }

  get boardScope() {
    return this.wanted[VIEW_BOARD] ? this.scope : undefined;
  }

  /**
   * Gated on its own flag rather than the shared `wanted` map, so opening another view
   * does not re-evaluate this wire's config and re-issue its read.
   */
  get household360Scope() {
    return this.household360Wanted ? this.scope : undefined;
  }

  @wire(getAdvisors)
  wiredAdvisors({ data }) {
    if (data) {
      this.canViewAny = data.canViewAny;
      this.currentUserName = data.currentUserName;
      this.advisors = data.advisors || [];
      // A remembered advisor is dropped if the permission has since been removed, so a
      // stale session can never keep showing somebody else's book.
      if (!data.canViewAny && this.advisorId) {
        this.advisorId = "";
        writeStored(STORAGE.advisor, "");
      }
    }
  }

  @wire(getKpis, { scope: "$scope", advisorId: "$advisorId" })
  wiredKpis(result) {
    this.wiredKpiResult = result;
    if (result.data) {
      this.kpis = result.data;
      this.kpiError = undefined;
      this.refreshing = false;
    } else if (result.error) {
      this.kpis = undefined;
      this.kpiError = this.messageFor(result.error);
      this.refreshing = false;
    }
  }

  @wire(getBoard, { scope: "$boardScope", advisorId: "$advisorId" })
  wiredBoard(result) {
    this.wiredBoardResult = result;
    if (result.data) {
      this.board = result.data;
      this.boardError = undefined;
      this.refreshing = false;
    } else if (result.error) {
      this.board = undefined;
      this.boardError = this.messageFor(result.error);
      this.refreshing = false;
    }
  }

  @wire(getUnifiedList, {
    scope: "$browseScope",
    advisorId: "$advisorId",
    typeFilter: "$typeFilter",
    cohortFilter: "$cohortFilter",
    searchTerm: "$searchTerm"
  })
  wiredUnifiedList(result) {
    this.wiredFocusListResult = result;
    if (result.data) {
      this.focusList = result.data;
      this.focusListError = undefined;
      this.refreshing = false;
    } else if (result.error) {
      this.focusList = undefined;
      this.focusListError = this.messageFor(result.error);
      this.refreshing = false;
    }
  }

  @wire(getWorkQueue, { scope: "$queueScope", advisorId: "$advisorId" })
  wiredQueue(result) {
    this.wiredQueueResult = result;
    if (result.data) {
      this.queue = result.data;
      this.queueError = undefined;
      this.refreshing = false;
    } else if (result.error) {
      this.queue = undefined;
      this.queueError = this.messageFor(result.error);
      this.refreshing = false;
    }
  }

  /**
   * The Household 360 list — the one place households are listed now. Its own wire, without the shared cohort filter and search
   * term: the list filters itself client-side, instantly, and a cohort chosen on Follow up
   * should never silently hide households here.
   */
  @wire(getUnifiedList, {
    scope: "$household360Scope",
    advisorId: "$advisorId",
    typeFilter: "household",
    cohortFilter: "",
    searchTerm: ""
  })
  wiredHousehold360(result) {
    this.wiredHousehold360Result = result;
    if (result.data) {
      this.household360List = result.data;
      this.household360ListError = undefined;
      this.refreshing = false;
    } else if (result.error) {
      this.household360List = undefined;
      this.household360ListError = this.messageFor(result.error);
      this.refreshing = false;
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

  get isBrowseView() {
    return this.view === VIEW_BROWSE;
  }

  /**
   * The book-wide KPI strip goes to one quiet line where the screen already has a
   * headline: the queue states its own, and Household 360 is about one family, where
   * five book-level cards would compete with the household's own figures.
   */
  get kpiCompact() {
    return this.view === VIEW_QUEUE || this.view === VIEW_HOUSEHOLD;
  }

  get isHouseholdView() {
    return this.view === VIEW_HOUSEHOLD;
  }

  /**
   * The household on screen: the remembered or chosen one, otherwise the first in the
   * list. Opening on the top household rather than an empty right-hand side is what the
   * mockup shows, and the list is ordered so that one is the most in need of attention.
   */
  get activeHouseholdId() {
    if (this.householdId) {
      return this.householdId;
    }
    return this.household360List?.rows?.[0]?.id;
  }

  get household360SplitClass() {
    return `c360-split c360-split_hh${this.dimSuffix}`;
  }

  handleHouseholdSelect(event) {
    const id = event.detail?.id;
    if (!id) {
      return;
    }
    this.householdId = id;
    writeStored(STORAGE.householdId, id);
  }

  /** Log call from Household 360 writes against the household it was pressed on. */
  handleHouseholdLogRequest(event) {
    this.logTarget = event.detail;
    this.openLog();
  }

  /**
   * A write inside Household 360 (a stage, a close date, a ticked-off task) changes the
   * figures the lists and KPIs carry, so those are refreshed. The panel refreshes itself.
   */
  handleHouseholdDataChange() {
    this.refreshLists();
  }

  get logRecordId() {
    return this.logTarget ? this.logTarget.recordId : this.focusRecordId;
  }

  get logRecordLabel() {
    return this.logTarget ? this.logTarget.label : this.selectedLabel;
  }

  /** Household 360 sends the household and its members; the advisor picks one. */
  get logLinkOptions() {
    return this.logTarget?.links;
  }

  /**
   * The task behind the open edit dialog, flattened for the form. Read from typed fields
   * on the Apex detail (`d.task`), not from the display labels: looking up `byLabel.Status`
   * meant renaming a stat's English label silently blanked the form and sent `ownerId: ""`.
   */
  get editingTask() {
    const d = this.detail;
    if (!d || d.recordType !== "task") {
      return undefined;
    }
    const t = d.task || {};
    const notes = (d.sections || []).find((s) => s.key === "notes");
    return {
      id: d.id,
      name: d.name,
      status: t.status,
      dueDate: t.dueDate ? String(t.dueDate).substring(0, 10) : "",
      ownerId: t.ownerId || "",
      notes: notes && notes.rows.length ? notes.rows[0].title : ""
    };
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

  handleTaskEditRequest() {
    this.captureFocus();
    this.taskEditOpen = true;
  }

  handleTaskEditClose() {
    this.taskEditOpen = false;
    this.restoreFocus();
  }

  /** The second write. Saving should change what the queue says, so it refreshes. */
  handleSaveTask(event) {
    this.saving = true;
    updateTask(event.detail)
      .then(() => {
        this.taskEditOpen = false;
        this.showToast(LABELS.taskSaved, "success");
        const box = this.template.querySelector("c-cockpit-task-edit");
        if (box) {
          box.reset();
        }
        // A saved task changes more than the queue: Follow up, Households and the Board
        // all carry its contact clock, so every cached list is refreshed, not three.
        return this.refreshAll();
      })
      .catch((e) => {
        this.showToast(this.messageFor(e), "error");
      })
      .finally(() => {
        this.saving = false;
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
    const rows = this.focusList?.rows || [];
    const hit = rows.find((r) => r.id === this.focusRecordId);
    return hit ? hit.name : this.detail?.name;
  }

  get isTeamScope() {
    return this.scope === SCOPE_TEAM;
  }

  get isBoardView() {
    return this.view === VIEW_BOARD;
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
    this.scope = next;
    this.markRefreshing();
    writeStored(STORAGE.scope, next);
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
    writeStored(STORAGE.view, next);
  }

  /**
   * Open one household in Household 360, from wherever the advisor found it. A household
   * is read in its own workspace now, so every household route leads there.
   */
  openHousehold(id) {
    if (!id) {
      return;
    }
    this.householdId = id;
    writeStored(STORAGE.householdId, id);
    this.view = VIEW_HOUSEHOLD;
    this.want(VIEW_HOUSEHOLD);
    this.clearSelection();
    writeStored(STORAGE.view, VIEW_HOUSEHOLD);
  }

  /** "Open in Household 360" on a household's detail panel. */
  handleHouseholdOpen(event) {
    this.openHousehold(event.detail?.id);
  }

  /** Selecting anywhere — a list row or a board card — opens the workspace panel. */
  handleRecordSelect(event) {
    const { type, id, reason } = event.detail;
    this.selectionReason = reason;
    if (!FOCUS_TYPES.includes(type) || !id) {
      return;
    }
    // The board has no panel of its own, and a household has a whole workspace.
    if (this.view === VIEW_BOARD && type === "household") {
      this.openHousehold(id);
      return;
    }
    if (type !== this.focusType) {
      this.focusType = type;
      writeStored(STORAGE.focusType, type);
    }
    this.focusRecordId = id;
    this.detailRequested = true;
    // An explicit selection may move focus to the panel heading; a restore must not.
    this._userSelected = true;
    // The queue and browse views carry their own panel, so selecting stays put. Only the
    // board has nowhere to show a record.
    if (this.view === VIEW_BOARD) {
      this.view = VIEW_BROWSE;
      writeStored(STORAGE.view, VIEW_BROWSE);
    }
    writeStored(STORAGE.focusId, id);
  }

  /** The type chips filter the one list; they never clear the selected record. */
  handleTypeFilter(event) {
    this.typeFilter = event.detail.typeFilter || "";
    this.markRefreshing();
  }

  handleGroupFilter(event) {
    this.activeGroup = event.detail.group || "";
  }

  /**
   * The cockpit's one write. On success the queue and the detail are refreshed, because
   * logging a touchpoint is precisely the thing that should change what the queue says.
   */
  handleLogTouchpoint(event) {
    const { recordId, subject, note } = event.detail;
    this.saving = true;
    logTouchpoint({ recordId, subject, note })
      .then(() => {
        const box = this.template.querySelector("c-cockpit-quick-log");
        if (box) {
          box.reset();
        }
        this.showToast(LABELS.logged, "success");
        this.logOpen = false;
        this.logTarget = undefined;
        // Save & next: rather than closing the panel and reflowing the queue to full
        // width, advance to the next item in the same group so triage stays a loop.
        this.advanceAfterLog(recordId);
        return this.refreshAll();
      })
      .catch((e) => {
        this.showToast(this.messageFor(e), "error");
      })
      .finally(() => {
        this.saving = false;
      });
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

  /** Log from the detail panel: writes against the selected record. */
  handleLogRequest() {
    this.logTarget = undefined;
    this.openLog();
  }

  openLog() {
    this.captureFocus();
    this.logOpen = true;
  }

  handleLogClose() {
    this.logOpen = false;
    this.logTarget = undefined;
    this.restoreFocus();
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

  get browseSplitClass() {
    return `c360-split${this.dimSuffix}`;
  }

  get boardWrapClass() {
    return `c360-boardwrap${this.dimSuffix}`;
  }

  /** The queue runs full width until something is selected to look at. */
  get splitClass() {
    const base = this.focusRecordId
      ? "c360-split c360-split_wide"
      : "c360-split c360-split_single";
    return `${base}${this.dimSuffix}`;
  }

  get hasSelection() {
    return !!this.focusRecordId;
  }

  handleCohortFilter(event) {
    this.cohortFilter = event.detail.cohortFilter || "";
    this.markRefreshing();
  }

  // ── Navigation, funnelled through one confirmation ───────────────────────
  //
  // Nothing in the cockpit navigates directly. Children raise a request, this holds it
  // until the advisor chooses, so there is exactly one place that can lose their place.

  handleNavRequest(event) {
    this.captureFocus();
    this.pendingNav = event.detail;
    // Resolve the URL while the modal is open, so choosing "new tab" can call
    // window.open synchronously. Generating it inside the click handler's promise loses
    // the user-gesture token and the browser blocks the popup.
    this.pendingUrl = undefined;
    this[NavigationMixin.GenerateUrl](this.pageRefFor(event.detail))
      .then((url) => {
        this.pendingUrl = url;
      })
      .catch(() => {
        this.pendingUrl = undefined;
      });
  }

  get navPending() {
    return !!this.pendingNav;
  }

  get navLabel() {
    return this.pendingNav?.label;
  }

  handleNavChoice(event) {
    const choice = event.detail.choice;
    const nav = this.pendingNav;
    this.pendingNav = undefined;
    if (!nav || choice === "cancel") {
      // Cancelling leaves the advisor where they were, so focus returns to the opener.
      this.restoreFocus();
      return;
    }
    const ref = this.pageRefFor(nav);
    if (choice === "newtab" && this.pendingUrl) {
      const opened = window.open(this.pendingUrl, "_blank", "noopener");
      if (opened) {
        // The cockpit stays put, so focus returns to the control that was used.
        this.restoreFocus();
        return;
      }
      // Blocked, or the URL never resolved. Falling through to same-tab navigation is
      // better than a modal that closes and does nothing.
      this.showToast(LABELS.popupBlocked);
    }
    this[NavigationMixin.Navigate](ref);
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
    if (nav.intent === "newActivity") {
      // A Lead cannot be a WhatId, so a prospect prefills WhoId instead.
      const field = nav.recordType === "prospect" ? "WhoId" : "WhatId";
      return {
        type: "standard__objectPage",
        attributes: {
          objectApiName: nav.objectApiName,
          actionName: "new"
        },
        state: { defaultFieldValues: `${field}=${nav.recordId}` }
      };
    }
    return {
      type: "standard__recordPage",
      attributes: { recordId: nav.recordId, actionName: "view" }
    };
  }

  handleAdvisorChange(event) {
    this.advisorId = event.detail.advisorId || "";
    this.markRefreshing();
    writeStored(STORAGE.advisor, this.advisorId);
  }

  handleBackToMine() {
    this.advisorId = "";
    this.markRefreshing();
    writeStored(STORAGE.advisor, "");
  }

  handleSearchChange(event) {
    this.searchTerm = event.detail.term || "";
    this.markRefreshing();
    // Search only reaches the browse list, so typing anywhere else used to do nothing
    // visible. Rather than hide the box or wire a second search, typing takes you to
    // the view where searching means something — and clears any selection the same way
    // a view change does, so a task panel never sits beside the follow-up list.
    if (this.searchTerm && this.view !== VIEW_BROWSE) {
      this.view = VIEW_BROWSE;
      this.want(VIEW_BROWSE);
      this.clearSelection();
      writeStored(STORAGE.view, VIEW_BROWSE);
    }
  }

  /** Every cached list, the KPIs and the detail panel — not the Household 360 panel. */
  refreshLists() {
    return Promise.all(
      [
        this.wiredKpiResult,
        this.wiredBoardResult,
        this.wiredFocusListResult,
        this.wiredQueueResult,
        this.wiredHousehold360Result,
        this.wiredDetailResult
      ]
        .filter(Boolean)
        .map((r) => refreshApex(r))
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

  handleRefresh() {
    this.markRefreshing();
    this.refreshAll().finally(() => {
      this.refreshing = false;
    });
  }

  /**
   * Switching to focus unmounts the board, which would drop keyboard focus to <body>.
   * Hand it to the panel heading instead.
   */
  renderedCallback() {
    // Only move focus into the panel after an explicit selection. Doing it on a restored
    // selection (a remembered record on page load) stole focus the moment the page opened.
    if (!this.isBrowseView || !this.detail || !this._userSelected) {
      this.lastFocused = this.isBrowseView ? this.lastFocused : null;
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
