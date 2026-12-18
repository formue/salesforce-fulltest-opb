import { LightningElement, api } from "lwc";

const LABELS = {
  log: "Log call",
  task: "New task",
  logFor: "Log call: {0}",
  taskFor: "New task: {0}"
};

/**
 * Log call and New task on a list row, so the two most common actions take one click
 * without opening the side panel first.
 *
 * Sits next to the row's own select button, never inside it (a button inside a button is
 * invalid and unreachable by keyboard). The list that hosts it decides when it shows: on
 * hover or keyboard focus, and always on touch screens.
 *
 * Raises one `rowaction` event — bubbling and composed, so the cockpit container hears it
 * from any list without each list re-dispatching it.
 */
export default class CockpitRowActions extends LightningElement {
  /** The row's record, passed back in the `rowaction` event. */
  @api recordId;
  /** Cockpit record type of the row. */
  @api recordType;
  /** The row's name, for the dialogs and for screen readers. */
  @api label;

  get logText() {
    return LABELS.logFor.replace("{0}", this.label || "");
  }

  get taskText() {
    return LABELS.taskFor.replace("{0}", this.label || "");
  }

  get logTitle() {
    return LABELS.log;
  }

  get taskTitle() {
    return LABELS.task;
  }

  emit(action) {
    this.dispatchEvent(
      new CustomEvent("rowaction", {
        bubbles: true,
        composed: true,
        detail: {
          action,
          id: this.recordId,
          type: this.recordType,
          label: this.label
        }
      })
    );
  }

  handleLog(event) {
    event.stopPropagation();
    this.emit("log");
  }

  handleTask(event) {
    event.stopPropagation();
    this.emit("task");
  }
}
