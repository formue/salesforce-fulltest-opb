import { LightningElement, api } from "lwc";
import currentUserId from "@salesforce/user/Id";
import { trapTab } from "c/cockpitFormat";

const LABELS = {
  title: "New task",
  help: "Created as an open task. It shows in Tasks & meetings as soon as it saves.",
  linkedTo: "Linked to",
  subject: "Subject",
  subjectPlaceholder: "Send the proposal, book the annual review…",
  due: "Due date",
  owner: "Assigned to",
  notes: "Notes",
  save: "Create task",
  cancel: "Cancel",
  needLink: "Choose who this task is linked to.",
  needSubject: "A task needs a subject."
};

/** Dates as the date input wants them: yyyy-mm-dd in the user's own day. */
const isoDay = (d) => {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * Create a task from Household 360 without leaving the cockpit. The advisor must say who
 * it is linked to — the household or one member — because a task on the wrong person is
 * invisible on the right one. Everything else has a sensible default: due in a week,
 * assigned to yourself, status and priority left to the org.
 */
export default class CockpitTaskCreate extends LightningElement {
  @api open = false;
  @api saving = false;
  @api householdName;
  @api linkOptions = [];
  /** A failed save, shown in the dialog rather than lost in a toast. */
  @api error;

  linkedId;
  linkInvalid = false;
  subject = "";
  dueDate = "";
  ownerId = currentUserId;
  notes = "";
  validation;
  _seeded = false;

  get labels() {
    return LABELS;
  }

  get message() {
    return this.validation || this.error;
  }

  renderedCallback() {
    if (!this.open) {
      this._seeded = false;
      return;
    }
    if (this._seeded) {
      return;
    }
    this._seeded = true;
    this.seed();
    // Focus the first choice: who it is for comes before what it is.
    const first = this.template.querySelector("c-cockpit-link-picker");
    if (first) {
      first.focus();
    }
  }

  seed() {
    const due = new Date();
    due.setDate(due.getDate() + 7);
    this.linkedId = undefined;
    this.linkInvalid = false;
    this.subject = "";
    this.dueDate = isoDay(due);
    this.ownerId = currentUserId;
    this.notes = "";
    this.validation = undefined;
  }

  handleLink(event) {
    this.linkedId = event.detail.value;
    this.linkInvalid = false;
    this.validation = undefined;
  }

  handleSubject(event) {
    this.subject = event.target.value;
    this.validation = undefined;
  }

  handleDue(event) {
    this.dueDate = event.target.value;
  }

  handleOwner(event) {
    const picked = event.detail.recordId ?? event.detail.value;
    this.ownerId = Array.isArray(picked) ? picked[0] : picked;
  }

  handleNotes(event) {
    this.notes = event.target.value;
  }

  handleSave() {
    if (!this.linkedId) {
      this.linkInvalid = true;
      this.validation = LABELS.needLink;
      return;
    }
    if (!this.subject.trim()) {
      this.validation = LABELS.needSubject;
      return;
    }
    this.dispatchEvent(
      new CustomEvent("createtask", {
        detail: {
          linkedId: this.linkedId,
          subject: this.subject.trim(),
          dueDate: this.dueDate || null,
          description: this.notes,
          ownerId: this.ownerId || null
        }
      })
    );
  }

  handleCancel() {
    this.dispatchEvent(new CustomEvent("close"));
  }

  handleKeydown(event) {
    if (event.key === "Escape") {
      event.stopPropagation();
      this.handleCancel();
      return;
    }
    if (event.key === "Tab") {
      trapTab(this.template, event);
    }
  }

  /** Ctrl/Cmd+Enter creates, as in the log dialog. */
  handleFormKeydown(event) {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      this.handleSave();
    }
  }
}
