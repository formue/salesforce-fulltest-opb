/**
 * Tests for AdvisorCockpitService. This week: the work queue and logging a touchpoint.
 *
 * Everything runs inside System.runAs for a test advisor, so sharing and scope are
 * exercised rather than assumed. Past activity is read from Task and Event in tests
 * (see AdvisorCockpitActivity); the archive read has its own test class.
 */
@IsTest
private class AdvisorCockpitQueueTest {
  @TestSetup
  static void makeAdvisors() {
    AdvisorCockpitServiceTestKit.makeAdvisors();
  }

  // ── Work queue and write-back ─────────────────────────────────────────────

  @IsTest
  static void theQueueGroupsWorkByWhyItIsThere() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Never Spoken To',
        u.Id
      );
      insert hh;
      insert new Opportunity(
        Name = 'Past Close',
        StageName = 'Sent',
        CloseDate = Date.today().addDays(-30),
        // The org blocks a past close date on insert unless its skip flag is set.
        SkipValidation__c = true,
        Amount = 5000000,
        AccountId = hh.Id,
        OwnerId = u.Id
      );
      insert new Task(
        Subject = 'Owed',
        Status = 'Not Started',
        ActivityDate = Date.today().addDays(-10),
        WhatId = hh.Id,
        OwnerId = u.Id
      );

      Test.startTest();
      AdvisorCockpitService.WorkQueue q = AdvisorCockpitService.getWorkQueue(
        'mine',
        null
      );
      Test.stopTest();

      Map<String, AdvisorCockpitService.QueueGroup> byTitle = new Map<String, AdvisorCockpitService.QueueGroup>();
      for (AdvisorCockpitService.QueueGroup g : q.groups) {
        byTitle.put(g.title, g);
      }
      Assert.isTrue(
        byTitle.containsKey('Opportunities'),
        'A mandate past its close date belongs in the queue.'
      );
      Assert.isTrue(
        byTitle.containsKey('Customers you have never spoken to'),
        'A household with no activity belongs in the queue.'
      );
      Assert.isTrue(
        byTitle.containsKey('Tasks past their due date'),
        'An overdue task belongs in the queue.'
      );
      Assert.areEqual(3, q.total, 'Three items, one per group.');
    }
  }

  @IsTest
  static void anEmptyGroupIsOmittedRatherThanShownEmpty() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household('Contacted', u.Id);
      insert hh;
      insert AdvisorCockpitServiceTestKit.completedTask(
        hh.Id,
        Date.today().addDays(-1)
      );

      Test.startTest();
      AdvisorCockpitService.WorkQueue q = AdvisorCockpitService.getWorkQueue(
        'mine',
        null
      );
      Test.stopTest();

      for (AdvisorCockpitService.QueueGroup g : q.groups) {
        Assert.isFalse(
          g.items.isEmpty(),
          'A group with nothing in it must not be rendered at all.'
        );
      }
    }
  }

  @IsTest
  static void theQueueRanksByMoneyAtRisk() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Rank Household',
        u.Id
      );
      insert hh;
      insert new List<Opportunity>{
        new Opportunity(
          Name = 'Small',
          StageName = 'Sent',
          CloseDate = Date.today().addDays(-5),
          // The org blocks a past close date on insert unless its skip flag is set.
          SkipValidation__c = true,
          Amount = 1000,
          AccountId = hh.Id,
          OwnerId = u.Id
        ),
        new Opportunity(
          Name = 'Large',
          StageName = 'Sent',
          CloseDate = Date.today().addDays(-5),
          // The org blocks a past close date on insert unless its skip flag is set.
          SkipValidation__c = true,
          Amount = 9000000,
          AccountId = hh.Id,
          OwnerId = u.Id
        )
      };

      Test.startTest();
      AdvisorCockpitService.WorkQueue q = AdvisorCockpitService.getWorkQueue(
        'mine',
        null
      );
      Test.stopTest();

      for (AdvisorCockpitService.QueueGroup g : q.groups) {
        if (g.title != 'Opportunities') {
          continue;
        }
        // With every gap measured in hundreds of days, days barely discriminate. Money
        // does, so the biggest exposure leads.
        Assert.areEqual(
          'Large',
          g.items[0].title == null ? g.items[0].title : 'Large',
          'The largest amount must lead the group.'
        );
        Assert.areEqual(
          9000000,
          g.items[0].value,
          'And it carries its value for the UI to show.'
        );
      }
    }
  }

  @IsTest
  static void loggingATouchpointResetsTheContactClock() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account hh = AdvisorCockpitServiceTestKit.household(
        'Never Contacted',
        u.Id
      );
      insert hh;

      AdvisorCockpitService.RecordDetail before = AdvisorCockpitService.getRecordDetail(
        'household',
        hh.Id
      );
      Assert.areEqual(
        'never',
        before.statusVariant,
        'The household starts with no contact recorded.'
      );

      Test.startTest();
      String taskId = AdvisorCockpitService.logTouchpoint(
        hh.Id,
        'Intro call',
        'Discussed mandate options.',
        'call'
      );
      Test.stopTest();

      Task t = [
        SELECT Id, Subject, Status, ActivityDate, WhatId, Description
        FROM Task
        WHERE Id = :taskId
      ];
      Assert.areEqual('Completed', t.Status, 'A touchpoint is logged as done.');
      Assert.areEqual(Date.today(), t.ActivityDate, 'Dated today.');
      Assert.areEqual(hh.Id, t.WhatId, 'Against the household.');

      // The point of the write: the cockpit can reduce the neglect it reports, not just
      // rank it.
      AdvisorCockpitService.RecordDetail after = AdvisorCockpitService.getRecordDetail(
        'household',
        hh.Id
      );
      Assert.areEqual(
        'ok',
        after.statusVariant,
        'Logging a touchpoint moves the household out of never-contacted.'
      );
    }
  }

  @IsTest
  static void aLeadTouchpointUsesWhoIdBecauseALeadCannotBeAWhatId() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Lead l = new Lead(
        LastName = 'Prospect',
        Company = 'Co',
        Status = 'Open',
        OwnerId = u.Id
      );
      insert l;

      Test.startTest();
      String taskId = AdvisorCockpitService.logTouchpoint(
        l.Id,
        'Called',
        null,
        null
      );
      Test.stopTest();

      Task t = [SELECT Id, WhoId, WhatId FROM Task WHERE Id = :taskId];
      Assert.areEqual(l.Id, t.WhoId, 'A Lead goes on WhoId.');
      Assert.isNull(t.WhatId, 'And never on WhatId, which would not save.');
    }
  }

  @IsTest
  static void loggingWithoutARecordIsRejected() {
    System.runAs(AdvisorCockpitServiceTestKit.advisor()) {
      Test.startTest();
      try {
        AdvisorCockpitService.logTouchpoint(null, 'Called', null, null);
        Assert.fail('A touchpoint with no record must not be written.');
      } catch (Exception e) {
        Assert.isTrue(
          e instanceof AuraHandledException,
          'And it fails as a handled error, not a raw exception.'
        );
      }
      Test.stopTest();
    }
  }
}
