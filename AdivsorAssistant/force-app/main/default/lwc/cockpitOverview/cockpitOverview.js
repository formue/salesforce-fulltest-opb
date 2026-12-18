import { LightningElement, api } from "lwc";
import {
  contactHealth,
  contactKind,
  fmtCount,
  fmtMoney,
  fitColumnHeight,
  fmtRelativeDays,
  isModifiedClick,
  passesRecency,
  passesReview,
  RECENCY_OPTIONS,
  recordKind,
  REVIEW_OPTIONS,
  REVIEW_SOON_DAYS,
  reviewInfo,
  SORT_OPTIONS,
  sortRows,
  stageInfo,
  toneClass,
  watchScroller
} from "c/cockpitFormat";

const LABELS = {
  title: "Overview",
  headline: "Overview: {0} records in your book",
  sub: "Leads, households, accounts and opportunities side by side. Pick one to see more and act on it",
  segment: "Accounts by type",
  recency: "Accounts by last contact",
  review: "Accounts by annual review",
  sort: "Sort",
  searching: "Matches for “{0}”",
  sortBy: "Sort: {0}",
  back: "Back to overview",
  loading: "Loading your book",
  showMore: "Show {0} more",
  empty: "Nothing here",
  noMatch: "Nothing matches the search or filters",
  shownOf: "{0} of {1}",
  neverContacted: "Never contacted",
  capped: "Showing {0} of {1}",
  columnsLegend: "Columns to show",
  columnEmpty: "No {0} to show",
  columnLast: "At least one column stays on",
  columnToggle: "Show or hide {0}",
  allHidden: "Nothing to show in the columns you picked"
};

/** Which columns the advisor has switched off, kept across visits (a display choice). */
const HIDDEN_KEY = "advisorCockpit360.overviewHidden";
const readHidden = () => {
  try {
    const raw = window.localStorage?.getItem(HIDDEN_KEY);
    const keys = raw ? JSON.parse(raw) : [];
    return Array.isArray(keys) ? keys : [];
  } catch {
    return [];
  }
};
const writeHidden = (keys) => {
  try {
    window.localStorage?.setItem(HIDDEN_KEY, JSON.stringify(keys));
  } catch {
    /* ignore */
  }
};

/** Account.Type grouped as Apex reports it on each account row (`segment`). */
const SEGMENT_OPTIONS = [
  { value: "", label: "All account types" },
  { value: "customer", label: "Customers" },
  { value: "prospect", label: "Prospects" },
  { value: "other", label: "Other accounts" }
];

/** Review options as they read without the "Annual review" caption above them. */
const REVIEW_SHORT = {
  expired: "Review expired",
  d45: "Review due in 45 days",
  d60: "Review due in 60 days",
  d90: "Review due in 90 days",
  none: "Review not recorded"
};

/** How many rows a column draws at first, and how many each "Show more" adds. */
const PAGE = 30;

/**
 * Room kept between the bottom of the columns and the bottom of the visible area, in px:
 * the panel's own bottom padding and a small gap, so the cards end just above the edge.
 */
const BOTTOM_GAP = 24;
/** The shortest a column gets, in px (22rem): header plus about seven rows. */
const COLUMN_MIN = 352;
/** Measure again after the layout settles (the full-screen modal animates open). */
const SETTLE_MS = [400, 1500];
/** Below this width the columns stack, and each keeps the CSS height instead. */
const STACKED = "(max-width: 64em)";

/**
 * The four columns, each the cockpit's own record type colour, from lead to customer to
 * deal. Accounts holds Person and Business Accounts together; each row still carries its
 * own type's icon and colour. Households come from their own read (`households`), the
 * rest from the Overview's (`list`).
 */
const COLUMNS = [
  {
    key: "leads",
    title: "Leads",
    subtitle: "Open leads in your book",
    icon: "standard:lead",
    tone: "prospect",
    types: ["prospect"],
    total: (l) => l?.prospectCount
  },
  {
    key: "households",
    title: "Households",
    subtitle: "Families, with their members",
    icon: "standard:household",
    tone: "household",
    types: ["household"],
    source: "households",
    total: (l) => l?.householdCount
  },
  {
    key: "accounts",
    title: "Accounts",
    subtitle: "Person and Business Accounts",
    icon: "standard:account",
    tone: "person",
    types: ["person", "business"],
    total: (l) => {
      const persons = l?.personCount;
      const businesses = l?.businessCount;
      if (typeof persons !== "number" && typeof businesses !== "number") {
        return undefined;
      }
      return (persons || 0) + (businesses || 0);
    }
  },
  {
    key: "opportunities",
    title: "Opportunities",
    subtitle: "Open deals in your book",
    icon: "standard:opportunity",
    tone: "mandate",
    types: ["mandate"],
    total: (l) => l?.mandateCount
  }
];

const columnFor = (type) =>
  COLUMNS.find((c) => c.types.includes(type)) ||
  COLUMNS.find((c) => c.key === "accounts");

/** Lower case without accents, so "ase" finds "Åse". */
const fold = (text) =>
  (text || "")
    .toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/**
 * Overview: Leads, Households, Accounts and Opportunities as columns on one screen.
 *
 * Selecting a record keeps its column on the left third and opens the record in the
 * right two thirds — the container slots in its standard side panel, or for a household
 * the full Household 360 view, as `detail`. "Back to overview" returns to the columns.
 * Pure UI: it owns no data and raises every choice upward; its filters (last contact,
 * annual review, sort) work instantly over the loaded rows.
 */
export default class CockpitOverview extends LightningElement {
  /** Leads, accounts and opportunities from `getUnifiedList`, split into the columns. */
  @api list;
  /** True until the first result arrives; shows placeholder rows. */
  @api loading = false;
  /** A load error to show instead of the columns. */
  @api error;
  /** The record open beside its column; empty shows the three columns. */
  @api selectedId;
  /** The open record's cockpit type, so the column beside it follows it. */
  @api selectedType;
  /** Households from their own `getUnifiedList` read, for the Households column. */
  @api households;
  /** True until the households read has answered. */
  @api householdsLoading = false;
  /** A households load error, shown in that column only. */
  @api householdsError;
  /**
   * The control bar's search: applied on the server to leads, accounts and opportunities,
   * and here, by name, to households (their read is not searched, so it stays cached).
   */
  @api searchTerm = "";

  /** Accounts only: '' (all), customer, prospect or other. */
  segment = "";
  /** Accounts only: '' (all), nc3m, nc6m or nc12m. */
  recency = "";
  /** Accounts only: '', expired, d45, d60, d90 or none. */
  review = "";
  /** '', review, value or name; each column is sorted the same way. */
  sortBy = "";
  /** Rows drawn per column beyond the first page: { leads: 60 }. */
  shownBy = {};
  /** Column keys the advisor switched off with the buttons; all three show by default. */
  hiddenColumns = readHidden();
  /**
   * How tall a column may grow, in px: down to the bottom of the visible area. The columns
   * stretch to the tallest one, so they end level instead of leaving a ragged band of
   * empty space under the short ones. Undefined until measured, when the CSS cap applies.
   */
  columnHeight;
  // Measure again after a resize or a change of layout (three columns ↔ one record).
  _measure = true;
  _layoutKey;

  connectedCallback() {
    this._onResize = () => {
      this._measure = true;
      this.measureColumns();
    };
    window.addEventListener("resize", this._onResize);
  }

  disconnectedCallback() {
    window.removeEventListener("resize", this._onResize);
    (this._settleTimers || []).forEach((t) => window.clearTimeout(t));
    this._unwatch?.();
    this._unwatch = undefined;
  }

  renderedCallback() {
    const key = `${this.isFocused}|${this.showLoading}|${!!this.error}|${this.visibleColumns.length}|${!!this.households}`;
    if (key !== this._layoutKey) {
      this._layoutKey = key;
      this._measure = true;
      // Measure again once the layout has settled: in the full-screen modal the panel is
      // still sliding into place on the first render, and measuring then left the
      // columns short with empty space under them.
      (this._settleTimers || []).forEach((t) => window.clearTimeout(t));
      this._settleTimers = SETTLE_MS.map((ms) =>
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        window.setTimeout(() => {
          this._measure = true;
          this.measureColumns();
        }, ms)
      );
    }
    // The modal body resizing (it opens, or the window does) refits the columns.
    if (!this._unwatch) {
      this._unwatch = watchScroller(this.template.host, () => {
        this._measure = true;
        this.measureColumns();
      });
    }
    if (this._measure) {
      this.measureColumns();
    }
  }

  /**
   * Fit the columns to the visible area: with the panel scrolled to the top, they reach
   * just above the bottom of the modal body (or the window), so a long list uses the whole
   * screen instead of stopping short with empty space under it. Measured per layout, on
   * resize and once the layout has settled — not on every render, so the height never
   * chases the page as it scrolls.
   */
  measureColumns() {
    const col = this.template.querySelector(".c360-ov-col");
    const panel = this.template.querySelector(".c360-ovp");
    if (!col || !panel) {
      return;
    }
    this._measure = false;
    if (window.matchMedia?.(STACKED)?.matches) {
      this.columnHeight = undefined;
      return;
    }
    const next = fitColumnHeight(this.template.host, panel, col, {
      gap: BOTTOM_GAP,
      min: COLUMN_MIN
    });
    if (!next) {
      this.columnHeight = undefined;
      return;
    }
    if (Math.abs((this.columnHeight || 0) - next) > 4) {
      this.columnHeight = next;
    }
  }

  get labels() {
    return LABELS;
  }

  get isFocused() {
    return !!this.selectedId;
  }

  /** The grid shares its width between however many columns are showing: 1 to 4. */
  get layoutClass() {
    if (this.isFocused) {
      return "c360-ov c360-ov_focus";
    }
    return `c360-ov c360-ov_cols-${Math.max(this.visibleColumns.length, 1)}`;
  }

  /** The read a column draws from. */
  sourceFor(col) {
    return col.source === "households" ? this.households : this.list;
  }

  /** True while a column's own read has not answered yet. */
  columnLoading(col) {
    return col.source === "households"
      ? this.householdsLoading && !this.households
      : this.loading && !this.list;
  }

  /** A column's own load error; only Households has a read of its own to fail. */
  columnError(col) {
    return col.source === "households" ? this.householdsError || "" : "";
  }

  /** Every loaded row of a column's types, before filters. */
  inColumn(col) {
    return (this.sourceFor(col)?.rows || []).filter((r) =>
      col.types.includes(r.recordType)
    );
  }

  /**
   * One column's rows after the filters, sorted. The search is the server's for every
   * column but Households, whose read is not searched: they are matched by name here.
   */
  matching(col) {
    let rows = this.inColumn(col).filter((r) => this.keep(r));
    const term = fold(this.searchTerm).trim();
    if (term && col.source === "households") {
      rows = rows.filter((r) => fold(r.name).includes(term));
    }
    return sortRows(rows, this.sortBy);
  }

  /**
   * The columns on screen: switched on with the buttons, and with something in them. A
   * column the search or a filter has emptied steps aside rather than holding a third of
   * the screen to say "nothing here"; its button greys out to say why.
   */
  get visibleColumns() {
    return COLUMNS.filter(
      (c) =>
        !this.hiddenColumns.includes(c.key) &&
        (this.columnLoading(c) ||
          this.columnError(c) ||
          this.matching(c).length > 0)
    );
  }

  /** Switched on, but every one of them is empty: one message across the panel. */
  get allEmpty() {
    return (
      !this.isFocused &&
      !!this.list &&
      !this.householdsLoading &&
      !this.visibleColumns.length
    );
  }

  get allEmptyText() {
    return this.hasFilters ? LABELS.noMatch : LABELS.allHidden;
  }

  get allEmptyIllustration() {
    return this.hasFilters ? "search" : "nodata";
  }

  /**
   * Leads · Households · Accounts · Opportunities toggles. A button greys out (disabled) when its
   * column has no records right now; the last column showing cannot be switched off, so
   * the panel is never blank by choice.
   */
  get columnButtons() {
    const shown = this.visibleColumns.map((c) => c.key);
    return COLUMNS.map((c) => {
      const count = this.matching(c).length;
      const on = !this.hiddenColumns.includes(c.key);
      // Nothing to show once the Overview has answered: no rows, or no read for it.
      const empty =
        !!(this.list || this.households) &&
        !this.columnLoading(c) &&
        !this.columnError(c) &&
        count === 0;
      const last = on && shown.length === 1 && shown[0] === c.key;
      const name = c.title.toLowerCase();
      return {
        key: c.key,
        label: this.columnLoading(c)
          ? c.title
          : `${c.title} (${fmtCount(count)})`,
        icon: c.icon,
        pressed: on && !empty ? "true" : "false",
        disabled: empty || last,
        title: empty
          ? LABELS.columnEmpty.replace("{0}", name)
          : last
            ? LABELS.columnLast
            : LABELS.columnToggle.replace("{0}", name),
        cssClass: `slds-button c360-ovp__colbtn c360-tone_${c.tone}${
          on && !empty ? " c360-ovp__colbtn_on" : ""
        }`
      };
    });
  }

  handleColumnToggle(event) {
    const key = event.currentTarget.dataset.key;
    const hidden = this.hiddenColumns.includes(key)
      ? this.hiddenColumns.filter((k) => k !== key)
      : [...this.hiddenColumns, key];
    this.hiddenColumns = hidden;
    writeHidden(hidden);
  }

  get focusedColumn() {
    if (!this.isFocused) {
      return null;
    }
    const row = [
      ...(this.list?.rows || []),
      ...(this.households?.rows || [])
    ].find((r) => r.id === this.selectedId);
    return columnFor(this.selectedType || (row && row.recordType));
  }

  /**
   * Nothing has arrived yet: one skeleton across the panel. Once either read answers,
   * its columns draw and the others show their own placeholder rows until theirs does.
   */
  get showLoading() {
    return (
      this.loading && !this.list && this.householdsLoading && !this.households
    );
  }

  /** Like This week's greeting: the title with the count, once anything has loaded. */
  get headline() {
    const total = COLUMNS.map((c) => c.total(this.sourceFor(c))).reduce(
      (a, b) => a + (b || 0),
      0
    );
    return total
      ? LABELS.headline.replace("{0}", fmtCount(total))
      : LABELS.title;
  }

  get segmentOptions() {
    return SEGMENT_OPTIONS;
  }

  get recencyOptions() {
    return RECENCY_OPTIONS.map((o) => ({
      value: o.value,
      label: o.value ? o.label : "Any last contact"
    }));
  }

  /** With no caption above the box, each review option says it is about the review. */
  get reviewOptions() {
    return REVIEW_OPTIONS.map((o) => ({
      value: o.value,
      label: o.value ? REVIEW_SHORT[o.value] || o.label : o.label
    }));
  }

  get sortOptions() {
    return SORT_OPTIONS.map((o) => ({
      value: o.value,
      label: LABELS.sortBy.replace("{0}", o.label)
    }));
  }

  get searchText() {
    const term = (this.searchTerm || "").trim();
    return term ? LABELS.searching.replace("{0}", term) : "";
  }

  get hasFilters() {
    return !!(
      this.segment ||
      this.recency ||
      this.review ||
      (this.searchTerm || "").trim()
    );
  }

  handleSegment(event) {
    this.segment = event.detail.value || "";
    this.shownBy = {};
  }

  handleRecency(event) {
    this.recency = event.detail.value || "";
    this.shownBy = {};
  }

  handleReview(event) {
    this.review = event.detail.value || "";
    this.shownBy = {};
  }

  handleSort(event) {
    this.sortBy = event.detail.value || "";
  }

  /**
   * Last contact and annual review are about customers, so they narrow Households and
   * Accounts; account type is an Account field, so it narrows Accounts only.
   */
  keep(r) {
    const account = r.recordType === "person" || r.recordType === "business";
    const customer = account || r.recordType === "household";
    if (!customer) {
      return true;
    }
    if (account && this.segment && (r.segment || "other") !== this.segment) {
      return false;
    }
    return passesRecency(r, this.recency) && passesReview(r, this.review);
  }

  /** What the grey line and the badge say for one row, by type. */
  contactText(r) {
    if (r.recordType === "prospect" || r.recordType === "mandate") {
      return r.attentionLabel || fmtRelativeDays(r.attentionDays) || "";
    }
    if (r.attentionDays === null || r.attentionDays === undefined) {
      return LABELS.neverContacted;
    }
    const kind = contactKind(r.lastContactKind);
    const when = fmtRelativeDays(r.attentionDays);
    return kind ? `${kind.label} · ${when}` : when;
  }

  decorate(r) {
    const selected = r.id === this.selectedId;
    const variant = r.attentionVariant || "ok";
    const value = r.recordType === "mandate" ? r.amount : r.value;
    const text = this.contactText(r);
    return {
      ...r,
      key: r.id,
      kind: recordKind(r.recordType),
      health: contactHealth(variant),
      statusText: text,
      statusClass: `slds-badge slds-badge_lightest c360-ov-status c360-ov-status_${variant}`,
      valueText: fmtMoney(value),
      // A zero is no figure to scan for; the space stays blank rather than "0 kr".
      hasValue: typeof value === "number" && value !== 0,
      stage:
        r.recordType === "mandate"
          ? stageInfo(r.stage, r.probability, r.daysInStage)
          : null,
      // Accounts with a recorded annual review show when it is due; red once expired.
      review:
        typeof r.reviewDays === "number"
          ? {
              ...reviewInfo(r.reviewDays, r.reviewDate, r.reviewSource),
              cssClass: `slds-badge slds-badge_lightest c360-ov-review c360-ov-review_${
                r.reviewDays < 0
                  ? "expired"
                  : r.reviewDays <= REVIEW_SOON_DAYS
                    ? "soon"
                    : "ok"
              }`,
              iconVariant:
                r.reviewDays < 0
                  ? "error"
                  : r.reviewDays <= REVIEW_SOON_DAYS
                    ? "warning"
                    : undefined
            }
          : null,
      subText: r.subtitle || "",
      reason: text,
      ariaCurrent: selected ? "true" : "false",
      rowClass: `c360-ov-row ${toneClass(r.recordType)}${
        selected ? " c360-ov-row_selected" : ""
      }`
    };
  }

  buildColumn(col) {
    const inColumn = this.inColumn(col);
    const all = this.matching(col);
    const source = this.sourceFor(col);
    const loading = this.columnLoading(col);
    const error = this.columnError(col);
    // The open record always stays in view, even past the first page.
    let limit = this.shownBy[col.key] || PAGE;
    if (this.selectedId) {
      const at = all.findIndex((r) => r.id === this.selectedId);
      if (at >= limit) {
        limit = at + 1;
      }
    }
    const rows = all.slice(0, limit).map((r) => this.decorate(r));
    const total = col.total(source);
    const loaded = inColumn.length;
    const more = all.length - rows.length;
    const filtered = all.length !== loaded;
    const searching = !!(this.searchTerm || "").trim();
    return {
      key: col.key,
      title: col.title,
      subtitle: col.subtitle,
      icon: col.icon,
      headingId: `c360-ov-${col.key}`,
      cssClass: `slds-card c360-ov-col c360-tone_${col.tone}${
        this.columnHeight ? " c360-ov-col_fit" : ""
      }`,
      columnStyle: this.columnHeight
        ? `max-height:${this.columnHeight}px`
        : undefined,
      loading,
      error,
      // Filtered, the badge says how many are left of how many there are.
      count: loading
        ? "…"
        : filtered
          ? LABELS.shownOf
              .replace("{0}", fmtCount(all.length))
              .replace("{1}", fmtCount(loaded))
          : fmtCount(
              typeof total === "number" && !searching ? total : all.length
            ),
      rows,
      hasRows: !loading && !error && rows.length > 0,
      isEmpty: !loading && !error && rows.length === 0,
      emptyText: this.hasFilters ? LABELS.noMatch : LABELS.empty,
      emptyIllustration: this.hasFilters ? "search" : "nodata",
      hasMore: more > 0,
      moreLabel: LABELS.showMore.replace("{0}", Math.min(more, PAGE)),
      // The server caps each type; say so rather than let a full column look complete.
      cappedText:
        !searching && typeof total === "number" && total > loaded
          ? LABELS.capped
              .replace("{0}", fmtCount(loaded))
              .replace("{1}", fmtCount(total))
          : ""
    };
  }

  /** The columns switched on that have records, or the selected record's column alone. */
  get columns() {
    const cols = this.isFocused ? [this.focusedColumn] : this.visibleColumns;
    return cols.map((c) => this.buildColumn(c));
  }

  get focusedTitle() {
    return this.focusedColumn ? this.focusedColumn.title : "";
  }

  handleMore(event) {
    const key = event.currentTarget.dataset.key;
    this.shownBy = {
      ...this.shownBy,
      [key]: (this.shownBy[key] || PAGE) + PAGE
    };
  }

  handleSelect(event) {
    if (isModifiedClick(event)) {
      return;
    }
    event.preventDefault();
    const { id, type, reason } = event.currentTarget.dataset;
    this.dispatchEvent(
      new CustomEvent("recordselect", { detail: { id, type, reason } })
    );
  }

  handleBack() {
    this.dispatchEvent(new CustomEvent("back"));
  }
}
