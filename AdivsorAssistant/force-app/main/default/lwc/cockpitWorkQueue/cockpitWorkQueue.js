import { LightningElement, api } from "lwc";
import {
  birthdayText,
  contactHealth,
  fitColumnHeight,
  fmtMoney,
  fmtRelativeDays,
  fmtRelativeDue,
  foldState,
  isModifiedClick,
  readCollapsed,
  recordKind,
  toneClass,
  watchScroller,
  writeCollapsed
} from "c/cockpitFormat";

/** Folded sections of This week, kept across sessions. */
const COLLAPSE_KEY = "c360.queue.collapsed";
const BIRTHDAYS_KEY = "birthdays";
/**
 * The birthday card's value in the group dropdown. Not a queue group title, so it can
 * never collide with one the server sends.
 */
const BIRTHDAYS_GROUP = "__birthdays";

/** The two ways to lay This week out: one column per kind of work, or stacked cards. */
const LAYOUT_COLUMNS = "columns";
const LAYOUT_LIST = "list";

/** Which columns the advisor switched off, kept across visits (a display choice). */
const HIDDEN_KEY = "advisorCockpit360.queueHidden";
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

/** Short names for the column buttons; the column header keeps the full title. */
const SHORT_TITLES = {
  Opportunities: "Opportunities",
  "Customers you have never spoken to": "Never contacted",
  "Annual reviews due": "Annual reviews",
  "Leads going cold": "Leads going cold",
  "Tasks past their due date": "Tasks past due"
};

/** Columns fit the visible area (see cockpitFormat.fitColumnHeight). */
const COLUMN_GAP = 24;
const COLUMN_MIN = 352;
const SETTLE_MS = [400, 1500];
/** Below this width the columns stack, and each keeps the CSS height instead. */
const STACKED = "(max-width: 48em)";
/** The narrowest a column gets before the row scrolls sideways (15rem, no sizing hook). */
const COLUMN_WIDTH = "15rem";

const LABELS = {
  greeting: "{0} things need you this week",
  greetingNamed: "{0}, {1}: {2} things need you this week",
  morning: "Good morning",
  afternoon: "Good afternoon",
  evening: "Good evening",
  progress: "Logged this week",
  progressOf: "{0} of {1} dealt with",
  sub: "Leads, households and opportunities ranked by money at risk, in one queue",
  loading: "Loading your week",
  error: "The queue could not be loaded",
  clear: "Nothing needs you this week",
  clearHelp:
    "No opportunities past close, no uncontacted households, no overdue tasks in this scope.",
  open: "Open",
  all: "All kinds of work",
  groupLegend: "Kind of work",
  owned: "{0} owned",
  team: "{0} on a team",
  birthdays: "Birthdays — next 4 weeks",
  birthdaySubtitle:
    "Person Accounts you own or are on the team of, soonest first",
  noBirthdays: "No birthdays in the next four weeks",
  placeholders:
    "{0} birthdates on 1 January are left out: in this org that date is a placeholder for an unknown day.",
  birthdayReason: "Birthday {0}",
  layoutLegend: "Layout",
  layoutColumns: "Columns",
  layoutList: "List",
  layoutColumnsHelp: "One column per kind of work, side by side",
  layoutListHelp: "The kinds of work stacked under each other",
  columnsLegend: "Columns to show",
  columnEmpty: "Nothing in {0} right now",
  columnLast: "At least one column stays on",
  columnToggle: "Show or hide {0}",
  allHidden: "Nothing to show in the columns you picked",
  back: "Back to all columns"
};

/**
 * Why each kind of item is in the queue, as the same status badge the lists use: a deal
 * past close and an overdue task are urgent, a never-contacted household is "never", a
 * lead going cold is ageing.
 */
const STATUS_BY_TYPE = {
  mandate: "critical",
  household: "never",
  prospect: "overdue",
  task: "critical"
};

/**
 * A finite week's work, grouped by why each item is here.
 *
 * The ranked list answers "who is most neglected" — in this org that is everyone, so it
 * never becomes something a person can finish. This answers "what do I do now".
 */
export default class CockpitWorkQueue extends LightningElement {
  /** The week's groups and items from `getWorkQueue`. */
  @api queue;
  /** True until the first result arrives; shows placeholder rows. */
  @api loading = false;
  /** A load error to show instead of the queue. */
  @api error;
  /** The item open in the side panel, marked in its group. */
  @api selectedId;
  /** The group the queue is narrowed to, by title; blank shows all. */
  @api activeGroup = "";
  /** Whose week this is, so the queue greets a person rather than a role. */
  @api advisorName;
  /**
   * `columns` (one column per kind of work, with buttons to show or hide each) or `list`
   * (the cards stacked, with the dropdown). The container owns it, because in columns a
   * selected record opens beside its column inside this panel (the `detail` slot), and
   * in the list it opens beside the whole queue.
   */
  @api layout = LAYOUT_LIST;
  /** Upcoming birthdays (getBirthdays), shown as their own card under the work. */
  @api birthdays;
  /** True while the birthday list loads. */
  @api birthdaysLoading = false;
  /** A load error for the birthday card only; the queue still shows. */
  @api birthdaysError;

  /** Sections the advisor folded away: { "Opportunities": true, birthdays: true }. */
  collapsed = readCollapsed(COLLAPSE_KEY);
  /** Column keys switched off with the buttons, in the columns layout. */
  hiddenSections = readHidden();
  /** How tall a column may grow, in px; undefined until measured (then the CSS cap). */
  columnHeight;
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
    if (!this.isColumns) {
      return;
    }
    const key = `${this.isFocused}|${this.loading}|${this.columns.length}|${!!this.birthdays}`;
    if (key !== this._layoutKey) {
      this._layoutKey = key;
      this._measure = true;
      (this._settleTimers || []).forEach((t) => window.clearTimeout(t));
      this._settleTimers = SETTLE_MS.map((ms) =>
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        window.setTimeout(() => {
          this._measure = true;
          this.measureColumns();
        }, ms)
      );
    }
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

  /** Fit the columns to the visible area, as the Overview does. */
  measureColumns() {
    const col = this.template.querySelector(".c360-qcol");
    const panel = this.template.querySelector(".c360-queue");
    if (!col || !panel) {
      return;
    }
    this._measure = false;
    if (window.matchMedia?.(STACKED)?.matches) {
      this.columnHeight = undefined;
      return;
    }
    const next = fitColumnHeight(this.template.host, panel, col, {
      gap: COLUMN_GAP,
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

  get isColumns() {
    return this.layout === LAYOUT_COLUMNS;
  }

  get isList() {
    return !this.isColumns;
  }

  /** In columns, a selected record opens beside its column, inside this panel. */
  get isFocused() {
    return this.isColumns && !!this.selectedId;
  }

  get layoutButtons() {
    return [
      {
        value: LAYOUT_COLUMNS,
        label: LABELS.layoutColumns,
        icon: "utility:columns",
        title: LABELS.layoutColumnsHelp
      },
      {
        value: LAYOUT_LIST,
        label: LABELS.layoutList,
        icon: "utility:rows",
        title: LABELS.layoutListHelp
      }
    ].map((b) => {
      const on = (b.value === LAYOUT_COLUMNS) === this.isColumns;
      return {
        ...b,
        pressed: on ? "true" : "false",
        cssClass: `slds-button c360-qlayout__btn${on ? " c360-qlayout__btn_on" : ""}`
      };
    });
  }

  handleLayout(event) {
    const layout = event.currentTarget.dataset.value;
    if (!layout || layout === this.layout) {
      return;
    }
    this.dispatchEvent(new CustomEvent("layoutchange", { detail: { layout } }));
  }

  get birthdaysFold() {
    return foldState(this.collapsed, BIRTHDAYS_KEY);
  }

  get birthdaysClass() {
    return this.birthdaysFold.open
      ? "c360-qgroup c360-tone_person c360-bdays"
      : "c360-qgroup c360-qgroup_closed c360-tone_person c360-bdays";
  }

  /** Fold or unfold one section; the choice is remembered for next time. */
  handleToggle(event) {
    const key = event.currentTarget.dataset.key;
    if (!key) {
      return;
    }
    this.collapsed = { ...this.collapsed, [key]: !this.collapsed[key] };
    writeCollapsed(COLLAPSE_KEY, this.collapsed);
  }

  /** Shown with every group, or alone when picked in the dropdown; hidden for another group. */
  get showBirthdays() {
    const picked = !this.activeGroup || this.activeGroup === BIRTHDAYS_GROUP;
    return picked && (!!this.birthdays || !!this.birthdaysError);
  }

  /** The list layout's birthday card, under the work; the columns draw their own. */
  get showBirthdaysCard() {
    return this.isList && this.showBirthdays;
  }

  get birthdayRows() {
    return (this.birthdays?.rows || []).map((b) => {
      const text = birthdayText(b.inDays, b.turningAge, b.nextBirthday);
      const selected = b.id === this.selectedId;
      return {
        ...b,
        text,
        reason: LABELS.birthdayReason.replace("{0}", text),
        // A round birthday (50, 60, 70 …) is worth more than a message.
        badgeClass: `slds-badge ${
          b.roundAge
            ? "c360-bday c360-bday_round"
            : "slds-badge_lightest c360-bday"
        }`,
        ariaCurrent: selected ? "true" : "false",
        cssClass: selected ? "c360-qitem c360-qitem_selected" : "c360-qitem",
        // The shape the columns layout shares with the work items.
        key: b.id,
        recordType: "person",
        title: b.name,
        kind: recordKind("person"),
        url: `/${b.id}`,
        reasonText: LABELS.birthdayReason.replace("{0}", text),
        subText: b.householdName || "",
        hasValue: false,
        hasActions: true,
        hasOpen: false,
        showType: false,
        badgeTitle: text,
        badgeIcon: "utility:dayview",
        badgeVariant: undefined,
        badgeText: text
      };
    });
  }

  get hasBirthdayRows() {
    return this.birthdayRows.length > 0;
  }

  get birthdayCount() {
    return String(this.birthdayRows.length);
  }

  get birthdaySubtitle() {
    return LABELS.birthdaySubtitle;
  }

  get placeholderText() {
    const n = this.birthdays?.placeholderCount || 0;
    return n ? LABELS.placeholders.replace("{0}", n) : "";
  }

  get labels() {
    return LABELS;
  }

  get headline() {
    const total = String(this.queue?.total ?? 0);
    const first = (this.advisorName || "").trim().split(/\s+/)[0];
    if (!first) {
      return LABELS.greeting.replace("{0}", total);
    }
    const hour = new Date().getHours();
    const part =
      hour < 12
        ? LABELS.morning
        : hour < 18
          ? LABELS.afternoon
          : LABELS.evening;
    return LABELS.greetingNamed
      .replace("{0}", part)
      .replace("{1}", first)
      .replace("{2}", total);
  }

  get hasItems() {
    return (this.queue?.groups || []).length > 0;
  }

  get showEmpty() {
    return !this.loading && !this.error && !this.hasItems;
  }

  /**
   * Progress against what the queue asked for, not a raw count. Capping the queue is
   * what makes it finishable; showing progress is what makes that visible.
   */
  get progressText() {
    const done = this.queue?.doneThisWeek ?? 0;
    const total = this.queue?.total ?? 0;
    return LABELS.progressOf
      .replace("{0}", String(done))
      .replace("{1}", String(done + total));
  }

  get progressStyle() {
    const done = this.queue?.doneThisWeek ?? 0;
    const total = done + (this.queue?.total ?? 0);
    const pct = total ? Math.round((done / total) * 100) : 0;
    return `width:${pct}%`;
  }

  /**
   * One standard dropdown, like the lists, to narrow a long queue to one kind of work.
   * Birthdays is one of the choices too, once the card has loaded, so the advisor can
   * look at just the people to congratulate.
   */
  get groupOptions() {
    const groups = this.queue?.groups || [];
    const options = [
      { value: "", label: `${LABELS.all} (${this.queue?.total ?? 0})` }
    ].concat(
      groups.map((g) => ({ value: g.title, label: `${g.title} (${g.count})` }))
    );
    if (this.birthdays) {
      options.push({
        value: BIRTHDAYS_GROUP,
        label: `${LABELS.birthdays} (${this.birthdayRows.length})`
      });
    }
    return options;
  }

  get activeGroupValue() {
    return this.activeGroup || "";
  }

  /** In My team, how the queue splits between owned and team records. */
  get splitText() {
    const items = (this.queue?.groups || []).flatMap((g) => g.items || []);
    const owned = items.filter((i) => i.relation === "owner").length;
    const team = items.filter((i) => i.relation === "team").length;
    const parts = [];
    if (owned) {
      parts.push(LABELS.owned.replace("{0}", owned));
    }
    if (team) {
      parts.push(LABELS.team.replace("{0}", team));
    }
    return parts.join(" · ");
  }

  /** The list layout's groups: every group, or the one picked in the dropdown. */
  get groups() {
    if (this.activeGroup === BIRTHDAYS_GROUP) {
      return [];
    }
    return this.allGroups.filter(
      (g) => !this.activeGroup || g.title === this.activeGroup
    );
  }

  /** Every group from the server, each item in the shape both layouts draw. */
  get allGroups() {
    return (this.queue?.groups || []).map((g) => {
      // A group holds one record type, and takes that type's colour — the same colour
      // the type has in every other tab. Before, the tint followed position, so the
      // opportunities were blue here and green on the Board.
      const groupType = g.recordType || g.items?.[0]?.recordType;
      const fold = foldState(this.collapsed, g.title);
      return {
        ...g,
        key: g.title,
        fold,
        groupType,
        cssClass: `c360-qgroup${fold.open ? "" : " c360-qgroup_closed"} ${toneClass(groupType)}`,
        items: (g.items || []).map((i) => this.groupItem(g, i))
      };
    });
  }

  /** One queue item, with the badge fields the columns layout shares with birthdays. */
  groupItem(g, i) {
    const health = contactHealth(
      i.status || STATUS_BY_TYPE[i.recordType] || "overdue"
    );
    const ageText =
      (i.recordType === "task"
        ? fmtRelativeDue(i.ageDays)
        : fmtRelativeDays(i.ageDays)) || i.ageLabel;
    return {
      ...i,
      key: i.id,
      // The standard short link to a record, so Open works as a real link.
      url: `/${i.id}`,
      reasonText: `${g.title} — ${i.ageLabel}`,
      ageText,
      ageTitle: i.ageLabel,
      kind: recordKind(i.recordType),
      health,
      // The type now has its own badge, so the grey line carries only the detail.
      subText: i.detail || "",
      valueText: fmtMoney(i.value),
      // A zero is no figure to scan for; the space stays blank rather than "0 kr".
      hasValue: typeof i.value === "number" && i.value !== 0,
      // A task is itself the follow-up; logging a call on it or tasking it makes no
      // sense, so its row keeps only Open.
      hasActions: i.recordType !== "task",
      hasOpen: true,
      showType: true,
      badgeClass: "slds-badge slds-badge_lightest c360-qitem__age",
      badgeTitle: i.ageLabel,
      badgeIcon: health.icon,
      badgeVariant: health.variant,
      badgeText: ageText,
      isSelected: i.id === this.selectedId,
      ariaCurrent: i.id === this.selectedId ? "true" : "false",
      cssClass:
        i.id === this.selectedId
          ? "c360-qitem c360-qitem_selected"
          : "c360-qitem"
    };
  }

  // ── Columns layout ─────────────────────────────────────────────────────────

  /**
   * Every kind of work as one section, in the server's order, then Birthdays: the
   * columns layout draws each as a column. Items share one shape, so one template draws
   * a deal, a household and a birthday alike.
   */
  get sections() {
    const sections = this.allGroups.map((g) => ({
      key: g.title,
      title: g.title,
      short: SHORT_TITLES[g.title] || g.title,
      subtitle: g.subtitle,
      count: String(g.count ?? g.items.length),
      type: g.groupType,
      items: g.items,
      error: "",
      note: ""
    }));
    if (this.birthdays || this.birthdaysError) {
      sections.push({
        key: BIRTHDAYS_GROUP,
        title: LABELS.birthdays,
        short: "Birthdays",
        subtitle: LABELS.birthdaySubtitle,
        count: this.birthdayCount,
        type: "person",
        items: this.birthdayRows,
        error: this.birthdaysError || "",
        note: this.placeholderText
      });
    }
    return sections;
  }

  /** Switched on, and with something in it; an empty column steps aside. */
  get visibleSections() {
    return this.sections.filter(
      (s) =>
        !this.hiddenSections.includes(s.key) && (s.items.length > 0 || s.error)
    );
  }

  /**
   * One button per kind of work. A button greys out when its column is empty; the last
   * column showing cannot be switched off, so the panel is never blank by choice.
   */
  get columnButtons() {
    const shown = this.visibleSections.map((s) => s.key);
    return this.sections.map((s) => {
      const on = !this.hiddenSections.includes(s.key);
      const empty = s.items.length === 0 && !s.error;
      const last = on && shown.length === 1 && shown[0] === s.key;
      const name = s.short.toLowerCase();
      return {
        key: s.key,
        label: `${s.short} (${s.count})`,
        icon: recordKind(s.type).icon,
        pressed: on && !empty ? "true" : "false",
        disabled: empty || last,
        title: empty
          ? LABELS.columnEmpty.replace("{0}", name)
          : last
            ? LABELS.columnLast
            : LABELS.columnToggle.replace("{0}", name),
        cssClass: `slds-button c360-qcols__btn ${toneClass(s.type)}${
          on && !empty ? " c360-qcols__btn_on" : ""
        }`
      };
    });
  }

  handleSectionToggle(event) {
    const key = event.currentTarget.dataset.key;
    const hidden = this.hiddenSections.includes(key)
      ? this.hiddenSections.filter((k) => k !== key)
      : [...this.hiddenSections, key];
    this.hiddenSections = hidden;
    writeHidden(hidden);
  }

  buildColumn(s) {
    return {
      ...s,
      headingId: `c360-qcol-${s.type}-${s.key.replace(/[^A-Za-z0-9_-]/g, "")}`,
      hasItems: !s.error && s.items.length > 0,
      cssClass: `slds-card c360-qcol ${toneClass(s.type)}${
        this.columnHeight ? " c360-qcol_fit" : ""
      }`,
      columnStyle: this.columnHeight
        ? `max-height:${this.columnHeight}px`
        : undefined
    };
  }

  /** The columns on screen. */
  get columns() {
    return this.visibleSections.map((s) => this.buildColumn(s));
  }

  get hasColumns() {
    return this.columns.length > 0;
  }

  /** Nothing to do and no birthdays: the same celebration the list shows. */
  get columnsEmpty() {
    return !this.hasItems && !this.birthdayRows.length && !this.birthdaysError;
  }

  /** Every column with something in it is switched off. */
  get allHidden() {
    return !this.columnsEmpty && !this.hasColumns;
  }

  /** The columns share the width; past five or so the row scrolls sideways. */
  get columnsStyle() {
    const n = Math.max(this.columns.length, 1);
    return `grid-template-columns:repeat(${n}, minmax(${COLUMN_WIDTH}, 1fr))`;
  }

  /** The column the open record sits in, shown alone beside it. */
  get focusedColumn() {
    const s = this.sections.find((x) =>
      x.items.some((i) => i.id === this.selectedId)
    );
    return s ? [this.buildColumn(s)] : [];
  }

  get focusedTitle() {
    return this.focusedColumn[0]?.title || "";
  }

  handleBack() {
    this.dispatchEvent(new CustomEvent("back"));
  }

  handleGroup(event) {
    const group = event.detail.value || "";
    // Picking a section is asking to see it, so a folded one opens.
    const key = group === BIRTHDAYS_GROUP ? BIRTHDAYS_KEY : group;
    if (key && this.collapsed[key]) {
      this.collapsed = { ...this.collapsed, [key]: false };
      writeCollapsed(COLLAPSE_KEY, this.collapsed);
    }
    this.dispatchEvent(new CustomEvent("groupfilter", { detail: { group } }));
  }

  handleSelect(event) {
    const { id, type, reason } = event.currentTarget.dataset;
    // The reason travels with the selection: landing on a panel that never mentions why
    // you clicked loses the context exactly when you are deciding what to do.
    this.dispatchEvent(
      new CustomEvent("recordselect", { detail: { id, type, reason } })
    );
  }

  handleOpen(event) {
    event.stopPropagation();
    if (isModifiedClick(event)) {
      return;
    }
    event.preventDefault();
    const { id, label } = event.currentTarget.dataset;
    this.dispatchEvent(
      new CustomEvent("navrequest", {
        detail: { intent: "record", recordId: id, label }
      })
    );
  }
}
