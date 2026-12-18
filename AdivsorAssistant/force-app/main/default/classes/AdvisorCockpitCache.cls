/**
 * Session cache for the Advisor 360 Cockpit's last-contact rollup, the most expensive
 * read behind This week, the Overview and Household 360.
 *
 * - Session cache is per user, so a cached value never crosses users: it was read with
 *   the same user's sharing (USER_MODE) that will read it back.
 * - Entries live 15 minutes. Any cockpit write, and the Refresh button, retires every
 *   entry at once by bumping a generation number that is part of each key, so a write
 *   never has to work out which households it touched.
 * - Households and single accounts are cached under different prefixes: a household's
 *   entry is the rollup over its members, an account's is its own contact, so the same
 *   Id must never serve one as the other.
 * - Every cache call is guarded. With no partition, no capacity, or no session (async,
 *   some test contexts) the cockpit simply reads from the database, as before.
 */
public with sharing class AdvisorCockpitCache {
  /** A household: the rollup over the household and every member. */
  public static final String SCOPE_HOUSEHOLD = 'h';
  /** A Person or Business Account: its own contact only. */
  public static final String SCOPE_ACCOUNT = 'a';

  private static final String PARTITION = 'local.AdvisorCockpit';
  private static final String GEN_KEY = 'gen';
  /** Bumped when the entry format changes, so entries in the old format are ignored. */
  private static final String FORMAT = '2';
  private static final Integer TTL_SECONDS = 900;
  /** The generation outlives every entry (session cache maximum is 8 hours). */
  private static final Integer GEN_TTL_SECONDS = 28800;
  /** Stored for a record with no contact, so "never contacted" is cached too. */
  private static final String NEVER = '-';
  private static final String SEP = '|';
  /** The most keys one bulk get accepts. */
  @TestVisible
  private static final Integer BULK_GET_MAX = 10;

  /**
   * A record's latest contact, or every field null for "never contacted". The per-type
   * dates cover the last 365 days only and are null when that type was not used.
   */
  public class Entry {
    public Date activityDate;
    public String subject;
    public String kind;
    public Date lastCall;
    public Date lastEmail;
    public Date lastEvent;

    public Entry(Date activityDate, String subject) {
      this.activityDate = activityDate;
      this.subject = subject;
    }
  }

  private static Cache.SessionPartition partition() {
    try {
      return Cache.Session.getPartition(PARTITION);
    } catch (Exception e) {
      return null;
    }
  }

  private static String generation(Cache.SessionPartition p) {
    Object g = p.get(GEN_KEY);
    return g == null ? '0' : String.valueOf(g);
  }

  private static String key(String gen, String scope, Id recordId) {
    // Keys must be alphanumeric and at most 50 characters; this is under 35.
    return 'lc' + FORMAT + scope + gen + recordId;
  }

  /** Cached household entries for the households asked for. */
  public static Map<Id, Entry> lastContacts(Set<Id> householdIds) {
    return lastContacts(householdIds, SCOPE_HOUSEHOLD);
  }

  /** Cached entries for the records asked for. Records not cached are absent. */
  public static Map<Id, Entry> lastContacts(Set<Id> recordIds, String scope) {
    Map<Id, Entry> out = new Map<Id, Entry>();
    Cache.SessionPartition p = partition();
    if (p == null || recordIds == null || recordIds.isEmpty()) {
      return out;
    }
    try {
      String gen = generation(p);
      Map<String, Id> byKey = new Map<String, Id>();
      for (Id recordId : recordIds) {
        byKey.put(key(gen, scope, recordId), recordId);
      }
      // A bulk get accepts at most BULK_GET_MAX keys and throws above that, so the keys
      // are read in batches. One unbatched get of a whole book failed silently and made
      // every list recompute the rollup.
      Set<String> batch = new Set<String>();
      for (String k : byKey.keySet()) {
        batch.add(k);
        if (batch.size() == BULK_GET_MAX) {
          collect(p.get(batch), byKey, out);
          batch = new Set<String>();
        }
      }
      if (!batch.isEmpty()) {
        collect(p.get(batch), byKey, out);
      }
    } catch (Exception e) {
      out.clear();
    }
    return out;
  }

  private static void collect(
    Map<String, Object> found,
    Map<String, Id> byKey,
    Map<Id, Entry> out
  ) {
    for (String k : found.keySet()) {
      Object v = found.get(k);
      if (v != null) {
        out.put(byKey.get(k), decode(String.valueOf(v)));
      }
    }
  }

  /**
   * A cached text value (for example the households in a book, encoded by the caller),
   * or null when it is not cached. `name` is the caller's alphanumeric key, at most 32
   * characters.
   */
  public static String text(String name) {
    Cache.SessionPartition p = partition();
    if (p == null || String.isBlank(name)) {
      return null;
    }
    try {
      Object v = p.get(setKey(generation(p), name));
      return v == null ? null : String.valueOf(v);
    } catch (Exception e) {
      return null;
    }
  }

  /** Stores a text value under the caller's name for 15 minutes; see text. */
  public static void putText(String name, String value) {
    Cache.SessionPartition p = partition();
    if (p == null || String.isBlank(name) || value == null) {
      return;
    }
    try {
      p.put(setKey(generation(p), name), value, TTL_SECONDS);
    } catch (Exception e) {
      // A value too large for the partition only costs speed.
      return;
    }
  }

  private static String setKey(String gen, String name) {
    // 'tx' + FORMAT + generation (13 digits) + name (<= 32) stays under 50.
    return 'tx' + FORMAT + gen + name;
  }

  /** Stores household entries; see the scoped overload. */
  public static void putLastContacts(Set<Id> asked, Map<Id, Entry> found) {
    putLastContacts(asked, found, SCOPE_HOUSEHOLD);
  }

  /**
   * Stores the computed rollup for every record asked for: those in `found` with their
   * contact, the rest as "never contacted".
   */
  public static void putLastContacts(
    Set<Id> asked,
    Map<Id, Entry> found,
    String scope
  ) {
    Cache.SessionPartition p = partition();
    if (p == null || asked == null || asked.isEmpty()) {
      return;
    }
    try {
      String gen = generation(p);
      for (Id recordId : asked) {
        Entry e = found == null ? null : found.get(recordId);
        p.put(key(gen, scope, recordId), encode(e), TTL_SECONDS);
      }
    } catch (Exception e) {
      // A full or missing cache only costs speed, never correctness.
      return;
    }
  }

  /** Retires every cached entry for this user; called after any cockpit write. */
  public static void invalidate() {
    Cache.SessionPartition p = partition();
    if (p == null) {
      return;
    }
    try {
      // A timestamp, not a counter: if the generation key ever expires and falls
      // back to '0', a later bump can never land on a generation still holding entries.
      p.put(
        GEN_KEY,
        String.valueOf(System.currentTimeMillis()),
        GEN_TTL_SECONDS
      );
    } catch (Exception e) {
      return;
    }
  }

  /** date|kind|call|email|event|subject; the subject goes last because it may hold '|'. */
  @TestVisible
  private static String encode(Entry e) {
    if (e == null || e.activityDate == null) {
      return NEVER;
    }
    return String.join(
      new List<String>{
        String.valueOf(e.activityDate),
        e.kind == null ? '' : e.kind,
        dateText(e.lastCall),
        dateText(e.lastEmail),
        dateText(e.lastEvent),
        e.subject == null ? '' : e.subject
      },
      SEP
    );
  }

  @TestVisible
  private static Entry decode(String raw) {
    if (String.isBlank(raw) || raw == NEVER) {
      return new Entry(null, null);
    }
    List<String> parts = raw.split('\\' + SEP, 6);
    Entry e = new Entry(Date.valueOf(parts[0]), null);
    if (parts.size() < 6) {
      // Not this format: treat as a date-only entry rather than failing the read.
      return e;
    }
    e.kind = String.isBlank(parts[1]) ? null : parts[1];
    e.lastCall = toDate(parts[2]);
    e.lastEmail = toDate(parts[3]);
    e.lastEvent = toDate(parts[4]);
    e.subject = String.isBlank(parts[5]) ? null : parts[5];
    return e;
  }

  private static String dateText(Date d) {
    return d == null ? '' : String.valueOf(d);
  }

  private static Date toDate(String raw) {
    return String.isBlank(raw) ? null : Date.valueOf(raw);
  }
}
