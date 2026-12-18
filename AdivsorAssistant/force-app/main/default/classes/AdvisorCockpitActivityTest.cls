/**
 * Tests for AdvisorCockpitActivity as it runs in tests: past activity read from Task and
 * Event. The real ActivityHistories read is in AdvisorCockpitActivityArchiveTest.
 *
 * Data is inserted as the test-running user with the org's trigger bypass set, because
 * Account inserts do not finish in tests otherwise.
 */
@IsTest
private class AdvisorCockpitActivityTest {
  @TestSetup
  static void bypassTriggers() {
    AdvisorCockpitTestFactory.bypassTriggersForRunningUser();
  }

  private static Task closedTask(
    Id whatId,
    Date d,
    String subtype,
    String type
  ) {
    return new Task(
      WhatId = whatId,
      Subject = subtype + ' ' + d,
      Status = 'Completed',
      ActivityDate = d,
      TaskSubtype = subtype,
      Type = type
    );
  }

  private static Event pastEvent(Id whatId, Date d) {
    return new Event(
      WhatId = whatId,
      Subject = 'Review',
      ActivityDate = d,
      DurationInMinutes = 45,
      StartDateTime = Datetime.newInstance(d, Time.newInstance(9, 0, 0, 0))
    );
  }

  @IsTest
  static void shouldReturnRecentActivity_NewestFirstAndCappedPerParent() {
    Account a = new Account(Name = 'Recent Parent');
    insert a;
    insert new List<SObject>{
      closedTask(a.Id, Date.today().addDays(-30), 'Call', null),
      closedTask(a.Id, Date.today().addDays(-10), 'Email', null),
      pastEvent(a.Id, Date.today().addDays(-20))
    };

    Test.startTest();
    Map<Id, List<AdvisorCockpitActivity.Item>> byParent = AdvisorCockpitActivity.recent(
      new Set<Id>{ a.Id },
      2
    );
    Test.stopTest();

    List<AdvisorCockpitActivity.Item> items = byParent.get(a.Id);
    Assert.areEqual(2, items.size(), 'Capped at the number asked for.');
    Assert.areEqual(Date.today().addDays(-10), items[0].activityDate);
    Assert.areEqual('Email', items[0].activitySubtype);
    Assert.isTrue(items[0].isTask, 'An email is a task.');
    Assert.areEqual(Date.today().addDays(-20), items[1].activityDate);
    Assert.isFalse(items[1].isTask, 'The meeting is an event.');
    Assert.areEqual(45, items[1].durationMinutes, 'Events carry their length.');
    Assert.areEqual('Recent Parent', items[0].parentName);
    Assert.areEqual(a.Id, items[0].parentId);
  }

  @IsTest
  static void shouldLeaveOut_OpenAndFutureActivity() {
    Account a = new Account(Name = 'Only Open');
    insert a;
    Task open = closedTask(a.Id, Date.today().addDays(-5), 'Task', null);
    open.Status = 'Not Started';
    insert new List<SObject>{
      open,
      closedTask(a.Id, Date.today().addDays(10), 'Call', null)
    };

    Test.startTest();
    Map<Id, List<AdvisorCockpitActivity.Item>> byParent = AdvisorCockpitActivity.recent(
      new Set<Id>{ a.Id },
      10
    );
    Test.stopTest();

    Assert.isFalse(
      byParent.containsKey(a.Id),
      'Open and future-dated activity is not past activity.'
    );
  }

  @IsTest
  static void shouldPickLatestContact_SkippingPlainTasksUnlessTyped() {
    Account plainOnly = new Account(Name = 'Plain Only');
    Account typed = new Account(Name = 'Typed Plain');
    Account call = new Account(Name = 'Older Call');
    insert new List<Account>{ plainOnly, typed, call };
    insert new List<SObject>{
      closedTask(plainOnly.Id, Date.today().addDays(-3), 'Task', null),
      closedTask(typed.Id, Date.today().addDays(-4), 'Task', 'Customer Call'),
      closedTask(call.Id, Date.today().addDays(-2), 'Task', null),
      closedTask(call.Id, Date.today().addDays(-40), 'Call', null)
    };

    Test.startTest();
    Map<Id, AdvisorCockpitActivity.Item> latest = AdvisorCockpitActivity.latestContact(
      new Set<Id>{ plainOnly.Id, typed.Id, call.Id },
      new Set<String>{ 'Customer Call' }
    );
    Test.stopTest();

    Assert.isFalse(
      latest.containsKey(plainOnly.Id),
      'A plain task without a contact Type is work, not contact.'
    );
    Assert.areEqual(
      'Customer Call',
      latest.get(typed.Id).activityType,
      'A plain task typed as a call counts as contact.'
    );
    Assert.areEqual(
      Date.today().addDays(-40),
      latest.get(call.Id).activityDate,
      'The newer plain task is skipped; the older call is the latest contact.'
    );
  }

  @IsTest
  static void shouldReadLeadsAndOpportunities_AndIgnoreOtherObjects() {
    Account a = new Account(Name = 'Opp Account');
    insert a;
    Opportunity o = AdvisorCockpitTestFactory.openOpportunity(
      'Opp',
      a.Id,
      UserInfo.getUserId()
    );
    insert o;
    Lead l = new Lead(LastName = 'Lead', Company = 'Co', Status = 'Open');
    insert l;
    Task onLead = closedTask(null, Date.today().addDays(-6), 'Call', null);
    onLead.WhoId = l.Id;
    insert new List<SObject>{
      closedTask(o.Id, Date.today().addDays(-7), 'Call', null),
      onLead
    };

    Test.startTest();
    Map<Id, List<AdvisorCockpitActivity.Item>> byParent = AdvisorCockpitActivity.recent(
      new Set<Id>{ o.Id, l.Id, UserInfo.getUserId() },
      10
    );
    Test.stopTest();

    Assert.areEqual(1, byParent.get(o.Id).size(), 'Read through WhatId.');
    Assert.areEqual(1, byParent.get(l.Id).size(), 'Read through WhoId.');
    Assert.areEqual('Lead', byParent.get(l.Id)[0].parentName);
    Assert.isFalse(
      byParent.containsKey(UserInfo.getUserId()),
      'A User is not an activity parent the cockpit reads.'
    );
  }

  @IsTest
  static void shouldFileOneActivityUnderEveryParentItNames() {
    Account a = new Account(Name = 'Account Side');
    insert a;
    Opportunity o = AdvisorCockpitTestFactory.openOpportunity(
      'Deal',
      a.Id,
      UserInfo.getUserId()
    );
    insert o;
    // On the opportunity, so its AccountId is the account: ActivityHistories returns it
    // under both.
    insert closedTask(o.Id, Date.today().addDays(-8), 'Call', null);

    Test.startTest();
    Map<Id, List<AdvisorCockpitActivity.Item>> byAccount = AdvisorCockpitActivity.recent(
      new Set<Id>{ a.Id },
      10
    );
    Map<Id, List<AdvisorCockpitActivity.Item>> byOpp = AdvisorCockpitActivity.recent(
      new Set<Id>{ o.Id },
      10
    );
    Test.stopTest();

    Assert.areEqual(1, byAccount.get(a.Id).size());
    Assert.areEqual(1, byOpp.get(o.Id).size());
    Assert.areEqual(byAccount.get(a.Id)[0].id, byOpp.get(o.Id)[0].id);
  }

  @IsTest
  static void shouldReturnNothing_ForEmptyOrMissingInput() {
    Assert.isTrue(AdvisorCockpitActivity.recent(null, 10).isEmpty());
    Assert.isTrue(AdvisorCockpitActivity.recent(new Set<Id>(), 10).isEmpty());
    Assert.isTrue(
      AdvisorCockpitActivity.recent(new Set<Id>{ null }, 10).isEmpty()
    );
    Assert.isTrue(
      AdvisorCockpitActivity.recent(new Set<Id>{ UserInfo.getUserId() }, 0)
        .isEmpty(),
      'Asking for no rows returns none.'
    );
    Assert.isTrue(
      AdvisorCockpitActivity.latestContact(new Set<Id>(), null).isEmpty()
    );
  }

  @IsTest
  static void shouldSortUndatedLast() {
    AdvisorCockpitActivity.Item dated = new AdvisorCockpitActivity.Item();
    dated.activityDate = Date.today();
    AdvisorCockpitActivity.Item undated = new AdvisorCockpitActivity.Item();
    List<AdvisorCockpitActivity.Item> items = new List<AdvisorCockpitActivity.Item>{
      undated,
      dated
    };
    items.sort();
    Assert.areEqual(dated, items[0]);
    Assert.areEqual(undated, items[1]);
  }
}
