import { api } from "lwc";
import LightningModal from "lightning/modal";
import USER_ID from "@salesforce/user/Id";

const LABELS = {
  newTask: "New Task",
  newEvent: "New Event",
  editTask: "Edit Task",
  editEvent: "Edit Event",
  logTouchpoint: "Log a touchpoint",
  kindLegend: "Contact type",
  logHelp:
    "A call or email is saved as a completed task, a meeting as an event that has taken place. Each one resets the contact clock.",
  forRecord: "For {0}",
  linkedTo: "Linked to",
  cancel: "Cancel",
  save: "Save",
  loading: "Loading the form",
  needLink:
    "Choose who this is linked to: pick a chip, or fill in Name or Related To.",
  notHousehold:
    "Link this to a Person or Business Account, not the household: pick one of its members.",
  withWhom: "Who was it with?",
  memberHint:
    "Always logged on a Person or Business Account, never on the household itself."
};

/**
 * The form, as the standard Salesforce dialogs lay it out: sections of rows, each row one
 * full-width field or a pair. Pairs are chosen so both halves are the same kind of input,
 * which keeps the two columns level. `links` marks the section that carries the chips.
 */
const SECTIONS = {
  Task: [
    {
      key: "info",
      title: "Task information",
      rows: [
        ["Subject"],
        ["ActivityDate", "Status"],
        ["Priority", "OwnerId"],
        ["Description"]
      ]
    },
    {
      key: "link",
      title: "Linked to",
      links: true,
      rows: [["WhoId", "WhatId"]]
    }
  ],
  Event: [
    {
      key: "info",
      title: "Event information",
      rows: [
        ["Subject"],
        ["StartDateTime", "EndDateTime"],
        ["Type", "IsAllDayEvent"],
        ["Location", "OwnerId"],
        ["Description"]
      ]
    },
    {
      key: "link",
      title: "Linked to",
      links: true,
      rows: [["WhoId", "WhatId"]]
    }
  ]
};
/**
 * Logging a touchpoint uses the same dialog and the same form as New task, trimmed to
 * what logging needs: what happened, when, and what kind it was. Status is not asked —
 * a logged touchpoint is done — and the assignee is whoever logs it.
 */
const LOG_SECTIONS = {
  Task: [
    {
      key: "info",
      title: "Touchpoint",
      rows: [["Subject"], ["ActivityDate", "Type"], ["Description"]]
    },
    {
      key: "link",
      title: "Linked to",
      links: true,
      rows: [["WhoId", "WhatId"]]
    }
  ],
  Event: [
    {
      key: "info",
      title: "Touchpoint",
      rows: [
        ["Subject"],
        ["StartDateTime", "EndDateTime"],
        ["Type", "Location"],
        ["Description"]
      ]
    },
    {
      key: "link",
      title: "Linked to",
      links: true,
      rows: [["WhoId", "WhatId"]]
    }
  ]
};

/**
 * The three kinds of contact the cockpit counts. A call or an email is a completed Task
 * (its TaskSubtype is what the contact split reads); a meeting is an Event. Each starts
 * with the org's own Type value for that kind — a prospect variant for a lead — which
 * the advisor can change to any of the org's task or event types.
 */
const LOG_KINDS = [
  {
    value: "call",
    label: "Call",
    object: "Task",
    subtype: "Call",
    type: "Customer Call",
    leadType: "Prospect Call"
  },
  {
    value: "meeting",
    label: "Meeting",
    object: "Event",
    type: "Customer Meeting",
    leadType: "Prospect Meeting"
  },
  {
    value: "email",
    label: "Email",
    object: "Task",
    subtype: "Email",
    type: "Email",
    leadType: "Email"
  }
];
const kindOf = (value) =>
  LOG_KINDS.find((k) => k.value === value) || LOG_KINDS[0];
// A subject still reading one of these was filled in by the dialog, not typed.
const AUTO_SUBJECTS = new Set(LOG_KINDS.map((k) => k.label));
const MEETING_MINUTES = 30;

const REQUIRED = new Set(["Subject", "StartDateTime", "EndDateTime"]);
const LINK_FIELDS = new Set(["WhatId", "WhoId"]);

const pad = (n) => String(n).padStart(2, "0");

/** A date `days` from today as yyyy-mm-dd, in the user's own calendar day. */
function isoDateIn(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The next full hour, and an hour after it, as ISO strings (UTC, as LDS expects). */
function nextHour() {
  const start = new Date();
  start.setMinutes(0, 0, 0);
  start.setHours(start.getHours() + 1);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

/** A meeting that has just taken place: half an hour ending now. */
function justHeld() {
  const end = new Date();
  end.setSeconds(0, 0);
  const start = new Date(end.getTime() - MEETING_MINUTES * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

/**
 * Create or edit a Task or Event without leaving the cockpit: the standard Salesforce
 * modal (LightningModal) around a standard record form (lightning-record-edit-form), so
 * field-level security, picklists, validation rules and lookups all behave exactly as on
 * the record page. Resolves `open()` with `{ saved: true, id, subject }` after a save.
 */
export default class CockpitActivityModal extends LightningModal {
  /** "Task" or "Event". */
  @api objectApiName = "Task";
  /** Set to edit an existing record; leave empty to create one. */
  @api recordId;
  /** Field → value prefills for a new record (WhatId, WhoId, Type, Subject…). */
  @api defaults;
  /**
   * Optional one-tap "Linked to" choices: a household's members and companies. A choice
   * typed `household` is never offered — activity is logged on a Person or Business
   * Account — and its Id is refused as Related To.
   */
  @api links;
  /** The record the dialog was opened for, shown under the title. */
  @api contextLabel;
  /** "log" to log a touchpoint (call, meeting or email); empty for a plain task or event. */
  @api mode;
  /** The contact type a log starts on: call, meeting or email. */
  @api
  get kind() {
    return this.logKind;
  }
  set kind(value) {
    this.logKind = kindOf(value).value;
  }

  logKind = "call";
  // What the advisor typed, read only when the contact type changes; never rendered, so
  // typing does not re-render the form.
  typed = {};
  // Subject, Type and Description carried over when a contact type switches the form
  // between Task and Event, so nothing typed is lost.
  carry = {};

  labels = LABELS;
  saving = false;
  linkError;
  // The chip the advisor picked; undefined until they pick (or a default matches one).
  pickedLink;
  // Name / Related To as picked or typed. Only these are fed back into the form: every
  // other field keeps its first value, so typing never re-renders the whole form.
  linkOverrides = {};
  // False until the form has its fields, layout and picklists; a placeholder holds the space.
  loaded = false;

  /**
   * Open the dialog. One entry point for every caller, so the size and labels are the
   * same wherever a task or event is created from.
   */
  static openActivity(options = {}) {
    if (options.mode === "log") {
      const kind = kindOf(options.kind);
      return CockpitActivityModal.open({
        size: "medium",
        label: LABELS.logTouchpoint,
        mode: "log",
        kind: kind.value,
        objectApiName: kind.object,
        defaults: options.defaults || {},
        links: options.links || [],
        contextLabel: options.contextLabel
      });
    }
    const object = options.objectApiName === "Event" ? "Event" : "Task";
    const editing = !!options.recordId;
    const title = editing
      ? object === "Event"
        ? LABELS.editEvent
        : LABELS.editTask
      : object === "Event"
        ? LABELS.newEvent
        : LABELS.newTask;
    return CockpitActivityModal.open({
      size: "medium",
      label: title,
      objectApiName: object,
      recordId: options.recordId,
      defaults: options.defaults || {},
      links: options.links || [],
      contextLabel: options.contextLabel
    });
  }

  get isLog() {
    return this.mode === "log";
  }

  /** The object the form edits: a log follows its contact type, anything else the caller. */
  get formObject() {
    if (this.isLog) {
      return kindOf(this.logKind).object;
    }
    return this.objectApiName === "Event" ? "Event" : "Task";
  }

  /** One key per object, so a contact type that switches Task ↔ Event mounts a fresh form. */
  get formKeys() {
    return [this.formObject];
  }

  get isEvent() {
    return this.formObject === "Event";
  }

  get kindOptions() {
    return LOG_KINDS.map((k) => ({ value: k.value, label: k.label }));
  }

  /** A log against a lead starts on the prospect variant of each Type. */
  get forLead() {
    const who =
      (this.defaults || {}).WhoId ||
      this.autoLinkValues.WhoId ||
      this.linkOverrides.WhoId;
    return typeof who === "string" && who.startsWith("00Q");
  }

  defaultTypeFor(kind) {
    return this.forLead ? kind.leadType : kind.type;
  }

  get isEdit() {
    return !!this.recordId;
  }

  get heading() {
    if (this.isLog) {
      return LABELS.logTouchpoint;
    }
    if (this.isEdit) {
      return this.isEvent ? LABELS.editEvent : LABELS.editTask;
    }
    return this.isEvent ? LABELS.newEvent : LABELS.newTask;
  }

  get subheading() {
    return this.contextLabel
      ? LABELS.forRecord.replace("{0}", this.contextLabel)
      : "";
  }

  /** The chips on offer: every link but a household. */
  get choices() {
    return (this.links || []).filter((l) => l && l.kind !== "household");
  }

  /** Households this dialog was opened for; never a task's Related To. */
  get householdIds() {
    return new Set(
      (this.links || []).filter((l) => l?.kind === "household").map((l) => l.id)
    );
  }

  /** The caller's prefills, less a household as Related To. */
  get cleanDefaults() {
    const d = { ...(this.defaults || {}) };
    if (d.WhatId && this.householdIds.has(d.WhatId)) {
      delete d.WhatId;
    }
    return d;
  }

  /**
   * With one member to choose from, it is chosen already: most households here have a
   * single member, and logging a call on them should take no extra tap.
   */
  get autoLink() {
    const d = this.cleanDefaults;
    if (this.isEdit || this.pickedLink !== undefined || d.WhatId || d.WhoId) {
      return undefined;
    }
    const c = this.choices;
    return c.length === 1 ? c[0] : undefined;
  }

  get autoLinkValues() {
    const link = this.autoLink;
    if (!link) {
      return {};
    }
    return link.kind === "lead" ? { WhoId: link.id } : { WhatId: link.id };
  }

  get showLinks() {
    return !this.isEdit && this.choices.length > 0;
  }

  /** Under the chips, when a household is behind the dialog: why it is not a choice. */
  get linkHint() {
    return this.householdIds.size ? LABELS.memberHint : "";
  }

  get linkInvalid() {
    return !!this.linkError;
  }

  /** The chip that matches the current Name / Related To, if any. */
  get linkValue() {
    if (this.pickedLink !== undefined) {
      return this.pickedLink;
    }
    const d = this.cleanDefaults;
    const match = this.choices.find(
      (l) => l.id === d.WhatId || l.id === d.WhoId
    );
    if (match) {
      return match.id;
    }
    return this.autoLink ? this.autoLink.id : undefined;
  }

  /** Base prefills for a new record, under whatever the caller passed in. */
  get baseValues() {
    // Worked out once, so a re-render an hour later never moves a start the advisor saw.
    if (!this._base) {
      this._base = this.computeBase();
    }
    return this._base;
  }

  computeBase() {
    if (this.isLog) {
      const kind = kindOf(this.logKind);
      const shared = { Subject: kind.label, Type: this.defaultTypeFor(kind) };
      if (kind.object === "Event") {
        const { start, end } = justHeld();
        return { ...shared, StartDateTime: start, EndDateTime: end };
      }
      return { ...shared, ActivityDate: isoDateIn(0) };
    }
    if (this.isEvent) {
      const { start, end } = nextHour();
      return { OwnerId: USER_ID, StartDateTime: start, EndDateTime: end };
    }
    return { OwnerId: USER_ID, ActivityDate: isoDateIn(7) };
  }

  get sections() {
    const values = this.isEdit
      ? {}
      : {
          ...this.baseValues,
          ...this.cleanDefaults,
          ...this.autoLinkValues,
          ...this.carry,
          ...this.linkOverrides
        };
    const layout = this.isLog ? LOG_SECTIONS : SECTIONS;
    let defs = layout[this.formObject];
    // With chips to pick from, who it is with comes first: it is the one choice the
    // advisor has to make, and everything under it is already filled in.
    if (this.showLinks) {
      defs = [...defs.filter((d) => d.links), ...defs.filter((d) => !d.links)];
    }
    return defs.map((sec) => ({
      key: sec.key,
      title: sec.links && this.isLog ? LABELS.withWhom : sec.title,
      showLinks: !!sec.links && this.showLinks,
      rows: sec.rows.map((names) => ({
        key: names.join("-"),
        cells: names.map((name) => ({
          key: name,
          name,
          required: REQUIRED.has(name),
          value: values[name],
          // A single field spans the row; a pair splits it, stacking on narrow screens.
          cssClass:
            names.length === 1
              ? "slds-col slds-size_1-of-1"
              : "slds-col slds-size_1-of-1 slds-medium-size_1-of-2"
        }))
      }))
    }));
  }

  get isLoading() {
    return !this.loaded;
  }

  /** Saving before the form has loaded would submit a form with no fields. */
  get saveDisabled() {
    return this.saving || !this.loaded;
  }

  get bodyClass() {
    return this.loaded ? "c360-am" : "c360-am c360-am_loading";
  }

  /** The form fires load again on record-type changes; only the first matters here. */
  handleLoad() {
    this.loaded = true;
  }

  /**
   * A new contact type: Call and Email keep the task form, Meeting swaps to an event. The
   * subject and Type follow the kind unless the advisor has written their own; what they
   * typed in Comments comes along.
   */
  handleKindChange(event) {
    const next = kindOf(event.detail.value);
    const prev = kindOf(this.logKind);
    if (next.value === prev.value) {
      return;
    }
    const subject = this.typed.Subject ?? this.carry.Subject;
    const type = this.typed.Type ?? this.carry.Type;
    const carry = {};
    if (subject && !AUTO_SUBJECTS.has(subject)) {
      carry.Subject = subject;
    }
    // The previous kind's Type is not a value of the other object's picklist, and an
    // own choice is kept only while the form stays the same object.
    if (
      type &&
      type !== this.defaultTypeFor(prev) &&
      next.object === prev.object
    ) {
      carry.Type = type;
    }
    const note = this.typed.Description ?? this.carry.Description;
    if (note) {
      carry.Description = note;
    }
    this.carry = carry;
    this.typed = {};
    this.logKind = next.value;
    this._base = undefined;
    if (next.object !== prev.object) {
      this.loaded = false;
    }
  }

  /** A chip sets Name for a lead and Related To for everything else, as the record page does. */
  handleLinkPick(event) {
    const id = event.detail.value;
    const link = this.choices.find((l) => l.id === id);
    if (!link) {
      return;
    }
    this.pickedLink = id;
    this.linkError = undefined;
    this.linkOverrides =
      link.kind === "lead"
        ? { ...this.linkOverrides, WhoId: id, WhatId: null }
        : { ...this.linkOverrides, WhatId: id };
  }

  /** Typing straight into a lookup keeps what was typed and lets go of a chip that no longer fits. */
  handleFieldChange(event) {
    const name = event.target.fieldName;
    const value = event.detail?.value;
    const flat = Array.isArray(value) ? value[0] : value;
    // Remembered without re-rendering, for a change of contact type.
    this.typed[name] = flat;
    if (this.isEdit || !LINK_FIELDS.has(name)) {
      return;
    }
    this.linkOverrides = { ...this.linkOverrides, [name]: flat ?? null };
    this.linkError = undefined;
    if (this.pickedLink && flat !== this.pickedLink) {
      this.pickedLink = null;
    }
  }

  /** The footer sits outside the form, so Save presses the form's own (hidden) submit. */
  handleSave() {
    const submit = this.template.querySelector(".c360-am__submit");
    if (submit) {
      submit.click();
    }
  }

  /** A task or event is always linked to someone: Name or Related To must be set. */
  handleSubmit(event) {
    event.preventDefault();
    const fields = { ...event.detail.fields };
    if (!fields.WhatId && !fields.WhoId) {
      this.linkError = LABELS.needLink;
      return;
    }
    // A household is never what a task, event or touchpoint is logged on.
    if (fields.WhatId && this.householdIds.has(fields.WhatId)) {
      this.linkError = LABELS.notHousehold;
      return;
    }
    this.linkError = undefined;
    if (this.isLog && this.formObject === "Task") {
      // A logged touchpoint is done, and its subtype is what the contact split counts.
      fields.Status = "Completed";
      fields.TaskSubtype = kindOf(this.logKind).subtype;
    }
    this.saving = true;
    this.disableClose = true;
    this.template.querySelector("lightning-record-edit-form").submit(fields);
  }

  handleSuccess(event) {
    this.saving = false;
    this.disableClose = false;
    const id = event.detail?.id;
    const subject = event.detail?.fields?.Subject?.value || "";
    this.close({
      saved: true,
      id,
      subject,
      objectApiName: this.formObject,
      mode: this.isLog ? "log" : undefined,
      kind: this.isLog ? this.logKind : undefined
    });
  }

  /** The form's own lightning-messages shows what went wrong; the dialog stays open. */
  handleError() {
    this.saving = false;
    this.disableClose = false;
  }

  handleCancel() {
    this.close();
  }
}
