import { LightningElement, api, wire } from "lwc";
import { refreshApex } from "@salesforce/apex";
import { updateRecord } from "lightning/uiRecordApi";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getHouseholdOverview from "@salesforce/apex/AdvisorCockpitService.getHouseholdOverview";
import createTask from "@salesforce/apex/AdvisorCockpitService.createTask";
import rescheduleEvent from "@salesforce/apex/AdvisorCockpitService.rescheduleEvent";
import {
  contactHealth,
  errorMessage,
  fmtDate,
  fmtDateTime,
  fmtMoney,
  fmtMoneyFull,
  fmtRelativeDays,
  fmtRelativeDue
} from "c/cockpitFormat";

const MAX_NAMES = 3;

const LABELS = {
  household: "Household",
  pick: "Select a household",
  pickBody:
    "Choose a household on the left to see its members, accounts, pipeline, activity and tasks.",
  loading: "Loading household",
  gone: "This household is no longer available",
  goneBody: "It may have been deleted, merged, or moved out of your access.",
  loaded: "Loaded {0}",
  owner: "Owner: {0}",
  more: "+{0} more",
  logCall: "Log call",
  newTask: "New task",
  bookMeeting: "Book meeting",
  moreActions: "More actions",
  newOppMenu: "New opportunity",
  open: "Open household record",
  lastContact: "Last contact",
  never: "Never",
  aum: "Assets under management",
  notRecorded: "Not recorded",
  pipeline: "Open pipeline",
  noPipeline: "None",
  opp: "opp",
  opps: "opps",
  nextMeeting: "Next meeting",
  noneBooked: "None booked",
  bucketFocus: "Focus",
  bucketClients: "Clients & pipeline",
  bucketWork: "Follow-up & activity",
  summarySep: " · ",
  oneMember: "1 member",
  nMembers: "{0} members",
  noAccountsShort: "no accounts",
  summaryOpps: "{0} open {1}",
  noOppsShort: "no open opps",
  noTasksShort: "No open tasks",
  lastActivity: "last activity {0}",
  noActivityShort: "no activity logged",
  noFinancialAccount: "No financial account",
  secAccounts: "Members & accounts",
  secOpps: "Open opportunities",
  secActivity: "Activity timeline",
  secTasks: "Tasks & meetings",
  newShort: "New",
  viewAll: "View all ({0})",
  showFewer: "Show fewer",
  badgeTasks: "{0} open",
  badgeTasksOverdue: "{0} open · {1} overdue",
  colMember: "Member",
  colAccount: "Account",
  colStatus: "Status",
  colBalance: "Balance",
  colSubject: "Subject",
  colWhen: "When",
  colWhere: "Where · with",
  colDue: "Due",
  colLinked: "Linked to · assigned",
  colDone: "Done",
  noMembers: "No members linked to this household",
  accountsShowing: "Showing {0} of {1} accounts.",
  noOpps: "No open opportunities",
  oppsShowing: "Showing {0} of {1}, soonest close first.",
  noTimeline: "No activity logged on the household or its members",
  timelineNote:
    "Latest across the household and its members, archived activity included.",
  noTasks: "Nothing owed and no meetings booked",
  meetingsTitle: "Upcoming meetings",
  openTasks: "Open tasks",
  tasksHeading: "Open tasks ({0})",
  tasksHeadingOverdue: "Open tasks ({0}, {1} overdue)",
  tasksShowing: "Showing {0} of {1} open tasks, soonest due first.",
  complete: "Mark “{0}” complete",
  completed: "Task completed: {0}",
  overdue: "Overdue",
  noDue: "No due date",
  minutes: "{0} min",
  on: "on {0}",
  nextLabel: "What to do next",
  nextNeverTitle: "No contact has ever been logged with this family",
  nextNeverBody: "Logging a call starts the contact clock for every member.",
  nextOppTitle: "“{0}” is {1} days past its close date",
  nextOppBody:
    "Move the close date or the stage so the pipeline tells the truth.",
  nextTaskTitle: "{0} overdue",
  nextTaskBody: "Oldest first: “{0}”.",
  nextMeetingTitle: "Last contact {0}, and nothing is booked",
  nextMeetingBody: "A review meeting keeps the relationship warm.",
  nextClearTitle: "All caught up",
  nextClearBody: "Recent contact, no deal past its date and nothing overdue.",
  updateClose: "Update close date",
  goToTasks: "Go to tasks",
  oneTask: "1 task",
  nTasks: "{0} tasks",
  oneAccount: "1 account",
  nAccounts: "{0} accounts",
  changeDue: "Change due date for “{0}”",
  reschedule: "Reschedule “{0}”",
  newDue: "New due date",
  newStart: "New date and time",
  saveDate: "Save",
  cancelDate: "Cancel",
  dueChanged: "Due date changed: {0}",
  rescheduled: "Meeting rescheduled: {0}",
  taskCreated: "Task created: {0}",
  needDate: "Choose a date first."
};

/**
 * How many rows each section shows before "View all". Enough to answer "what is going
 * on?" at a glance; the rest is one click away rather than all at once below the fold.
 */
const SECTION_ROWS = {
  accounts: 4,
  opps: 2,
  activity: 5,
  tasks: 4,
  meetings: 3
};

/** Standard scoped notification, light theme; the icon colour carries the tone. */
const NEXT_TONE = {
  critical: { icon: "utility:warning", variant: "error" },
  warning: { icon: "utility:clock", variant: "warning" },
  info: { icon: "utility:event", variant: "" },
  success: { icon: "utility:success", variant: "success" }
};
/** A plain media block tinted by tone in CSS — the scoped notification renders flat grey. */
const NEXT_BASE = "slds-media slds-media_center c360-h3-next";

/** Standard object icons per activity kind, as on a record page's activity list. */
const KIND = {
  call: { label: "Call", icon: "standard:log_a_call" },
  meeting: { label: "Meeting", icon: "standard:event" },
  email: { label: "Email", icon: "standard:email" },
  task: { label: "Task", icon: "standard:task" },
  opportunity: { label: "Opportunity", icon: "standard:opportunity" },
  lead: { label: "Lead", icon: "standard:lead" }
};

const VALUE_CLASS = "slds-text-heading_small slds-truncate c360-h3-stat__value";
const VALUE_ALERT = `${VALUE_CLASS} slds-text-color_error c360-h3-stat__value_critical`;

const fill = (template, value) => template.replace("{0}", String(value));
const fill2 = (template, a, b) =>
  template.replace("{0}", String(a)).replace("{1}", String(b));

/** Wait for an element that opening a section is about to render, then act on it. */
const FRAMES_TO_WAIT = 10;

/**
 * Household 360: one household, in the standard Salesforce record layout.
 *
 * A record page header (name, health, the four figures on soft tiles, the actions), the
 * next best action and the on-request AI briefing, then four standard cards — Members &
 * accounts, Open opportunities, Activity timeline, Tasks & meetings — each with a
 * soft-tinted header. Every card shows its first few rows and a "View all" footer, so
 * the page answers "what is going on here?" without showing everything at once.
 *
 * Owns its own read (`getHouseholdOverview`) rather than going through the container,
 * because the writes it makes — ticking off a task, moving a date, and through the
 * opportunity card a stage or close date — change only this household. After a write it
 * refreshes itself and raises `datachange`, so the container can refresh the lists and
 * KPIs that carry the same figures. `refresh()` is public so a write elsewhere (Log call)
 * lands here too.
 */
export default class CockpitHousehold360 extends LightningElement {
  @api householdId;

  overview;
  error;
  wiredResult;
  completing = {};
  taskError;
  announcement = "";
  lastAnnounced;

  /** Sections opened past their first few rows, per household: { accounts: true }. */
  expanded = {};

  /** The one row whose date is being edited inline: { id, kind: task|event, value }. */
  dateEdit;
  dateSaving = false;

  taskCreateOpen = false;
  taskCreateSaving = false;
  taskCreateError;

  @wire(getHouseholdOverview, { householdId: "$householdId" })
  wiredOverview(result) {
    this.wiredResult = result;
    // Which household this result answers, so a "gone" answer for one household is never
    // shown while the next one is still loading.
    this.resultFor = this.householdId;
    if (result.data !== undefined) {
      this.overview = result.data;
      this.error = undefined;
      this.announce();
    } else if (result.error) {
      this.overview = undefined;
      this.error = errorMessage(result.error);
    }
  }

  /** Re-read this household. Public so the container can call it after Log call. */
  @api
  refresh() {
    return this.wiredResult ? refreshApex(this.wiredResult) : Promise.resolve();
  }

  /** Announce only the name, once per household — never the whole panel. */
  announce() {
    const o = this.overview;
    if (o && o.id !== this.lastAnnounced) {
      this.lastAnnounced = o.id;
      this.announcement = fill(LABELS.loaded, o.name);
      this.taskError = undefined;
      this.dateEdit = undefined;
      this.expanded = {};
    }
  }

  get labels() {
    return LABELS;
  }

  // ── States ────────────────────────────────────────────────────────────────

  get settled() {
    const r = this.wiredResult;
    return !!r && (r.data !== undefined || r.error !== undefined);
  }

  get hasSelection() {
    return !!this.householdId;
  }

  /** Data for a different household is still on screen: dim it, don't blank it. */
  get isStale() {
    return (
      !!this.overview &&
      !!this.householdId &&
      this.overview.id !== this.householdId
    );
  }

  get showSkeleton() {
    return this.hasSelection && !this.overview && !this.error && !this.isGone;
  }

  get isGone() {
    return (
      this.hasSelection &&
      this.settled &&
      this.wiredResult.data === null &&
      this.resultFor === this.householdId
    );
  }

  get showContent() {
    return this.hasSelection && !!this.overview;
  }

  get contentClass() {
    return this.isStale ? "c360-h3 c360-h3_stale" : "c360-h3";
  }

  /**
   * One key per household. The content is rendered inside a keyed loop over this, so a
   * new household mounts a fresh subtree and no editor left open on one family's
   * opportunity or task carries over to the next.
   */
  get contentKeys() {
    return this.overview ? [this.overview.id] : [];
  }

  // ── Sections ──────────────────────────────────────────────────────────────

  /** Show only the first rows of a section unless the advisor opened it fully. */
  cap(section, rows) {
    return this.expanded[section] ? rows : rows.slice(0, SECTION_ROWS[section]);
  }

  /** Whether a section has more rows than it shows by default. */
  hidden(section, count) {
    return count > SECTION_ROWS[section];
  }

  /** The footer label per section: "View all (7)", "Show fewer", or nothing. */
  get more() {
    const label = (key, overflowing, total) => {
      if (!overflowing) {
        return null;
      }
      return this.expanded[key]
        ? LABELS.showFewer
        : fill(LABELS.viewAll, total);
    };
    const accounts = this.accountTable.length;
    const opps = (this.overview?.opportunities || []).length;
    const activity = this.timelineItems.length;
    const tasks = this.taskRows.length;
    const meetings = this.meetings.length;
    return {
      accounts: label("accounts", this.hidden("accounts", accounts), accounts),
      opps: label("opps", this.hidden("opps", opps), opps),
      activity: label("activity", this.hidden("activity", activity), activity),
      // One footer for the card's two tables.
      tasks: label(
        "tasks",
        this.hidden("tasks", tasks) || this.hidden("meetings", meetings),
        tasks + meetings
      )
    };
  }

  handleToggleSection(event) {
    const section = event.currentTarget.dataset.section;
    this.expanded = { ...this.expanded, [section]: !this.expanded[section] };
  }

  /** Open a section fully so a row beyond its first few can be reached. */
  expand(section) {
    if (!this.expanded[section]) {
      this.expanded = { ...this.expanded, [section]: true };
    }
  }

  /** One line under each bucket title, so the group reads before its cards do. */
  get bucketSummaries() {
    const o = this.overview || {};
    const accounts = o.accountTotal || 0;
    const opps = o.openOppCount || 0;
    const last = (o.timeline || [])[0];
    // Members are counted too: a family with members but no financial account would
    // otherwise read "0 accounts" above a table that lists them.
    const members = new Set(this.accountTable.map((a) => a.id || a.member))
      .size;
    const clients = [];
    if (members) {
      clients.push(
        members === 1 ? LABELS.oneMember : fill(LABELS.nMembers, members)
      );
    }
    clients.push(
      accounts === 0
        ? LABELS.noAccountsShort
        : accounts === 1
          ? LABELS.oneAccount
          : fill(LABELS.nAccounts, accounts)
    );
    clients.push(
      opps === 0
        ? LABELS.noOppsShort
        : fill2(LABELS.summaryOpps, opps, opps === 1 ? LABELS.opp : LABELS.opps)
    );
    return {
      clients: clients.join(LABELS.summarySep),
      work: [
        this.sectionBadges.tasks || LABELS.noTasksShort,
        last
          ? fill(LABELS.lastActivity, fmtDate(last.activityDate))
          : LABELS.noActivityShort
      ].join(LABELS.summarySep)
    };
  }

  /** Small counts on the card headers. */
  get sectionBadges() {
    const o = this.overview || {};
    const accounts = o.accountTotal || 0;
    const tasks = o.taskTotal || 0;
    const overdue = this.overdueTasks.length;
    let tasksText = null;
    if (tasks) {
      tasksText = overdue
        ? fill2(LABELS.badgeTasksOverdue, tasks, overdue)
        : fill(LABELS.badgeTasks, tasks);
    }
    return {
      accounts: accounts
        ? accounts === 1
          ? LABELS.oneAccount
          : fill(LABELS.nAccounts, accounts)
        : null,
      tasks: tasksText,
      tasksTone: overdue ? "overdue" : "ok"
    };
  }

  /**
   * Rows past a section's cap render once it is opened, so an action aimed at one
   * waits for its element to exist — a few frames at most — and then runs.
   */
  whenRendered(selector, run, frames = FRAMES_TO_WAIT) {
    const el = this.template.querySelector(selector);
    if (el) {
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      run(el);
      return;
    }
    if (frames > 0) {
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      requestAnimationFrame(() => this.whenRendered(selector, run, frames - 1));
    }
  }

  // ── Header ────────────────────────────────────────────────────────────────

  get health() {
    const status = this.overview?.contactStatus || "ok";
    return { status, ...contactHealth(status) };
  }

  get subtitle() {
    const o = this.overview || {};
    const names = o.memberNames || [];
    const shown = names.slice(0, MAX_NAMES);
    if (names.length > MAX_NAMES) {
      shown.push(fill(LABELS.more, names.length - MAX_NAMES));
    }
    return [
      ...shown,
      o.ownerName ? fill(LABELS.owner, o.ownerName) : null,
      o.location
    ]
      .filter(Boolean)
      .join(" · ");
  }

  get stats() {
    const o = this.overview || {};
    const never =
      o.daysSinceContact === null || o.daysSinceContact === undefined;
    const alert = o.contactStatus === "never" || o.contactStatus === "critical";
    const contactHelp = never
      ? null
      : [fmtDate(o.lastContactDate), o.lastContactSubject]
          .filter(Boolean)
          .join(" · ");
    const next = (o.events || [])[0];
    const count = o.openOppCount || 0;
    return [
      {
        key: "contact",
        label: LABELS.lastContact,
        value: never ? LABELS.never : fmtRelativeDays(o.daysSinceContact),
        valueClass: alert ? VALUE_ALERT : VALUE_CLASS,
        help: contactHelp
      },
      {
        key: "aum",
        label: LABELS.aum,
        value: fmtMoney(o.aum) || LABELS.notRecorded,
        valueClass: VALUE_CLASS,
        help: fmtMoneyFull(o.aum)
      },
      {
        key: "pipeline",
        label: LABELS.pipeline,
        value: count
          ? `${count} ${count === 1 ? LABELS.opp : LABELS.opps} · ${fmtMoney(o.openPipeline) || "—"}`
          : LABELS.noPipeline,
        valueClass: VALUE_CLASS,
        help: count ? fmtMoneyFull(o.openPipeline) : null
      },
      {
        key: "meeting",
        label: LABELS.nextMeeting,
        value: next ? fmtDateTime(next.startDateTime) : LABELS.noneBooked,
        valueClass: VALUE_CLASS,
        help: next ? next.subject : null
      }
    ];
  }

  handleMenuSelect(event) {
    const value = event.detail.value;
    if (value === "meeting") {
      this.handleBookMeeting();
    } else if (value === "newopp") {
      this.handleNewOpp();
    } else if (value === "open") {
      this.handleOpenHousehold();
    }
  }

  // ── What to do next ───────────────────────────────────────────────────────

  get overdueTasks() {
    return (this.overview?.tasks || []).filter((t) => t.daysOverdue > 0);
  }

  /**
   * The single most useful thing to do for this family, in a fixed order of severity:
   * nobody has ever spoken to them; a deal is past its date; work is overdue; contact is
   * stale with nothing booked. Otherwise, say so — "all caught up" is worth seeing too.
   * One suggestion, not a list: a list of five is a second dashboard to read.
   */
  get nextAction() {
    const o = this.overview;
    if (!o) {
      return null;
    }
    let next;
    const lateOpp = (o.opportunities || []).find((p) => p.daysPastClose > 0);
    const overdue = this.overdueTasks;
    const stale =
      o.contactStatus === "critical" || o.contactStatus === "overdue";
    if (o.contactStatus === "never") {
      next = {
        tone: "critical",
        title: LABELS.nextNeverTitle,
        body: LABELS.nextNeverBody,
        action: "log",
        actionLabel: LABELS.logCall
      };
    } else if (lateOpp) {
      next = {
        tone: "warning",
        title: fill2(LABELS.nextOppTitle, lateOpp.name, lateOpp.daysPastClose),
        body: LABELS.nextOppBody,
        action: "opp",
        actionLabel: LABELS.updateClose,
        target: lateOpp.id
      };
    } else if (overdue.length) {
      next = {
        tone: "warning",
        title: fill(
          LABELS.nextTaskTitle,
          overdue.length === 1
            ? LABELS.oneTask
            : fill(LABELS.nTasks, overdue.length)
        ),
        body: fill(LABELS.nextTaskBody, overdue[0].subject),
        action: "task",
        actionLabel: LABELS.goToTasks,
        target: overdue[0].id
      };
    } else if (stale && !(o.events || []).length) {
      next = {
        tone: "info",
        title: fill(
          LABELS.nextMeetingTitle,
          fmtRelativeDays(o.daysSinceContact)
        ),
        body: LABELS.nextMeetingBody,
        action: "meeting",
        actionLabel: LABELS.bookMeeting
      };
    } else {
      next = {
        tone: "success",
        title: LABELS.nextClearTitle,
        body: LABELS.nextClearBody
      };
    }
    const tone = NEXT_TONE[next.tone];
    return {
      ...next,
      icon: tone.icon,
      variant: tone.variant,
      cssClass: `${NEXT_BASE} c360-h3-next_${next.tone}`
    };
  }

  handleNextAction() {
    const next = this.nextAction;
    if (!next) {
      return;
    }
    if (next.action === "log") {
      this.handleLogCall();
    } else if (next.action === "meeting") {
      this.handleBookMeeting();
    } else if (next.action === "opp") {
      this.openOpp(next.target, (card) => card.editCloseDate?.());
    } else if (next.action === "task") {
      const index = this.taskRows.findIndex((t) => t.id === next.target);
      if (index >= SECTION_ROWS.tasks) {
        this.expand("tasks");
      }
      this.whenRendered(
        `input.c360-h3-check[data-id="${next.target}"]`,
        (box) => box.focus()
      );
    }
  }

  // ── Accounts ──────────────────────────────────────────────────────────────

  /** Largest balance first, blanks last: what the family holds, in order of weight. */
  get accountTable() {
    const rows = (this.overview?.accounts?.rows || []).map((r, i) => {
      const value = r.cells?.[0]?.value;
      const balance =
        value === null || value === undefined || value === ""
          ? null
          : Number(value);
      // A member with no financial account carries its household role (e.g. "Main
      // Member") as its chip. That is not an account status, so it goes under the
      // member's name, and the Status column stays empty.
      const hasAccount = r.chipVariant === "ok";
      return {
        key: `${r.id || "row"}-${i}`,
        id: r.id,
        member: r.title,
        role: hasAccount ? null : r.chipLabel || null,
        account: hasAccount ? r.subtitle : LABELS.noFinancialAccount,
        accountClass: hasAccount
          ? "slds-truncate"
          : "slds-truncate slds-text-color_weak",
        status: hasAccount ? r.chipLabel : null,
        balance,
        balanceText: balance === null ? "—" : fmtMoney(balance) || "—"
      };
    });
    return rows.sort((a, b) => {
      if (a.balance === b.balance) {
        return 0;
      }
      if (a.balance === null) {
        return 1;
      }
      if (b.balance === null) {
        return -1;
      }
      return b.balance - a.balance;
    });
  }

  get visibleAccounts() {
    return this.cap("accounts", this.accountTable);
  }

  get hasAccounts() {
    return this.accountTable.length > 0;
  }

  get accountsFootnote() {
    const shown = (this.overview?.accounts?.rows || []).length;
    const total = this.overview?.accountTotal || 0;
    return total > shown ? fill2(LABELS.accountsShowing, shown, total) : "";
  }

  // ── Opportunities ─────────────────────────────────────────────────────────

  get hasOpps() {
    return (this.overview?.opportunities || []).length > 0;
  }

  /** Soonest close first, as Apex returns them; the first few unless opened fully. */
  get visibleOpps() {
    return this.cap("opps", this.overview?.opportunities || []);
  }

  get oppsFootnote() {
    const shown = (this.overview?.opportunities || []).length;
    const total = this.overview?.openOppCount || 0;
    return total > shown ? fill2(LABELS.oppsShowing, shown, total) : "";
  }

  /** Bring one deal's card into view — opening the section if it is past the cap — and act on it. */
  openOpp(id, run) {
    const opps = this.overview?.opportunities || [];
    if (opps.findIndex((p) => p.id === id) >= SECTION_ROWS.opps) {
      this.expand("opps");
    }
    this.whenRendered(`c-cockpit-opp-card[data-id="${id}"]`, (card) => {
      if (run) {
        run(card);
      }
    });
  }

  // ── Activity ──────────────────────────────────────────────────────────────

  get timelineItems() {
    return (this.overview?.timeline || []).map((t, i) => {
      const kind = KIND[t.kind] || KIND.task;
      const meta = [
        t.durationMinutes ? fill(LABELS.minutes, t.durationMinutes) : null,
        t.ownerName,
        t.onName ? fill(LABELS.on, t.onName) : null,
        t.detail
      ].filter(Boolean);
      return {
        key: `${t.id || "t"}-${i}`,
        id: t.id,
        title: t.title,
        kindLabel: kind.label,
        icon: kind.icon,
        date: fmtDate(t.activityDate),
        meta: meta.join(" · ")
      };
    });
  }

  get visibleTimeline() {
    return this.cap("activity", this.timelineItems);
  }

  get hasTimeline() {
    return this.timelineItems.length > 0;
  }

  // ── Tasks & meetings ──────────────────────────────────────────────────────

  get meetings() {
    return (this.overview?.events || []).map((e) => ({
      key: e.id,
      id: e.id,
      subject: e.subject,
      when: fmtDateTime(e.startDateTime),
      where: [e.location, e.onName].filter(Boolean).join(" · "),
      editLabel: fill(LABELS.reschedule, e.subject),
      ...this.editStateFor(e.id, "event")
    }));
  }

  /** Whether this row's inline date editor is open, and what it holds. */
  editStateFor(id, kind) {
    const edit = this.dateEdit;
    const editing = !!edit && edit.id === id && edit.kind === kind;
    return {
      editing,
      editValue: editing ? edit.value : null,
      editError: editing ? edit.error : null,
      editSaving: editing && this.dateSaving
    };
  }

  get visibleMeetings() {
    return this.expanded.tasks
      ? this.meetings
      : this.meetings.slice(0, SECTION_ROWS.meetings);
  }

  get visibleTasks() {
    return this.cap("tasks", this.taskRows);
  }

  get hasMeetings() {
    return this.meetings.length > 0;
  }

  get taskRows() {
    return (this.overview?.tasks || []).map((t) => {
      const due = this.dueText(t);
      return {
        key: t.id,
        id: t.id,
        subject: t.subject,
        inputId: `task-${t.id}`,
        checkLabel: fill(LABELS.complete, t.subject),
        busy: !!this.completing[t.id],
        meta: [t.onName, t.ownerName].filter(Boolean).join(" · "),
        editLabel: fill(LABELS.changeDue, t.subject),
        dueTitle: due.title
          ? `${due.title} · ${fill(LABELS.changeDue, t.subject)}`
          : fill(LABELS.changeDue, t.subject),
        ...due,
        ...this.editStateFor(t.id, "task")
      };
    });
  }

  /** "15 Nov 2026 · Overdue" — the date first, then what it means, red only if late. */
  dueText(t) {
    const d = t.daysOverdue;
    if (d === null || d === undefined) {
      return {
        dueText: LABELS.noDue,
        dueClass: "slds-text-color_weak",
        title: ""
      };
    }
    const date = fmtDate(t.dueDate);
    const relative = fmtRelativeDue(d);
    if (d > 0) {
      return {
        dueText: `${date} · ${LABELS.overdue}`,
        dueClass: "slds-text-color_error",
        title: relative
      };
    }
    return { dueText: date, dueClass: "", title: relative };
  }

  get hasTasks() {
    return this.taskRows.length > 0;
  }

  get hasTasksOrMeetings() {
    return this.hasTasks || this.hasMeetings;
  }

  get tasksHeading() {
    const total = this.overview?.taskTotal || this.taskRows.length;
    const overdue = this.overdueTasks.length;
    return overdue
      ? fill2(LABELS.tasksHeadingOverdue, total, overdue)
      : fill(LABELS.tasksHeading, total);
  }

  get tasksFootnote() {
    const shown = (this.overview?.tasks || []).length;
    const total = this.overview?.taskTotal || 0;
    return total > shown ? fill2(LABELS.tasksShowing, shown, total) : "";
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  navigate(detail) {
    this.dispatchEvent(new CustomEvent("navrequest", { detail }));
  }

  activity(objectApiName) {
    this.navigate({
      intent: "newActivity",
      objectApiName,
      recordId: this.overview.id,
      recordType: "household",
      label: this.overview.name
    });
  }

  get householdName() {
    return this.overview?.name;
  }

  /** The household and its members, for the "Linked to" choice in both write dialogs. */
  get linkOptions() {
    const links = this.overview?.links;
    return links && links.length
      ? links
      : [
          {
            id: this.overview?.id,
            label: this.overview?.name,
            kind: "household"
          }
        ];
  }

  handleLogCall() {
    this.dispatchEvent(
      new CustomEvent("logrequest", {
        detail: {
          recordId: this.overview.id,
          label: this.overview.name,
          links: this.linkOptions
        }
      })
    );
  }

  // ── New task ──────────────────────────────────────────────────────────────

  handleNewTask() {
    this.taskCreateError = undefined;
    this.taskCreateOpen = true;
  }

  handleTaskCreateClose() {
    this.taskCreateOpen = false;
    this.taskCreateError = undefined;
    this.focusAction("newtask");
  }

  handleCreateTask(event) {
    const detail = event.detail;
    this.taskCreateSaving = true;
    this.taskCreateError = undefined;
    createTask(detail)
      .then(() => {
        this.taskCreateOpen = false;
        this.toast(fill(LABELS.taskCreated, detail.subject), "success");
        this.focusAction("newtask");
        return this.afterWrite();
      })
      .catch((e) => {
        // Keep the dialog and what was typed; say why inside it.
        this.taskCreateError = errorMessage(e);
      })
      .finally(() => {
        this.taskCreateSaving = false;
      });
  }

  /** Return focus to the header button that opened a dialog. */
  focusAction(id) {
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    requestAnimationFrame(() => {
      const button = this.template.querySelector(`[data-action="${id}"]`);
      if (button) {
        button.focus();
      }
    });
  }

  // ── Inline date edits ─────────────────────────────────────────────────────

  /** Open one row's date editor, seeded with its current value. Only one at a time. */
  handleDateEdit(event) {
    const { id, kind } = event.currentTarget.dataset;
    let value = null;
    if (kind === "task") {
      value = (this.overview?.tasks || []).find((t) => t.id === id)?.dueDate;
    } else {
      value = (this.overview?.events || []).find(
        (e) => e.id === id
      )?.startDateTime;
    }
    this.dateEdit = { id, kind, value: value || null, error: null };
    this.focusDateInput(id);
  }

  focusDateInput(id) {
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    requestAnimationFrame(() => {
      const input = this.template.querySelector(
        `lightning-input[data-edit="${id}"]`
      );
      if (input) {
        input.focus();
      }
    });
  }

  handleDateInput(event) {
    if (this.dateEdit) {
      this.dateEdit = {
        ...this.dateEdit,
        value: event.target.value,
        error: null
      };
    }
  }

  handleDateCancel() {
    const id = this.dateEdit?.id;
    this.dateEdit = undefined;
    this.focusEditButton(id);
  }

  handleDateKeydown(event) {
    if (event.key === "Escape") {
      event.stopPropagation();
      this.handleDateCancel();
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.handleDateSave();
    }
  }

  focusEditButton(id) {
    if (!id) {
      return;
    }
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    requestAnimationFrame(() => {
      const button = this.template.querySelector(
        `button[data-date-edit="${id}"]`
      );
      if (button) {
        button.focus();
      }
    });
  }

  /**
   * Tasks save through LDS like the completion tick does. Meetings go through Apex so the
   * end time moves with the start and the meeting keeps its length.
   */
  handleDateSave() {
    const edit = this.dateEdit;
    if (!edit || this.dateSaving) {
      return;
    }
    if (!edit.value) {
      this.dateEdit = { ...edit, error: LABELS.needDate };
      return;
    }
    const isTask = edit.kind === "task";
    const list = isTask ? this.overview?.tasks : this.overview?.events;
    const subject = (list || []).find((x) => x.id === edit.id)?.subject || "";
    const write = isTask
      ? updateRecord({ fields: { Id: edit.id, ActivityDate: edit.value } })
      : rescheduleEvent({ eventId: edit.id, startDateTime: edit.value });
    this.dateSaving = true;
    write
      .then(() => {
        this.dateEdit = undefined;
        this.toast(
          fill(isTask ? LABELS.dueChanged : LABELS.rescheduled, subject),
          "success"
        );
        return this.afterWrite();
      })
      .catch((e) => {
        if (this.dateEdit && this.dateEdit.id === edit.id) {
          this.dateEdit = { ...this.dateEdit, error: errorMessage(e) };
        }
      })
      .finally(() => {
        this.dateSaving = false;
      });
  }

  handleBookMeeting() {
    this.activity("Event");
  }

  handleOpenHousehold() {
    this.navigate({
      intent: "record",
      recordId: this.overview.id,
      label: this.overview.name
    });
  }

  handleNewOpp() {
    this.navigate({
      intent: "newRecord",
      objectApiName: "Opportunity",
      defaults: { FinServ__Household__c: this.overview.id },
      label: this.overview.name
    });
  }

  handleRowOpen(event) {
    const { id, label } = event.currentTarget.dataset;
    if (id) {
      this.navigate({ intent: "record", recordId: id, label });
    }
  }

  handleChildNav(event) {
    event.stopPropagation();
    this.navigate(event.detail);
  }

  /** An opportunity card saved: re-read this household and tell the container. */
  handleOppSaved(event) {
    this.toast(event.detail.message, "success");
    this.afterWrite();
  }

  /**
   * Ticking a task completes it with the org's own closed status. The row stays, disabled,
   * until the re-read drops it, so it never vanishes from under the cursor mid-click.
   */
  handleComplete(event) {
    // Held now: the event's target is gone by the time the write settles.
    const box = event.target;
    const id = box.dataset.id;
    const task = (this.overview?.tasks || []).find((t) => t.id === id);
    if (!task || !box.checked) {
      return;
    }
    this.taskError = undefined;
    this.completing = { ...this.completing, [id]: true };
    updateRecord({
      fields: { Id: id, Status: this.overview.completedStatus || "Completed" }
    })
      .then(() => {
        this.toast(fill(LABELS.completed, task.subject), "success");
        return this.afterWrite();
      })
      .catch((e) => {
        box.checked = false;
        this.taskError = errorMessage(e);
      })
      .finally(() => {
        const next = { ...this.completing };
        delete next[id];
        this.completing = next;
      });
  }

  afterWrite() {
    this.dispatchEvent(new CustomEvent("datachange"));
    return this.refresh();
  }

  toast(message, variant) {
    this.dispatchEvent(
      new ShowToastEvent({
        message,
        variant,
        mode: variant === "error" ? "sticky" : "dismissible"
      })
    );
  }
}
