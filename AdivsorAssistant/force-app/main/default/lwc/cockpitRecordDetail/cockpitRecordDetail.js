import { LightningElement, api } from "lwc";
import getSectionRows from "@salesforce/apex/AdvisorCockpitService.getSectionRows";
import { fmtByKind, recordKind, toneClass, DASH } from "c/cockpitFormat";

const LABELS = {
  loading: "Loading record",
  loaded: "Loaded {0}",
  gone: "That record is no longer available",
  goneHelp:
    "It may have been deleted, or you may no longer have access to it. Pick another record from the list.",
  empty: "Select a record from the list",
  emptyHelp: "Its details will appear here.",
  open: "Open in Salesforce",
  newTask: "New task",
  newEvent: "New event",
  nudge: "AI assessment",
  error: "The record could not be loaded",
  showMore: "Show {0} more",
  showAll: "Show all {0}",
  showLess: "Show less",
  loadingMore: "Loading…",
  nothingRecorded: "Nothing recorded",
  reason: "In your queue because",
  openRecord: "Open record",
  logTouchpoint: "Log touchpoint",
  updateTask: "Edit task",
  openHousehold360: "Open household"
};

/** Rows visible before a panel is expanded. */
const COLLAPSED_ROWS = 4;

/** Sections where the server genuinely holds more than the summary returns. */
const DEEP_DIVE = new Set(["assets", "tasks"]);

const STATUS_LABEL = {
  ok: "Recently contacted",
  overdue: "Overdue",
  critical: "Long overdue",
  never: "Never contacted",
  stage: ""
};

/**
 * The right-hand panel of the focus view.
 *
 * The header branches per record type because the three genuinely differ; the sections
 * share one renderer because they genuinely do not. Values arrive raw with a `kind` and
 * are formatted here, which keeps the Apex free of presentation.
 */
export default class CockpitRecordDetail extends LightningElement {
  _detail;

  @api
  get detail() {
    return this._detail;
  }
  /**
   * When the focused record changes, the deep-dive rows, expand state and any deep-dive
   * error from the previous record must not carry over — otherwise selecting household B
   * after a "Show all" on household A shows A's rows under B. Refreshing the same record
   * (same id) keeps the expanded panels where they were.
   */
  set detail(value) {
    if (value?.id !== this._detail?.id) {
      this.deepRows = {};
      this.expanded = new Set();
      this.loadingSection = undefined;
      this.deepErrorKey = undefined;
      this.deepErrorMessage = undefined;
    }
    this._detail = value;
  }

  /** True while the selected record loads. */
  @api loading = false;
  /** A load error to show instead of the record. */
  @api error;
  /** True once a record has been requested, so "no record" and "gone" read differently. */
  @api requested = false;
  /** Why this record came up, carried from the queue so the context survives the click. */
  @api reason;
  /** In My team: `owner` or `team`, from the selected row. */
  @api relation;
  /** "Owner", or "Team · Advisor". */
  @api relationLabel;
  /** Whose relation the header badge states: "You" or the advisor viewed as. */
  @api relationPrefix;

  expanded = new Set();
  /** sectionKey -> rows fetched by the deep dive, replacing the summary's few. */
  deepRows = {};
  loadingSection;
  /** The section whose deep dive failed, and its message, shown inline in that panel. */
  deepErrorKey;
  deepErrorMessage;

  get labels() {
    return LABELS;
  }

  /** The one thing worth announcing on selection: which record is now on screen. */
  get announcement() {
    return this.hasDetail ? LABELS.loaded.replace("{0}", this.detail.name) : "";
  }

  get hasDetail() {
    return !this.loading && !this.error && !!this.detail;
  }

  /** Requested a record and got nothing back — deleted, or no longer visible. */
  get isGone() {
    return !this.loading && !this.error && !this.detail && this.requested;
  }

  get isIdle() {
    return !this.loading && !this.error && !this.detail && !this.requested;
  }

  get isHousehold() {
    return this.detail?.recordType === "household";
  }

  get isProspect() {
    return this.detail?.recordType === "prospect";
  }

  get isMandate() {
    return this.detail?.recordType === "mandate";
  }

  get isTask() {
    return this.detail?.recordType === "task";
  }

  /** A task is finished or rescheduled; it is not something you log a call against. */
  get canLog() {
    return !!this.detail && !this.isTask;
  }

  handleTaskEdit() {
    this.dispatchEvent(new CustomEvent("taskeditrequest"));
  }

  /**
   * The panel takes the selected record's colour (an opportunity is green here as in
   * every tab). Before anything loads it is the household blue, the cockpit's default.
   */
  get rootClass() {
    return `c360-detail ${toneClass(this.detail?.recordType)}`;
  }

  /** The record's standard Salesforce icon, the same one its list row shows. */
  get kind() {
    return recordKind(this.detail?.recordType);
  }

  get statusClass() {
    return `slds-badge c360-chip c360-chip_${this.detail?.statusVariant || "stage"}`;
  }

  /** The variant is a style token; it must never be shown to a user as a label. */
  get statusLabel() {
    const v = this.detail?.statusVariant;
    return STATUS_LABEL[v] === undefined ? v : STATUS_LABEL[v];
  }

  get hasStatus() {
    return !!this.statusLabel;
  }

  get stats() {
    return (this.detail?.stats || []).map((s, i) => ({
      ...s,
      key: `${s.label}-${i}`,
      display: fmtByKind(s.value, s.kind),
      hasHelp: !!s.help
    }));
  }

  get chips() {
    return (this.detail?.chips || []).map((c, i) => ({
      ...c,
      key: `${c.label}-${i}`,
      cssClass: `slds-badge c360-chip c360-chip_${c.variant || "stage"}`
    }));
  }

  get stages() {
    return (this.detail?.stages || []).map((s, i) => ({
      ...s,
      key: `${s.label}-${i}`,
      cssClass: s.current
        ? "c360-step c360-step_current"
        : s.done
          ? "c360-step c360-step_done"
          : "c360-step"
    }));
  }

  get hasStages() {
    return (this.detail?.stages || []).length > 0;
  }

  get hasNudge() {
    return !!this.detail?.nudge?.body;
  }

  /**
   * One line that says what this record is, above the numbers. Composed here rather
   * than in Apex so money and dates stay formatted client-side.
   */
  get summary() {
    if (!this.detail) {
      return "";
    }
    const parts = [];
    const byLabel = {};
    (this.detail.stats || []).forEach((st) => {
      byLabel[st.label] = st;
    });

    const days = byLabel["Days since contact"];
    if (days) {
      parts.push(
        days.value === null || days.value === undefined
          ? "Never contacted"
          : `Last contact ${days.value} days ago${days.help ? ` (${days.help})` : ""}`
      );
    }
    const sections = this.detail.sections || [];
    const count = (key) => sections.find((s) => s.key === key)?.total || 0;

    const members = count("members");
    if (members) {
      parts.push(`${members} ${members === 1 ? "member row" : "member rows"}`);
    }
    const assets = byLabel["Total assets"];
    if (assets && assets.value) {
      parts.push(fmtByKind(assets.value, "money"));
    }
    const mandates = count("mandates");
    parts.push(
      mandates
        ? `${mandates} open ${mandates === 1 ? "opportunity" : "opportunities"}`
        : "no open opportunities"
    );
    const tasks = count("tasks");
    if (tasks) {
      parts.push(`${tasks} open ${tasks === 1 ? "task" : "tasks"}`);
    }
    return parts.join(" · ");
  }

  get hasReason() {
    return !!this.reason;
  }

  /** Sections with nothing in them, named once instead of taking a panel each. */
  get emptySummary() {
    const empty = (this.detail?.sections || [])
      .filter((s) => !s.rows || s.rows.length === 0)
      .map((s) => s.title.toLowerCase());
    return empty.length
      ? `${LABELS.nothingRecorded}: ${empty.join(" · ")}`
      : "";
  }

  get sections() {
    return (this.detail?.sections || [])
      .filter((sec) => sec.rows && sec.rows.length > 0)
      .map((sec) => {
        // Keyed by record and section key, not by index: the list is filtered so an
        // index would shift, and without the record id a panel expanded on one
        // household stayed expanded on the next.
        const key = `${this.detail?.id}-${sec.key}`;
        const fetched = this.deepRows[sec.key];
        const all = fetched || sec.rows || [];
        const isOpen = this.expanded.has(key);
        const rows = isOpen ? all : all.slice(0, COLLAPSED_ROWS);
        const hidden = all.length - rows.length;
        // "Show all" only appears when there is genuinely more on the server than the
        // summary returned, so it can never fetch a smaller set than is already shown.
        const canDeepDive =
          !fetched && DEEP_DIVE.has(sec.key) && (sec.total || 0) > all.length;
        return {
          ...sec,
          key,
          // The raw section key (not the record-scoped composite) is what the deep dive
          // sends to Apex and stores rows under, so storage and lookup use one key.
          sectionKey: sec.key,
          isEmpty: all.length === 0,
          canExpand: all.length > COLLAPSED_ROWS,
          isOpen,
          toggleLabel: isOpen
            ? LABELS.showLess
            : LABELS.showMore.replace("{0}", String(hidden)),
          canDeepDive,
          deepLabel: LABELS.showAll.replace("{0}", String(sec.total)),
          isLoadingMore: this.loadingSection === sec.key,
          deepError: this.deepErrorKey === sec.key ? this.deepErrorMessage : "",
          rows: rows.map((r, ri) => ({
            ...r,
            key: r.id || `${key}-${ri}`,
            hasLink: !!r.url,
            hasChip: !!r.chipLabel,
            chipClass: `slds-badge c360-chip c360-chip_${r.chipVariant || "stage"}`,
            cells: (r.cells || []).map((c, ci) => ({
              ...c,
              key: `${key}-${ri}-${ci}`,
              display: fmtByKind(c.value, c.kind)
            }))
          }))
        };
      });
  }

  get dash() {
    return DASH;
  }

  /**
   * Every action is a request, not a navigation. The container opens new tasks and events
   * as a dialog over the cockpit, and owns the one confirmation for leaving it.
   */
  request(intent, objectApiName) {
    this.dispatchEvent(
      new CustomEvent("navrequest", {
        detail: {
          intent,
          objectApiName,
          recordId: this.detail.id,
          recordType: this.detail.recordType,
          label: this.detail.name
        }
      })
    );
  }

  handleOpen() {
    this.request("record");
  }

  handleLog() {
    this.dispatchEvent(new CustomEvent("logrequest"));
  }

  handleNewTask() {
    this.request("newActivity", "Task");
  }

  handleNewEvent() {
    this.request("newActivity", "Event");
  }

  /**
   * A household is best read in its own workspace, so the panel offers the way there
   * rather than repeating a cut-down copy of it. Stays inside the cockpit — no guard.
   */
  handleOpenHousehold360() {
    this.dispatchEvent(
      new CustomEvent("householdopen", { detail: { id: this.detail.id } })
    );
  }

  handleRowOpen(event) {
    const { id, label } = event.currentTarget.dataset;
    this.dispatchEvent(
      new CustomEvent("navrequest", {
        detail: { intent: "record", recordId: id, label }
      })
    );
  }

  /** Fetch everything behind one panel, not just what the summary happened to return. */
  handleDeepDive(event) {
    const key = event.currentTarget.dataset.key;
    this.loadingSection = key;
    this.deepErrorKey = undefined;
    this.deepErrorMessage = undefined;
    getSectionRows({
      recordType: this.detail.recordType,
      recordId: this.detail.id,
      sectionKey: key,
      offset: 0,
      pageSize: 50
    })
      .then((sec) => {
        if (sec && sec.rows) {
          this.deepRows = { ...this.deepRows, [key]: sec.rows };
          this.expanded = new Set(this.expanded).add(
            `${this.detail.id}-${key}`
          );
        }
      })
      .catch((e) => {
        // A silent failure left the button looking as if it had worked; say so in place.
        this.deepErrorKey = key;
        this.deepErrorMessage = e?.body?.message || e?.message || LABELS.error;
      })
      .finally(() => {
        this.loadingSection = undefined;
      });
  }

  /** Panels show a few rows; the rest are one click away rather than a second call. */
  handleToggleSection(event) {
    const key = event.currentTarget.dataset.key;
    const next = new Set(this.expanded);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    this.expanded = next;
  }

  /** Called by the parent after switching records so the panel announces itself. */
  @api
  focusHeading() {
    const heading = this.template.querySelector(".c360-detail__name");
    if (heading) {
      heading.focus();
    }
  }
}
