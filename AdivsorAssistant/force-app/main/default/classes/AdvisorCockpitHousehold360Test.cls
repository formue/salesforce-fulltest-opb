/**
 * Tests for AdvisorCockpitService. Household 360: the overview, the timeline, linking and moving events.
 *
 * Everything runs inside System.runAs for a test advisor, so sharing and scope are
 * exercised rather than assumed. Past activity is read from Task and Event in tests
 * (see AdvisorCockpitActivity); the archive read has its own test class.
 */
@IsTest
private class AdvisorCockpitHousehold360Test {
  @TestSetup
  static void makeAdvisors() {
    AdvisorCockpitServiceTestKit.makeAdvisors();
  }

  // ── Household 360 ─────────────────────────────────────────────────────────

  @IsTest
  static void householdOverviewReadsTheHouseholdAndEveryMember() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Overview Household',
        u.Id
      );
      insert hh;
      Account m = AdvisorCockpitServiceTestKit.member(
        'Overview Member',
        hh.Id,
        u.Id
      );
      insert m;

      // One opportunity on the household link, one on the member with no household
      // link at all — the second is the leg that reading FinServ__Household__c alone
      // would silently drop.
      insert new List<Opportunity>{
        new Opportunity(
          Name = 'Linked Opp',
          StageName = 'Sent',
          CloseDate = Date.today().addDays(-10),
          // The org blocks a past close date on insert unless its skip flag is set.
          SkipValidation__c = true,
          Amount = 1000000,
          AccountId = m.Id,
          FinServ__Household__c = hh.Id,
          OwnerId = u.Id
        ),
        new Opportunity(
          Name = 'Member Opp',
          StageName = 'Sent',
          CloseDate = Date.today().addDays(20),
          Amount = 500000,
          AccountId = m.Id,
          OwnerId = u.Id
        )
      };
      insert AdvisorCockpitServiceTestKit.completedTask(
        m.Id,
        Date.today().addDays(-30)
      );
      insert new Task(
        WhatId = m.Id,
        Subject = 'Follow up on proposal',
        Status = 'Open',
        ActivityDate = Date.today().addDays(-3)
      );
      Datetime start = Datetime.now().addDays(7);
      insert new Event(
        WhatId = hh.Id,
        Subject = 'Annual review',
        StartDateTime = start,
        EndDateTime = start.addHours(1)
      );

      Test.startTest();
      AdvisorCockpitService.HouseholdOverview o = AdvisorCockpitService.getHouseholdOverview(
        hh.Id
      );
      Test.stopTest();

      Assert.areEqual(
        'Overview Household',
        o.name,
        'Header names the household.'
      );
      Assert.areEqual(
        2,
        o.openOppCount,
        'Opportunities on a member count even without a household link.'
      );
      Assert.areEqual(
        1500000,
        o.openPipeline,
        'Pipeline is the sum over every open opportunity.'
      );
      Assert.areEqual(
        'Linked Opp',
        o.opportunities[0].name,
        'Soonest close first, so the overdue one leads.'
      );
      Assert.isTrue(
        o.opportunities[0].daysPastClose > 0,
        'A passed close date reads as positive days past close.'
      );
      Assert.areEqual(1, o.tasks.size(), 'Only the open task is owed.');
      Assert.isTrue(
        o.tasks[0].daysOverdue > 0,
        'A task due three days ago is overdue.'
      );
      Assert.areEqual(1, o.events.size(), 'The booked meeting is upcoming.');
      Assert.areEqual(
        30,
        o.daysSinceContact,
        'Last contact is read off the member\'s activity.'
      );
      Assert.isNotNull(
        o.completedStatus,
        'Ticking a task off needs a closed status this org accepts.'
      );
      Assert.isFalse(o.timeline.isEmpty(), 'The timeline carries the call.');
    }
  }

  @IsTest
  static void aBlankOrMalformedHouseholdIdIsNotAnError() {
    Assert.isNull(
      AdvisorCockpitService.getHouseholdOverview(''),
      'Nothing selected returns null.'
    );
    Assert.isNull(
      AdvisorCockpitService.getHouseholdOverview('not-an-id'),
      'A malformed id returns null rather than throwing.'
    );
  }

  @IsTest
  static void theTimelineIsNewestFirstWithUndatedLast() {
    AdvisorCockpitService.TimelineItem old = new AdvisorCockpitService.TimelineItem();
    old.activityDate = Date.today().addDays(-100);
    AdvisorCockpitService.TimelineItem recent = new AdvisorCockpitService.TimelineItem();
    recent.activityDate = Date.today().addDays(-1);
    AdvisorCockpitService.TimelineItem undated = new AdvisorCockpitService.TimelineItem();

    List<AdvisorCockpitService.TimelineItem> items = new List<AdvisorCockpitService.TimelineItem>{
      undated,
      old,
      recent
    };
    items.sort();

    Assert.areEqual(recent, items[0], 'Newest first.');
    Assert.areEqual(old, items[1], 'Then older.');
    Assert.areEqual(undated, items[2], 'Undated rows never head the timeline.');
  }

  @IsTest
  static void activityKindsAreTheFourAnAdvisorRecognises() {
    Assert.areEqual(
      'meeting',
      AdvisorCockpitService.activityKind(false, 'Event'),
      'An Event is a meeting.'
    );
    Assert.areEqual(
      'call',
      AdvisorCockpitService.activityKind(true, 'Call'),
      'A call task is a call.'
    );
    Assert.areEqual(
      'email',
      AdvisorCockpitService.activityKind(true, 'Email'),
      'An email task is an email.'
    );
    Assert.areEqual(
      'task',
      AdvisorCockpitService.activityKind(true, 'Task'),
      'Anything else is a task.'
    );
  }

  // ── Household 360 writes: linked to, new task, date changes ───────────────

  @IsTest
  static void householdOverviewOffersTheHouseholdFirstThenItsMembersToLinkTo() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Link Household',
        u.Id
      );
      insert hh;
      Account m = AdvisorCockpitServiceTestKit.member(
        'Link Company',
        hh.Id,
        u.Id
      );
      insert m;

      Test.startTest();
      AdvisorCockpitService.HouseholdOverview o = AdvisorCockpitService.getHouseholdOverview(
        hh.Id
      );
      Test.stopTest();

      Assert.areEqual(2, o.links.size(), 'The household and its one member.');
      Assert.areEqual(hh.Id, o.links[0].id, 'The household comes first.');
      Assert.areEqual('household', o.links[0].kind, 'Typed as the household.');
      Assert.areEqual(m.Id, o.links[1].id, 'Then the member.');
      Assert.areEqual(
        'company',
        o.links[1].kind,
        'A business account member is typed as a company, for its icon.'
      );
    }
  }

  @IsTest
  static void logTouchpointWritesAgainstTheChosenMember() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Log Household',
        u.Id
      );
      insert hh;
      Account m = AdvisorCockpitServiceTestKit.member(
        'Log Member',
        hh.Id,
        u.Id
      );
      insert m;

      Test.startTest();
      Id taskId = AdvisorCockpitService.logTouchpoint(
        m.Id,
        'Call',
        'Notes',
        'call'
      );
      Test.stopTest();

      Task t = [SELECT WhatId, IsClosed FROM Task WHERE Id = :taskId];
      Assert.areEqual(
        m.Id,
        t.WhatId,
        'Logged on the member, not the household.'
      );
      Assert.isTrue(t.IsClosed, 'A touchpoint is logged as done.');
    }
  }

  @IsTest
  static void householdLinksListTheMembersAWriteCanBeLoggedOn() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Links Household',
        u.Id
      );
      insert hh;
      Account m = AdvisorCockpitServiceTestKit.member(
        'Links Company',
        hh.Id,
        u.Id
      );
      insert m;

      Test.startTest();
      List<AdvisorCockpitService.LinkOption> links = AdvisorCockpitService.getHouseholdLinks(
        hh.Id
      );
      List<AdvisorCockpitService.LinkOption> none = AdvisorCockpitService.getHouseholdLinks(
        'not an id'
      );
      Test.stopTest();

      Assert.areEqual(2, links.size(), 'The household and its one member.');
      Assert.areEqual(
        'household',
        links[0].kind,
        'The household is typed, so the dialog can leave it out.'
      );
      Assert.areEqual(m.Id, links[1].id, 'The member to log on.');
      Assert.isTrue(none.isEmpty(), 'No household, no choices.');
    }
  }

  @IsTest
  static void rescheduleEventMovesTheEndWithTheStart() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Meeting Household',
        u.Id
      );
      insert hh;
      Datetime start = Datetime.newInstance(
        Date.today().addDays(3),
        Time.newInstance(9, 0, 0, 0)
      );
      Event e = new Event(
        WhatId = hh.Id,
        Subject = 'Review',
        StartDateTime = start,
        EndDateTime = start.addMinutes(90)
      );
      insert e;
      Datetime moved = start.addDays(2).addHours(1);

      Test.startTest();
      AdvisorCockpitService.rescheduleEvent(e.Id, moved);
      Test.stopTest();

      Event after = [
        SELECT StartDateTime, EndDateTime
        FROM Event
        WHERE Id = :e.Id
      ];
      Assert.areEqual(moved, after.StartDateTime, 'The new start is saved.');
      Assert.areEqual(
        moved.addMinutes(90),
        after.EndDateTime,
        'The meeting keeps its 90 minutes.'
      );
    }
  }

  @IsTest
  static void rescheduleEventNeedsADate() {
    Boolean threw = false;
    try {
      AdvisorCockpitService.rescheduleEvent('00U000000000000AAA', null);
    } catch (AuraHandledException e) {
      threw = true;
    }
    Assert.isTrue(threw, 'Without a new start there is nothing to save.');
  }
}
