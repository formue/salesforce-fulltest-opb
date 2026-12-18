import { LightningElement, api } from "lwc";
import { fmtCount } from "c/cockpitFormat";

const LABELS = {
  search: "Search",
  // Search lands on the Overview, whose columns hold every kind of record.
  searchPlaceholder:
    "Search households, people, companies, leads, opportunities…",
  bookLegend: "Whose records to show",
  bookMine: "My records",
  bookTeam: "My records + team",
  bookTeamOnly: "Team only",
  viewAs: "Viewing",
  viewQueue: "This week",
  viewPipeline: "Pipeline",
  viewOverview: "Overview",
  viewLegend: "Views",
  refresh: "Refresh",
  filters: "Filters",
  filtersCount: "Filters ({0})",
  role: "Team role",
  roleAll: "All roles",
  roleOption: "{0} ({1})",
  openInHeader: "Open records in",
  openNewTab: "A new tab",
  openHere: "This tab",
  openAsk: "Ask each time"
};

/** Menu values carry their kind, because the role list and the open setting share a menu. */
const ROLE_PREFIX = "role:";
const OPEN_PREFIX = "open:";

const VIEWS = [
  { label: LABELS.viewQueue, value: "queue" },
  { label: LABELS.viewOverview, value: "overview" },
  { label: LABELS.viewPipeline, value: "pipeline" }
];

/**
 * The cockpit's navigation and filters: the view tabs, search, view-as, whose book,
 * and a Filters menu. Pure UI: it owns no data and emits every change upward so the
 * container stays the single source of truth.
 */
export default class CockpitControlBar extends LightningElement {
  /** Whose book: `mine` or `team`. With `relationFilter` it sets the Book dropdown. */
  @api scope = "mine";
  /** The open tab: `queue`, `overview` or `pipeline`. */
  @api view = "queue";
  /** The search as last sent, so the box shows it after a re-render. */
  @api searchTerm = "";
  /** View-as choices from `getAdvisors`: [{ label, value, detail }]. */
  @api advisors;
  /** True while the View as roster is on its way; the picker says so. */
  @api advisorsLoading = false;
  /** The advisor being viewed; blank is the user's own book. */
  @api advisorId = "";
  /** Whether the user may view another advisor's book (department managers). */
  @api canViewAny = false;
  /** Within My team: `all`, `owner` or `team`. */
  @api relationFilter = "all";
  /**
   * How much sits behind each tab, keyed by view: `queue`, `overview`,
   * `pipeline`. A tab whose count is not known yet shows just its name — never "(0)",
   * which would claim an empty tab before anything has loaded.
   */
  @api tabCounts;
  /** Team roles the advisor holds, with counts: [{ value, count }]. */
  @api teamRoles;
  /** The role My team is narrowed to; blank for every role. */
  @api teamRole = "";
  /** How records open outside a console: `newtab`, `here`, or blank (ask). */
  @api openIn = "";

  get labels() {
    return LABELS;
  }

  // ── View tabs ──────────────────────────────────────────────────────────────

  get tabs() {
    const counts = this.tabCounts || {};
    return VIEWS.map((v) => {
      const n = counts[v.value];
      const hasCount = typeof n === "number" && !Number.isNaN(n);
      const selected = v.value === this.view;
      return {
        ...v,
        hasCount,
        countText: hasCount ? fmtCount(n) : "",
        selected,
        ariaSelected: selected ? "true" : "false",
        // Roving tabindex: Tab reaches the current view, the arrow keys move between views.
        tabindex: selected ? "0" : "-1",
        itemClass: selected
          ? "slds-tabs_default__item slds-is-active c360-tabs__item"
          : "slds-tabs_default__item c360-tabs__item"
      };
    });
  }

  handleTab(event) {
    const next = event.currentTarget.dataset.view;
    if (next && next !== this.view) {
      this.emit("viewchange", { view: next });
    }
  }

  /** Left/Right (and Home/End) move between tabs, as the ARIA tabs pattern expects. */
  handleTabKey(event) {
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(event.key)) {
      return;
    }
    event.preventDefault();
    const at = Math.max(
      0,
      VIEWS.findIndex((v) => v.value === this.view)
    );
    const last = VIEWS.length - 1;
    let next = at;
    if (event.key === "ArrowLeft") {
      next = at === 0 ? last : at - 1;
    } else if (event.key === "ArrowRight") {
      next = at === last ? 0 : at + 1;
    } else if (event.key === "Home") {
      next = 0;
    } else {
      next = last;
    }
    this.emit("viewchange", { view: VIEWS[next].value });
    // Focus follows the selection once the new tab has rendered as current.
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    requestAnimationFrame(() => {
      const btn = this.template.querySelector(
        `button[data-view="${VIEWS[next].value}"]`
      );
      if (btn) {
        btn.focus();
      }
    });
  }

  /**
   * Warm the likeliest next view (Overview) when the advisor reaches for the tabs, so
   * the switch is instant without a timer prefetching views that are never opened.
   */
  handleViewIntent() {
    this.emit("prefetch", { view: "overview" });
  }

  // ── Whose records ──────────────────────────────────────────────────────────

  get bookOptions() {
    return [
      { label: LABELS.bookMine, value: "mine" },
      { label: LABELS.bookTeam, value: "mineteam" },
      { label: LABELS.bookTeamOnly, value: "teamonly" }
    ];
  }

  /** My team narrowed to "I own" is the same book as Mine, so it reads as My records. */
  get bookValue() {
    if (this.scope !== "team" || this.relationFilter === "owner") {
      return "mine";
    }
    return this.relationFilter === "team" ? "teamonly" : "mineteam";
  }

  handleBook(event) {
    const book = event.detail.value;
    const next = {
      mine: { scope: "mine", relation: "all" },
      mineteam: { scope: "team", relation: "all" },
      teamonly: { scope: "team", relation: "team" }
    }[book];
    if (next && book !== this.bookValue) {
      this.emit("bookchange", next);
    }
  }

  // ── Filters menu ───────────────────────────────────────────────────────────

  get isTeamBook() {
    return this.bookValue !== "mine";
  }

  /** Team rows can be narrowed to one role. Only roles the advisor holds are offered. */
  get showRole() {
    return this.isTeamBook && (this.teamRoles || []).length > 0;
  }

  get roleItems() {
    const current = this.showRole ? this.teamRole || "" : "";
    return [{ label: LABELS.roleAll, value: "" }]
      .concat(
        (this.teamRoles || []).map((r) => ({
          label: LABELS.roleOption
            .replace("{0}", r.value)
            .replace("{1}", fmtCount(r.count)),
          value: r.value
        }))
      )
      .map((r) => ({
        label: r.label,
        key: `role-${r.value || "all"}`,
        value: ROLE_PREFIX + r.value,
        checked: r.value === current
      }));
  }

  get openInItems() {
    const current = this.openIn || "";
    return [
      { label: LABELS.openNewTab, value: "newtab" },
      { label: LABELS.openHere, value: "here" },
      { label: LABELS.openAsk, value: "" }
    ].map((i) => ({
      label: i.label,
      key: `open-${i.value || "ask"}`,
      value: OPEN_PREFIX + i.value,
      checked: i.value === current
    }));
  }

  /** "Filters (1)" while a role narrows the list, so a narrowed book never goes unnoticed. */
  get filtersLabel() {
    return this.showRole && this.teamRole
      ? LABELS.filtersCount.replace("{0}", "1")
      : LABELS.filters;
  }

  handleFilterMenu(event) {
    const value = event.detail.value || "";
    if (value.startsWith(ROLE_PREFIX)) {
      this.emit("rolechange", { role: value.slice(ROLE_PREFIX.length) });
    } else if (value.startsWith(OPEN_PREFIX)) {
      this.emit("openinchange", { value: value.slice(OPEN_PREFIX.length) });
    }
  }

  // ── Search, view-as, refresh ───────────────────────────────────────────────

  emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  handleSearch(event) {
    const term = event.target.value;
    // Search hits the server. On the largest book an unthrottled keystroke costs seconds
    // of Apex, so a typed name must be one request, not ten.
    clearTimeout(this.searchTimer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this.searchTimer = setTimeout(() => {
      this.emit("searchchange", { term });
    }, 350);
  }

  disconnectedCallback() {
    clearTimeout(this.searchTimer);
  }

  handleAdvisor(event) {
    this.emit("advisorchange", { advisorId: event.detail.value });
  }

  /** Pointer or focus reached the View as picker: ask for its roster, once. */
  handleAdvisorsIntent() {
    if (this._advisorsAsked) {
      return;
    }
    this._advisorsAsked = true;
    this.emit("advisorsneeded", {});
  }

  /** The Filters menu opened: its Role list is about to be shown. */
  handleFiltersOpen() {
    this.emit("rolesneeded", {});
  }

  handleRefresh() {
    this.emit("refresh", {});
  }
}
