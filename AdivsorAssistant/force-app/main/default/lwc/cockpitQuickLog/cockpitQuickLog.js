import { LightningElement, api } from "lwc";
import { trapTab } from "c/cockpitFormat";

const LABELS = {
  title: "Log a touchpoint",
  help: "Recorded as a completed task against this record, and it resets the contact clock.",
  subject: "What happened",
  subjectPlaceholder: "Called, left voicemail…",
  note: "Notes",
  notePlaceholder: "Anything worth remembering next time.",
  save: "Save touchpoint",
  cancel: "Cancel",
  saving: "Saving…",
  needSubject: "Say what happened before saving.",
  close: "Close",
  typeLegend: "Quick type",
  linkedTo: "Linked to",
  needLink: "Choose who this touchpoint is linked to."
};

/** One-tap touchpoint types that prefill the subject, so logging a call takes seconds. */
const QUICK_TYPES = ["Call", "Meeting", "Email", "Voicemail"];

/**
 * The cockpit's one write, as a dialog.
 *
 * It began as a permanent panel in the right-hand column, which took vertical space on
 * every screen and mostly read "pick something from the queue". Logging is an action, so
 * it is now a button that opens this.
 *
 * Two tasks were created org-wide in the last seven days, so every "never contacted" the
 * queue surfaces is partly an artefact of nothing being recorded. Ranking that neglect
 * more cleverly does not reduce it; letting an advisor log a call does.
 */
export default class CockpitQuickLog extends LightningElement {
  @api recordId;
  @api recordLabel;
  @api saving = false;
  @api open = false;
  /**
   * Household and members to choose from. When given, the advisor must pick one: a call
   * with Kari is logged on Kari, not dumped on the household. Absent for a single record.
   */
  @api linkOptions;

  subject = "";
  note = "";
  linkedId;
  linkInvalid = false;
  validation;

  get labels() {
    return LABELS;
  }

  get hasLinks() {
    return Array.isArray(this.linkOptions) && this.linkOptions.length > 0;
  }

  handleLink(event) {
    this.linkedId = event.detail.value;
    this.linkInvalid = false;
    if (this.validation === LABELS.needLink) {
      this.validation = undefined;
    }
  }

  get quickTypes() {
    return QUICK_TYPES.map((t) => ({ key: t, label: t }));
  }

  get disabled() {
    return this.saving || !this.recordId;
  }

  /** A quick type prefills the subject and focuses the field so a note can follow. */
  handleQuickType(event) {
    this.subject = event.currentTarget.dataset.type;
    this.validation = undefined;
    const field = this.template.querySelector("lightning-input");
    if (field) {
      field.focus();
    }
  }

  handleSubject(event) {
    this.subject = event.target.value;
    this.validation = undefined;
  }

  handleNote(event) {
    this.note = event.target.value;
  }

  handleSave() {
    if (this.hasLinks && !this.linkedId) {
      this.linkInvalid = true;
      this.validation = LABELS.needLink;
      return;
    }
    if (!this.subject.trim()) {
      // A touchpoint with no description is worse than none: it resets the clock while
      // telling the next person nothing.
      this.validation = LABELS.needSubject;
      return;
    }
    this.dispatchEvent(
      new CustomEvent("logtouchpoint", {
        detail: {
          recordId: this.hasLinks ? this.linkedId : this.recordId,
          subject: this.subject.trim(),
          note: this.note
        }
      })
    );
  }

  handleCancel() {
    this.reset();
    this.dispatchEvent(new CustomEvent("close"));
  }

  /** Escape must always get you out of a dialog; Tab must stay inside it. */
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

  /** Ctrl/Cmd+Enter saves without reaching for the mouse — logging is the hot path. */
  handleFormKeydown(event) {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      this.handleSave();
    }
  }

  renderedCallback() {
    if (!this.open) {
      this._focused = false;
      return;
    }
    if (this._focused) {
      return;
    }
    const first = this.template.querySelector("lightning-input");
    if (first) {
      first.focus();
      this._focused = true;
    }
  }

  /** Called by the container once the save has actually succeeded. */
  @api
  reset() {
    this.subject = "";
    this.note = "";
    this.linkedId = undefined;
    this.linkInvalid = false;
    this.validation = undefined;
  }
}
