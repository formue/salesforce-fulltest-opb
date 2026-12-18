/**
 * Shared formatting for the Advisor 360 Cockpit.
 *
 * Shared by every cockpit component. Values arrive from Apex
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

const count = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });

/** A whole count in the user's own grouping ("1 204" in Norway, "1,204" in the US). */
export function fmtCount(value) {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  return count.format(value);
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

/**
 * Which sections an advisor has folded away, as { key: true }. A display preference,
 * not client data, so it is kept across sessions in localStorage. Storage can throw
 * (private windows, previews), and a preference must never break render.
 */
export function readCollapsed(storageKey) {
  try {
    const raw = window.localStorage?.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function writeCollapsed(storageKey, collapsed) {
  try {
    // Only the folded ones are kept, so the stored list stays short.
    const folded = Object.keys(collapsed || {}).filter((k) => collapsed[k]);
    const value = {};
    folded.forEach((k) => {
      value[k] = true;
    });
    window.localStorage?.setItem(storageKey, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

/** What a section's fold toggle needs: open or not, aria-expanded and its chevron. */
export function foldState(collapsed, key) {
  const open = !collapsed?.[key];
  return {
    open,
    expanded: open ? "true" : "false",
    chevron: open ? "utility:chevrondown" : "utility:chevronright"
  };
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
  review: { icon: "utility:event", variant: "warning", label: "Review due" },
  ok: { icon: "utility:success", variant: "success", label: "In touch" }
};

export function contactHealth(status) {
  return HEALTH[status] || HEALTH.ok;
}

/**
 * One definition per cockpit record type: its standard Salesforce icon, its Salesforce
 * object name (singular and plural) and its colour. Every list, card, badge and panel
 * reads it from here, so an opportunity is green and called "Opportunity" in every tab.
 *
 * `tone` names a `.c360-tone_<tone>` class in the shared `c/cockpitTone` stylesheet.
 * The keys are the record types Apex sends (`prospect` is a Lead, `mandate` an
 * Opportunity); only the words and colours shown to the advisor changed.
 */
const RECORD_KIND = {
  household: {
    icon: "standard:household",
    label: "Household",
    plural: "Households",
    tone: "household"
  },
  person: {
    icon: "standard:person_account",
    label: "Person Account",
    plural: "Person Accounts",
    tone: "person"
  },
  business: {
    icon: "standard:account",
    label: "Business Account",
    plural: "Business Accounts",
    tone: "business"
  },
  prospect: {
    icon: "standard:lead",
    label: "Lead",
    plural: "Leads",
    tone: "prospect"
  },
  mandate: {
    icon: "standard:opportunity",
    label: "Opportunity",
    plural: "Opportunities",
    tone: "mandate"
  },
  task: {
    icon: "standard:task",
    label: "Task",
    plural: "Tasks",
    tone: "task"
  },
  event: {
    icon: "standard:event",
    label: "Event",
    plural: "Events",
    tone: "event"
  }
};

/** Other names the same types arrive under (link options, timeline kinds). */
const KIND_ALIAS = {
  company: "business",
  lead: "prospect",
  opportunity: "mandate",
  meeting: "event"
};

export function recordKind(type) {
  return (
    RECORD_KIND[type] || RECORD_KIND[KIND_ALIAS[type]] || RECORD_KIND.household
  );
}

/** The tone class for a record type, e.g. `c360-tone_mandate`. */
export function toneClass(type) {
  return `c360-tone_${recordKind(type).tone}`;
}

// ── Contact by type ─────────────────────────────────────────────────────────

/** What a contact was, as Apex sends it: call, email, event or other. */
const CONTACT_KIND = {
  call: { label: "Call", icon: "utility:call" },
  email: { label: "Email", icon: "utility:email" },
  event: { label: "Event", icon: "utility:event" },
  other: { label: "Activity", icon: "utility:activity" }
};

export function contactKind(kind) {
  return CONTACT_KIND[kind] || null;
}

/**
 * The contact types, in the order they are listed. Each names the row field holding the
 * days since that type, so the lists and the household header read them the same way.
 */
export const CONTACT_TYPES = [
  { value: "call", label: "Call", field: "lastCallDays" },
  { value: "event", label: "Event", field: "lastEventDays" },
  { value: "email", label: "Email", field: "lastEmailDays" }
];

/**
 * "Call 3 months ago · Event over a year ago · Email never". The per-type dates only reach
 * back 365 days, so a type not used inside the window reads "not in 12 months" — unless
 * there has never been any contact at all, when every type is honestly "never".
 */
export function contactTypeParts(row) {
  const neverContacted =
    row?.attentionDays === null || row?.attentionDays === undefined;
  return CONTACT_TYPES.map((t) => {
    const days = row ? row[t.field] : undefined;
    let when;
    if (typeof days === "number") {
      when = fmtRelativeDays(days);
    } else {
      when = neverContacted ? "never" : "not in 12 months";
    }
    return {
      key: t.value,
      label: t.label,
      icon: CONTACT_KIND[t.value].icon,
      when,
      text: `${t.label} ${when}`,
      used: typeof days === "number"
    };
  });
}

/** Recency choices for customers; '' is everything. Apex filters on the same keys. */
export const RECENCY_OPTIONS = [
  { value: "nc3m", label: "Not contacted in 3 months", days: 90 },
  { value: "nc6m", label: "Not contacted in 6 months", days: 180 },
  { value: "nc12m", label: "Not contacted in 12 months", days: 365 },
  { value: "", label: "All customers", days: null }
];

/** The default recency filter: who has gone a quarter without contact. */
export const DEFAULT_RECENCY = "nc3m";

/** Days since the last contact of one type ('' for any type), from a list row. */
export function daysSinceOfType(row, type) {
  if (!type) {
    return row?.attentionDays;
  }
  const t = CONTACT_TYPES.find((c) => c.value === type);
  return t ? row?.[t.field] : row?.attentionDays;
}

/** Whether a customer row is outside a recency choice; mirrors Apex `passesRecency`. */
export function passesRecency(row, recency, type) {
  const opt = RECENCY_OPTIONS.find((o) => o.value === recency);
  if (!opt || opt.days === null) {
    return true;
  }
  const days = daysSinceOfType(row, type);
  return days === null || days === undefined || days > opt.days;
}

// ── Annual review ───────────────────────────────────────────────────────────

/**
 * How far ahead an annual review counts as "due soon": amber in every view, and the
 * horizon of This week's "Annual reviews due" group (REVIEW_HORIZON_DAYS in Apex).
 */
export const REVIEW_SOON_DAYS = 45;

/**
 * The annual review (Doc expires) as one display shape. `days` is days left, negative
 * once the documentation has expired and trading is blocked; null when none is recorded.
 */
export function reviewInfo(days, date, source) {
  if (days === null || days === undefined) {
    return {
      recorded: false,
      variant: "none",
      text: "Annual review not recorded",
      short: "Not recorded",
      title: "No annual review documentation is recorded"
    };
  }
  let variant = "ok";
  let short;
  if (days < 0) {
    variant = "expired";
    short = `Expired ${fmtRelativeDays(-days)}`;
  } else if (days === 0) {
    variant = "soon";
    short = "Expires today";
  } else {
    variant = days <= REVIEW_SOON_DAYS ? "soon" : "ok";
    short = `Due in ${days} days`;
  }
  const when = fmtDate(date);
  const whose = source ? ` (${source})` : "";
  return {
    recorded: true,
    variant,
    short,
    text: `Annual review ${short.toLowerCase()}`,
    title: `${
      days < 0 ? "Expired" : "Due"
    } ${when || ""}${whose}${days < 0 ? " — trading is blocked until the review is done" : ""}`.trim(),
    dateText: when
  };
}

/** Annual review filters; each keeps rows whose review matches. */
export const REVIEW_OPTIONS = [
  { value: "", label: "Any annual review" },
  { value: "expired", label: "Expired" },
  { value: "d45", label: "Due within 45 days" },
  { value: "d60", label: "Due within 60 days" },
  { value: "d90", label: "Due within 90 days" },
  { value: "none", label: "Not recorded" }
];

export function passesReview(row, filter) {
  const d = row?.reviewDays;
  const has = typeof d === "number";
  switch (filter) {
    case "expired":
      return has && d < 0;
    case "d45":
      return has && d <= REVIEW_SOON_DAYS;
    case "d60":
      return has && d <= 60;
    case "d90":
      return has && d <= 90;
    case "none":
      return !has;
    default:
      return true;
  }
}

/** Sort choices shared by the Overview and the household list. */
export const SORT_OPTIONS = [
  { value: "", label: "Needs contact" },
  { value: "review", label: "Annual review due soonest" },
  { value: "value", label: "Value" },
  { value: "name", label: "Name" }
];

/** A stable sort of list rows; '' keeps Apex's own "needs contact" order. */
export function sortRows(rows, sort) {
  if (!sort) {
    return rows;
  }
  const keyed = rows.map((r, i) => ({ r, i }));
  const num = (v) => (typeof v === "number" ? v : null);
  keyed.sort((a, b) => {
    let cmp = 0;
    if (sort === "review") {
      const x = num(a.r.reviewDays);
      const y = num(b.r.reviewDays);
      if (x === null && y !== null) {
        cmp = 1;
      } else if (y === null && x !== null) {
        cmp = -1;
      } else if (x !== null && y !== null) {
        cmp = x - y;
      }
    } else if (sort === "value") {
      const x = num(a.r.value) ?? num(a.r.amount) ?? -1;
      const y = num(b.r.value) ?? num(b.r.amount) ?? -1;
      cmp = y - x;
    } else if (sort === "name") {
      cmp = (a.r.name || "").localeCompare(b.r.name || "", locale);
    }
    return cmp || a.i - b.i;
  });
  return keyed.map((k) => k.r);
}

// ── Birthdays ───────────────────────────────────────────────────────────────

/** "Turns 60 · Sat 3 Jan (in 20 days)". */
export function birthdayText(inDays, turningAge, nextBirthday) {
  if (inDays === null || inDays === undefined) {
    return "";
  }
  let when;
  if (inDays === 0) {
    when = "today";
  } else if (inDays === 1) {
    when = "tomorrow";
  } else {
    when = `in ${inDays} days`;
  }
  let day = "";
  if (nextBirthday) {
    const d = new Date(`${String(nextBirthday).substring(0, 10)}T12:00:00`);
    if (!Number.isNaN(d.getTime())) {
      day = new Intl.DateTimeFormat(locale, {
        weekday: "short",
        day: "numeric",
        month: "short"
      }).format(d);
    }
  }
  const turns = typeof turningAge === "number" ? `Turns ${turningAge} · ` : "";
  return `${turns}${day ? day + " " : ""}(${when})`;
}

/**
 * An opportunity's stage as one display shape, shared by the Overview and Pipeline so a
 * stage reads the same in both: the stage name, its probability as a bar and a
 * percentage, and how long the deal has sat in that stage. Probability and days in
 * stage are each optional; a missing one is left out, never shown as a blank or zero.
 */
export function stageInfo(stage, probability, daysInStage) {
  if (!stage) {
    return null;
  }
  const hasProbability =
    probability !== null && probability !== undefined && !isNaN(probability);
  const pct = hasProbability
    ? Math.max(0, Math.min(100, Math.round(Number(probability))))
    : null;
  let daysText = "";
  if (daysInStage !== null && daysInStage !== undefined) {
    daysText =
      daysInStage === 0 ? "Entered today" : `${daysInStage} d in stage`;
  }
  return {
    name: stage,
    hasProbability,
    probabilityText: hasProbability ? `${pct}%` : "",
    probabilityLabel: hasProbability ? `${pct}% probability` : "",
    probabilityStyle: hasProbability ? `width:${pct}%` : "",
    daysText
  };
}

/**
 * The nearest ancestor that scrolls — the modal body in Modal mode — or null when the
 * page itself scrolls. Walks out through shadow roots; any failure (another namespace's
 * DOM, a missing API) falls back to null, which means "use the window".
 */
export function scrollParentOf(host) {
  try {
    let node = host;
    for (let i = 0; node && i < 60; i++) {
      node = node.parentElement || node.getRootNode?.()?.host || null;
      if (
        !node ||
        node === document.body ||
        node === document.documentElement
      ) {
        return null;
      }
      const overflow = window.getComputedStyle(node).overflowY;
      if (
        (overflow === "auto" ||
          overflow === "scroll" ||
          overflow === "overlay") &&
        node.clientHeight > 0
      ) {
        return node;
      }
    }
  } catch {
    /* fall back to the window */
  }
  return null;
}

/**
 * How tall a panel's columns may be, in px, so that with the panel scrolled to the top of
 * the visible area they end just above its bottom: the visible height (the modal body,
 * or the window) less what sits above the columns inside the panel and a small gap.
 *
 * It depends only on the panel itself, never on the page header, figures or banner
 * above it — those used to be measured while still settling, which left the columns at
 * their minimum with empty space underneath. Undefined when there is nothing to measure.
 */
export function fitColumnHeight(
  host,
  panel,
  column,
  { gap = 24, min = 352 } = {}
) {
  if (!panel || !column) {
    return undefined;
  }
  const scroller = scrollParentOf(host);
  const visible = scroller ? scroller.clientHeight : window.innerHeight || 0;
  if (!visible) {
    return undefined;
  }
  const offset =
    column.getBoundingClientRect().top - panel.getBoundingClientRect().top;
  return Math.max(Math.round(visible - offset - gap), min);
}

/**
 * Re-run `callback` whenever the visible area the columns fit into changes size (the
 * modal body as it opens, the window as it resizes). Returns a function that stops it.
 * Without ResizeObserver (Jest), it is a no-op.
 */
export function watchScroller(host, callback) {
  if (typeof ResizeObserver !== "function") {
    return () => {};
  }
  const scroller = scrollParentOf(host);
  if (!scroller) {
    return () => {};
  }
  const observer = new ResizeObserver(() => callback());
  observer.observe(scroller);
  return () => observer.disconnect();
}
