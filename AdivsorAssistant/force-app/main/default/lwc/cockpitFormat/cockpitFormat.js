/**
 * Shared formatting for the Advisor 360 Cockpit.
 *
 * Lifted out of cockpitBoard once a third component needed it. Values arrive from Apex
 * raw with a `kind`, and are formatted here rather than server-side, so the Apex stays
 * free of presentation.
 *
 * Locale and currency come from the running user (`@salesforce/i18n/*`) rather than a
 * hardcoded nb-NO/NOK, so a Swedish advisor on formue.se reads their own money and dates.
 */
import locale from "@salesforce/i18n/locale";
import currency from "@salesforce/i18n/currency";

const money = new Intl.NumberFormat(locale, {
  style: "currency",
  currency,
  notation: "compact",
  maximumFractionDigits: 1
});

const moneyFull = new Intl.NumberFormat(locale, {
  style: "currency",
  currency,
  maximumFractionDigits: 0
});

const EM_DASH = "—";

export function fmtMoney(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  return money.format(value);
}

export function fmtMoneyFull(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  return moneyFull.format(value);
}

export function fmtDate(value) {
  if (!value) {
    return null;
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "2-digit"
  }).format(d);
}

/** A meeting needs its time as well as its day. */
export function fmtDateTime(value) {
  if (!value) {
    return null;
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(d);
}

/**
 * One readable message from any error the cockpit can receive. Apex errors carry
 * `body.message`; LDS writes (updateRecord) carry `body.output.errors` and
 * `body.output.fieldErrors` instead — a validation rule's text lives there, and reading
 * only `body.message` would show the advisor "An error occurred" for every one of them.
 */
export function errorMessage(error) {
  const body = error?.body;
  const output = body?.output;
  const pageError = output?.errors?.[0]?.message;
  if (pageError) {
    return pageError;
  }
  const fieldErrors = output?.fieldErrors
    ? Object.values(output.fieldErrors).flat()
    : [];
  if (fieldErrors.length && fieldErrors[0]?.message) {
    return fieldErrors[0].message;
  }
  return body?.message || error?.message || "Unknown error";
}

export function fmtNumber(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  // Scores come back with full float precision (11.111019172451709); nobody needs that.
  const n = Number(value);
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** Format one raw value by the `kind` Apex tagged it with. Falls back to the em dash. */
export function fmtByKind(value, kind) {
  let out = null;
  if (kind === "money") {
    out = fmtMoney(value);
  } else if (kind === "date") {
    out = fmtDate(value);
  } else if (kind === "number") {
    out = fmtNumber(value);
  } else if (kind === "percent") {
    out = value === null || value === undefined ? null : `${fmtNumber(value)}%`;
  } else {
    out =
      value === null || value === undefined || value === ""
        ? null
        : String(value);
  }
  return out === null ? EM_DASH : out;
}

/**
 * "Almost 2 years ago" rather than "686 d". At these gaps the exact day count is noise —
 * what an advisor needs is the order of magnitude. The precise date goes in the tooltip,
 * so nothing is lost.
 */
export function fmtRelativeDays(days) {
  if (days === null || days === undefined) {
    return null;
  }
  const n = Math.round(days);
  if (n < 0) {
    return "in the future";
  }
  if (n === 0) {
    return "today";
  }
  if (n === 1) {
    return "yesterday";
  }
  if (n < 7) {
    return `${n} days ago`;
  }
  if (n < 31) {
    const w = Math.round(n / 7);
    return w === 1 ? "last week" : `${w} weeks ago`;
  }
  if (n < 365) {
    const m = Math.round(n / 30);
    return m === 1 ? "last month" : `${m} months ago`;
  }
  const years = n / 365;
  if (years < 1.25) {
    return "about a year ago";
  }
  if (years < 1.75) {
    return "over a year ago";
  }
  if (years < 2.25) {
    return "almost 2 years ago";
  }
  return `over ${Math.floor(years)} years ago`;
}

/** The same idea forwards: how long until something falls due. */
export function fmtRelativeDue(days) {
  if (days === null || days === undefined) {
    return null;
  }
  const n = Math.round(days);
  if (n > 0) {
    return `${fmtRelativeDays(n)} — overdue`;
  }
  const ahead = Math.abs(n);
  if (ahead === 0) {
    return "due today";
  }
  if (ahead === 1) {
    return "due tomorrow";
  }
  if (ahead < 31) {
    return `due in ${ahead} days`;
  }
  const m = Math.round(ahead / 30);
  return `due in ${m === 1 ? "a month" : m + " months"}`;
}

export function initialsOf(name) {
  if (!name) {
    return "?";
  }
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p.charAt(0).toUpperCase()).join("");
}

/**
 * Keep Tab focus within a custom dialog's shadow root. The cockpit's three dialogs are
 * hand-rolled (not LightningModal), so the trap that a modal would give for free is done
 * here: Tab off the last control wraps to the first, and Shift+Tab off the first wraps to
 * the last.
 */
export function trapTab(template, event) {
  const nodes = template.querySelectorAll(
    'a[href],button,lightning-button,lightning-input,lightning-textarea,lightning-combobox,lightning-record-picker,[tabindex]:not([tabindex="-1"])'
  );
  const focusables = Array.prototype.filter.call(nodes, (el) => !el.disabled);
  if (focusables.length === 0) {
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = template.activeElement;
  if (event.shiftKey && (active === first || !active)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

/** True when the click should be left to the browser (new tab, new window, middle-click). */
export function isModifiedClick(event) {
  return !!(
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey ||
    (typeof event.button === "number" && event.button !== 0)
  );
}

export const DASH = EM_DASH;

/** The user's currency code, for base components (lightning-datatable) that format it. */
export const CURRENCY = currency;

/**
 * Contact health as a standard icon + colour + words, one source for every place that
 * shows it. Colour is never the only signal: the icon shape and the label differ too.
 */
const HEALTH = {
  never: {
    icon: "utility:error",
    variant: "error",
    label: "Never contacted"
  },
  critical: {
    icon: "utility:warning",
    variant: "error",
    label: "Long overdue"
  },
  overdue: { icon: "utility:clock", variant: "warning", label: "Overdue" },
  ok: { icon: "utility:success", variant: "success", label: "In touch" }
};

export function contactHealth(status) {
  return HEALTH[status] || HEALTH.ok;
}
