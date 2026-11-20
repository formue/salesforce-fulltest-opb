import { LightningElement, api, wire } from "lwc";
import { trapTab } from "c/cockpitFormat";
import getTaskStatuses from "@salesforce/apex/AdvisorCockpitService.getTaskStatuses";

const LABELS = {
  title: "Update task",
  help: "Changes save straight to the task. The queue updates when you save.",
  subject: "Subject",
  status: "Status",
  due: "Due date",
  owner: "Assigned to",
  notes: "Notes",
  save: "Save",
  cancel: "Cancel",
  complete: "Mark complete",
  needSubject: "A task needs a subject."
};

const COMPLETED = "Completed";

/**
 * Quick update for a task, so an overdue item can be dealt with without leaving the
 * queue. Reschedule, re-word, reassign or close — the four things an advisor actually
 * does to an overdue task.
 */
export default class CockpitTaskEdit extends LightningElement {
  @api open = false;
  @api saving = false;
  @api task;

  subject = "";
  status = "";
  dueDate = "";
  notes = "";
  ownerId = "";
  validation;
  _loadedFor;

  @wire(getTaskStatuses)
  statuses;

  get labels() {
    return LABELS;
  }

  get statusOptions() {
    return (this.statuses?.data || []).map((o) => ({
      label: o.label,
      value: o.value
    }));
  }

  /** Seed the form from the task the first time it is shown for that record. */
  renderedCallback() {
    if (!this.open || !this.task) {
      return;
    }
    if (this._loadedFor === this.task.id) {
      return;
    }
    this._loadedFor = this.task.id;
    this.subject = this.task.name || "";
    this.notes = this.task.notes || "";
    this.status = this.task.status || "";
    this.dueDate = this.task.dueDate || "";
    this.ownerId = this.task.ownerId || "";
    this.validation = undefined;
    // A dialog that opens without focus is invisible to a keyboard user.
    const first = this.template.querySelector("lightning-input");
    if (first) {
      first.focus();
    }
  }

  handleSubject(event) {
    this.subject = event.target.value;
    this.validation = undefined;
  }

  handleStatus(event) {
    this.status = event.detail.value;
  }

  handleDue(event) {
    this.dueDate = event.target.value;
  }

  handleNotes(event) {
    this.notes = event.target.value;
  }

  handleOwner(event) {
    // lightning-record-picker reports the pick as detail.recordId; reading only
    // detail.value dropped every reassignment.
    const picked = event.detail.recordId ?? event.detail.value;
    this.ownerId = Array.isArray(picked) ? picked[0] : picked;
  }

  emitSave(status) {
    if (!this.subject.trim()) {
      this.validation = LABELS.needSubject;
      return;
    }
    this.dispatchEvent(
      new CustomEvent("savetask", {
        detail: {
          taskId: this.task.id,
          subject: this.subject.trim(),
          status: status || this.status,
          dueDate: this.dueDate || null,
          description: this.notes,
          ownerId: this.ownerId
        }
      })
    );
  }

  handleSave() {
    this.emitSave();
  }

  /** The commonest action on an overdue task, so it gets its own button. */
  handleComplete() {
    this.emitSave(COMPLETED);
  }

  handleCancel() {
    this._loadedFor = undefined;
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

  @api
  reset() {
    this._loadedFor = undefined;
    this.validation = undefined;
  }
}
