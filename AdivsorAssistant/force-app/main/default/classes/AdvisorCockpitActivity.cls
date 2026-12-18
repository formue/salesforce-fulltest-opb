/**
 * Past activity for the Advisor 360 Cockpit: every read of logged calls, emails, tasks
 * and events goes through this class.
 *
 * In the org it reads the ActivityHistories child relationship, the only read that
 * reaches activity archived after 365 days (about 44% of Tasks in this org). Records
 * with no activity at all (LastActivityDate empty) are skipped, which saves the heavier
 * subquery.
 *
 * In Apex tests it reads the Task and Event tables instead. Test data is never old enough
 * to be archived, so both reads return the same rows, but an ActivityHistories subquery
 * in test context crashes inside Salesforce (UNKNOWN_EXCEPTION, java.lang.AssertionError
 * "Shouldn't reach this point") and takes the whole test class down with it. The real
 * ActivityHistories read is covered on its own by AdvisorCockpitActivityArchiveTest.
 *
 * Every read runs WITH USER_MODE, so it returns only activity the user may see.
 */
public with sharing class AdvisorCockpitActivity {
  /** Parents per ActivityHistories query; the relationship parent-row ceiling binds. */
  private static final Integer PARENT_CHUNK = 500;

  /** Row ceiling for the Task and Event reads used in tests. */
  private static final Integer TABLE_LIMIT = 10000;

  /** Parent objects that carry ActivityHistories and are read by the cockpit. */
  private static final Set<String> PARENT_OBJECTS = new Set<String>{
    'Account',
    'Lead',
    'Opportunity'
  };

  /**
   * True reads ActivityHistories, false reads Task and Event. Always true outside tests;
   * AdvisorCockpitActivityArchiveTest sets it true to cover the real read.
   */
  @TestVisible
  private static Boolean readArchive = !Test.isRunningTest();

  /** One past activity, the fields the cockpit shows of an ActivityHistory row. */
  public class Item implements Comparable {
    public Id id;
    /** The record the activity was read for: one of the parent Ids asked for. */
    public Id parentId;
    /** That record's Name, e.g. the member shown as "on" in the timeline. */
    public String parentName;
    public String subject;
    public Date activityDate;
    /** The Type picklist, e.g. "Customer Call". */
    public String activityType;
    /** Task, Call, Email, ListEmail or Event. */
    public String activitySubtype;
    public Boolean isTask;
    /** Event length; null for tasks. */
    public Integer durationMinutes;
    public String ownerName;

    /** A copy filed under another parent. */
    public Item copyFor(Id otherParentId, String otherParentName) {
      Item i = new Item();
      i.id = id;
      i.parentId = otherParentId;
      i.parentName = otherParentName;
      i.subject = subject;
      i.activityDate = activityDate;
      i.activityType = activityType;
      i.activitySubtype = activitySubtype;
      i.isTask = isTask;
      i.durationMinutes = durationMinutes;
      i.ownerName = ownerName;
      return i;
    }

    /** Newest first. */
    public Integer compareTo(Object other) {
      Date mine = activityDate;
      Date theirs = ((Item) other).activityDate;
      if (mine == theirs) {
        return 0;
      }
      if (mine == null) {
        return 1;
      }
      if (theirs == null) {
        return -1;
      }
      return mine > theirs ? -1 : 1;
    }
  }

  /**
   * Up to `perParent` past activities per parent, newest first, keyed by parent Id.
   * Parents with no activity are absent. Closed tasks and past events only; activity
   * dated after today is left out, as is anything without a date.
   */
  public static Map<Id, List<Item>> recent(
    Set<Id> parentIds,
    Integer perParent
  ) {
    return read(parentIds, perParent, null);
  }

  /**
   * The latest contact per parent: the newest past activity that is not a plain task,
   * or a plain task whose Type is in `contactTypes` (e.g. "Customer Call"). A "GDPR
   * consent" task is work, not a client conversation. Parents with no contact are absent.
   */
  public static Map<Id, Item> latestContact(
    Set<Id> parentIds,
    Set<String> contactTypes
  ) {
    Map<Id, Item> out = new Map<Id, Item>();
    Map<Id, List<Item>> byParent = read(
      parentIds,
      1,
      contactTypes == null ? new Set<String>() : contactTypes
    );
    for (Id parentId : byParent.keySet()) {
      out.put(parentId, byParent.get(parentId)[0]);
    }
    return out;
  }

  /** contactTypes null: every activity. Not null: contact only (see latestContact). */
  private static Map<Id, List<Item>> read(
    Set<Id> parentIds,
    Integer perParent,
    Set<String> contactTypes
  ) {
    Map<Id, List<Item>> out = new Map<Id, List<Item>>();
    if (parentIds == null || parentIds.isEmpty() || perParent < 1) {
      return out;
    }
    Map<String, Set<Id>> byObject = byObject(parentIds);
    for (String objectName : byObject.keySet()) {
      if (readArchive) {
        readHistories(
          objectName,
          byObject.get(objectName),
          perParent,
          contactTypes,
          out
        );
      } else {
        readTables(
          objectName,
          byObject.get(objectName),
          perParent,
          contactTypes,
          out
        );
      }
    }
    return out;
  }

  /** Groups the parent Ids by object; Ids of any other object are ignored. */
  private static Map<String, Set<Id>> byObject(Set<Id> parentIds) {
    Map<String, Set<Id>> out = new Map<String, Set<Id>>();
    for (Id parentId : parentIds) {
      if (parentId == null) {
        continue;
      }
      String objectName = parentId.getSObjectType().getDescribe().getName();
      if (!PARENT_OBJECTS.contains(objectName)) {
        continue;
      }
      if (!out.containsKey(objectName)) {
        out.put(objectName, new Set<Id>());
      }
      out.get(objectName).add(parentId);
    }
    return out;
  }

  // ── In the org: ActivityHistories ─────────────────────────────────────────

  private static void readHistories(
    String objectName,
    Set<Id> parentIds,
    Integer perParent,
    Set<String> contactTypes,
    Map<Id, List<Item>> out
  ) {
    // objectName comes from PARENT_OBJECTS and perParent is an Integer, so neither can
    // carry SOQL; every value is a bind.
    String query =
      'SELECT Id, Name, (' +
      'SELECT Id, Subject, ActivityDate, ActivityType, ActivitySubtype, IsTask, ' +
      'DurationInMinutes, Owner.Name ' +
      'FROM ActivityHistories ' +
      'WHERE ActivityDate <= TODAY' +
      (contactTypes == null
        ? ''
        : ' AND (ActivitySubtype != \'Task\' OR ActivityType IN :contactTypes)') +
      ' ORDER BY ActivityDate DESC LIMIT ' +
      perParent +
      ') FROM ' +
      objectName +
      ' WHERE Id IN :chunk AND LastActivityDate != NULL';
    for (List<Id> chunk : chunked(parentIds)) {
      Map<String, Object> binds = new Map<String, Object>{
        'chunk' => chunk,
        'contactTypes' => contactTypes
      };
      for (
        SObject parent : Database.queryWithBinds(
          query,
          binds,
          AccessLevel.USER_MODE
        )
      ) {
        List<SObject> rows = parent.getSObjects('ActivityHistories');
        if (rows == null || rows.isEmpty()) {
          continue;
        }
        List<Item> items = new List<Item>();
        for (SObject h : rows) {
          Item i = new Item();
          i.id = h.Id;
          i.parentId = parent.Id;
          i.parentName = (String) parent.get('Name');
          i.subject = (String) h.get('Subject');
          i.activityDate = (Date) h.get('ActivityDate');
          i.activityType = (String) h.get('ActivityType');
          i.activitySubtype = (String) h.get('ActivitySubtype');
          i.isTask = (Boolean) h.get('IsTask');
          i.durationMinutes = (Integer) h.get('DurationInMinutes');
          SObject owner = h.getSObject('Owner');
          i.ownerName = owner == null ? null : (String) owner.get('Name');
          items.add(i);
        }
        out.put(parent.Id, items);
      }
    }
  }

  private static List<List<Id>> chunked(Set<Id> ids) {
    List<List<Id>> out = new List<List<Id>>();
    List<Id> current = new List<Id>();
    for (Id i : ids) {
      current.add(i);
      if (current.size() == PARENT_CHUNK) {
        out.add(current);
        current = new List<Id>();
      }
    }
    if (!current.isEmpty()) {
      out.add(current);
    }
    return out;
  }

  // ── In tests: Task and Event ──────────────────────────────────────────────

  /**
   * The same rows from the Task and Event tables. An activity belongs to every parent it
   * names, through AccountId, WhatId or WhoId, as ActivityHistories returns it under each.
   */
  private static void readTables(
    String objectName,
    Set<Id> parentIds,
    Integer perParent,
    Set<String> contactTypes,
    Map<Id, List<Item>> out
  ) {
    Map<Id, String> names = parentNames(objectName, parentIds);
    Map<Id, List<Item>> found = new Map<Id, List<Item>>();

    for (Task t : [
      SELECT
        Id,
        Subject,
        ActivityDate,
        Type,
        TaskSubtype,
        AccountId,
        WhatId,
        WhoId,
        Owner.Name
      FROM Task
      WHERE
        (AccountId IN :parentIds
        OR WhatId IN :parentIds
        OR WhoId IN :parentIds)
        AND IsClosed = TRUE
        AND ActivityDate <= TODAY
      WITH USER_MODE
      LIMIT :TABLE_LIMIT
    ]) {
      if (
        contactTypes != null &&
        t.TaskSubtype == 'Task' &&
        !contactTypes.contains(t.Type)
      ) {
        continue;
      }
      Item i = new Item();
      i.id = t.Id;
      i.subject = t.Subject;
      i.activityDate = t.ActivityDate;
      i.activityType = t.Type;
      i.activitySubtype = t.TaskSubtype;
      i.isTask = true;
      i.ownerName = t.Owner.Name;
      addToParents(
        i,
        new List<Id>{ t.AccountId, t.WhatId, t.WhoId },
        parentIds,
        names,
        found
      );
    }

    for (Event e : [
      SELECT
        Id,
        Subject,
        ActivityDate,
        Type,
        EventSubtype,
        DurationInMinutes,
        AccountId,
        WhatId,
        WhoId,
        Owner.Name
      FROM Event
      WHERE
        (AccountId IN :parentIds
        OR WhatId IN :parentIds
        OR WhoId IN :parentIds)
        AND ActivityDate <= TODAY
        AND IsChild = FALSE
      WITH USER_MODE
      LIMIT :TABLE_LIMIT
    ]) {
      Item i = new Item();
      i.id = e.Id;
      i.subject = e.Subject;
      i.activityDate = e.ActivityDate;
      i.activityType = e.Type;
      i.activitySubtype = e.EventSubtype == null ? 'Event' : e.EventSubtype;
      i.isTask = false;
      i.durationMinutes = e.DurationInMinutes;
      i.ownerName = e.Owner.Name;
      addToParents(
        i,
        new List<Id>{ e.AccountId, e.WhatId, e.WhoId },
        parentIds,
        names,
        found
      );
    }

    for (Id parentId : found.keySet()) {
      List<Item> items = found.get(parentId);
      items.sort();
      List<Item> kept = new List<Item>();
      for (Item i : items) {
        if (kept.size() == perParent) {
          break;
        }
        kept.add(i);
      }
      out.put(parentId, kept);
    }
  }

  /** Files one activity under each asked-for parent it names, once per parent. */
  private static void addToParents(
    Item source,
    List<Id> named,
    Set<Id> parentIds,
    Map<Id, String> names,
    Map<Id, List<Item>> found
  ) {
    Set<Id> placed = new Set<Id>();
    for (Id parentId : named) {
      if (
        parentId == null ||
        !parentIds.contains(parentId) ||
        !placed.add(parentId)
      ) {
        continue;
      }
      Item i = source.copyFor(parentId, names.get(parentId));
      if (!found.containsKey(parentId)) {
        found.put(parentId, new List<Item>());
      }
      found.get(parentId).add(i);
    }
  }

  /** Parent names, for the "on" label the timeline shows. */
  private static Map<Id, String> parentNames(
    String objectName,
    Set<Id> parentIds
  ) {
    Map<Id, String> out = new Map<Id, String>();
    for (
      SObject s : Database.queryWithBinds(
        'SELECT Id, Name FROM ' + objectName + ' WHERE Id IN :parentIds',
        new Map<String, Object>{ 'parentIds' => parentIds },
        AccessLevel.USER_MODE
      )
    ) {
      out.put(s.Id, (String) s.get('Name'));
    }
    return out;
  }
}
