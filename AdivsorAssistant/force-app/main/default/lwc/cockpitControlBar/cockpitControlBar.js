import { LightningElement, api } from "lwc";

const LABELS = {
  search: "Search",
  // Search lands on Follow up, which lists people, companies, leads and opportunities —
  // not households, which have their own filter inside Household 360.
  searchPlaceholder: "Search people, companies, leads, opportunities…",
  scopeLegend: "Whose records to show",
  mine: "Mine",
  team: "My team",
  viewAs: "Viewing",
  viewAsMe: "My own book",
  viewAsHint: "Shows another advisor's book using your access — not Login As",
  viewQueue: "This week",
  viewBoard: "Board",
  viewHousehold: "Household 360",
  viewFocus: "Follow up",
  viewLegend: "Layout",
  refresh: "Refresh"
};

/**
 * Search, scope, view-as, layout toggle and quick filters. Pure UI: it owns no data and
 * emits every change upward so the container stays the single source of truth.
 */
export default class CockpitControlBar extends LightningElement {
  @api scope = "mine";
  @api view = "board";
  @api searchTerm = "";
  @api advisors;
  @api advisorId = "";
  @api canViewAny = false;

  get labels() {
    return LABELS;
  }

  get scopeOptions() {
    return [
      { label: LABELS.mine, value: "mine" },
      { label: LABELS.team, value: "team" }
    ];
  }

  get viewOptions() {
    return [
      { label: LABELS.viewQueue, value: "queue" },
      { label: LABELS.viewFocus, value: "browse" },
      { label: LABELS.viewHousehold, value: "household360" },
      { label: LABELS.viewBoard, value: "board" }
    ];
  }

  get advisorOptions() {
    const base = [{ label: LABELS.viewAsMe, value: "" }];
    return base.concat(
      (this.advisors || []).map((a) => ({
        label: a.detail ? `${a.label} · ${a.detail}` : a.label,
        value: a.value
      }))
    );
  }

  emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  handleSearch(event) {
    const term = event.target.value;
    // Search now hits the server. On the largest book an unthrottled keystroke costs
    // seconds of Apex, so a typed name must be one request, not ten.
    clearTimeout(this.searchTimer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this.searchTimer = setTimeout(() => {
      this.emit("searchchange", { term });
    }, 350);
  }

  disconnectedCallback() {
    clearTimeout(this.searchTimer);
  }

  handleScope(event) {
    this.emit("scopechange", { scope: event.detail.value });
  }

  handleView(event) {
    this.emit("viewchange", { view: event.detail.value });
  }

  /**
   * Warm the likeliest next view (Follow up) when the advisor reaches for the toggle, so
   * the switch is instant without a timer prefetching views that are never opened.
   */
  handleViewIntent() {
    this.emit("prefetch", { view: "browse" });
  }

  handleAdvisor(event) {
    this.emit("advisorchange", { advisorId: event.detail.value });
  }

  handleRefresh() {
    this.emit("refresh", {});
  }
}
