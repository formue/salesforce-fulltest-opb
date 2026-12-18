/**
 * Tests for AdvisorCockpitService. Whose book: the KPIs, Mine and team scope, and the view-as gate.
 *
 * Everything runs inside System.runAs for a test advisor, so sharing and scope are
 * exercised rather than assumed. Past activity is read from Task and Event in tests
 * (see AdvisorCockpitActivity); the archive read has its own test class.
 */
@IsTest
private class AdvisorCockpitBookTest {
  @TestSetup
  static void makeAdvisors() {
    AdvisorCockpitServiceTestKit.makeAdvisors();
  }

  // ── KPIs ──────────────────────────────────────────────────────────────────

  @IsTest
  static void kpisCountOverdueAndNeverContactedHouseholds() {
    User u = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(u) {
      Account ok = AdvisorCockpitServiceTestKit.household('Ok', u.Id);
      Account overdue = AdvisorCockpitServiceTestKit.household('Overdue', u.Id);
      Account quiet = AdvisorCockpitServiceTestKit.household('Never', u.Id);
      insert new List<Account>{ ok, overdue, quiet };
      insert new List<Task>{
        AdvisorCockpitServiceTestKit.completedTask(
          ok.Id,
          Date.today().addDays(-5)
        ),
        AdvisorCockpitServiceTestKit.completedTask(
          overdue.Id,
          Date.today().addDays(-80)
        )
      };

      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        null
      );
      Test.stopTest();

      Assert.areEqual(
        3,
        k.householdCount,
        'All three owned households are in scope.'
      );
      Assert.areEqual(
        2,
        k.overdueCount,
        'Overdue counts both the 80-day household and the never-contacted one.'
      );
      Assert.areEqual(
        1,
        k.neverContacted,
        'One household has no activity at all.'
      );
      Assert.areEqual(
        2,
        k.contactedCount,
        'Two households have been contacted at some point.'
      );
      Assert.areEqual(
        60,
        k.overdueDays,
        'The overdue threshold is reported to the UI.'
      );
    }
  }

  // ── Scope ─────────────────────────────────────────────────────────────────

  @IsTest
  static void mineScopeExcludesHouseholdsOwnedByOthers() {
    User mine = AdvisorCockpitServiceTestKit.advisor();
    User other = AdvisorCockpitServiceTestKit.secondAdvisor();

    Account theirs;
    System.runAs(other) {
      theirs = AdvisorCockpitServiceTestKit.household('Theirs', other.Id);
      insert theirs;
    }
    System.runAs(mine) {
      Account ours = AdvisorCockpitServiceTestKit.household('Ours', mine.Id);
      insert ours;

      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        null
      );
      List<AdvisorCockpitService.UnifiedRow> rows = AdvisorCockpitServiceTestKit.householdList();
      Test.stopTest();

      Assert.areEqual(
        1,
        k.householdCount,
        'Mine scope sees only households the user owns.'
      );
      Assert.areEqual(
        ours.Id,
        rows[0].id,
        'The one row should be the owned household.'
      );
    }
  }

  @IsTest
  static void teamScopeAddsHouseholdsReachedThroughAMembersAccountTeam() {
    User owner = AdvisorCockpitServiceTestKit.advisor();
    User teamie = AdvisorCockpitServiceTestKit.secondAdvisor();

    Account hh;
    Account m;
    System.runAs(owner) {
      hh = AdvisorCockpitServiceTestKit.household('Team Household', owner.Id);
      insert hh;
      m = AdvisorCockpitServiceTestKit.member('Team Member', hh.Id, owner.Id);
      insert m;
      // teamie is on the MEMBER's team, not the household's — the hop under test.
      insert new AccountTeamMember(
        AccountId = m.Id,
        UserId = teamie.Id,
        TeamMemberRole = 'Account Manager'
      );
    }
    // Accounts are private in this org and every read runs in user mode, so the
    // teammate needs read on the household itself — a manual share, not a team row,
    // which would make it a direct hit rather than the member hop under test.
    insert new AccountShare(
      AccountId = hh.Id,
      UserOrGroupId = teamie.Id,
      AccountAccessLevel = 'Read',
      OpportunityAccessLevel = 'None',
      CaseAccessLevel = 'None'
    );

    System.runAs(teamie) {
      Test.startTest();
      AdvisorCockpitService.Kpis mineOnly = AdvisorCockpitService.getKpis(
        'mine',
        null
      );
      AdvisorCockpitService.Kpis team = AdvisorCockpitService.getKpis(
        'team',
        null
      );
      Test.stopTest();

      Assert.areEqual(
        0,
        mineOnly.householdCount,
        'The team member owns no households, so mine scope is empty.'
      );
      Assert.areEqual(
        1,
        team.householdCount,
        'Team scope must reach the household through the member account team — only ' +
        '8.7% of households in this org carry a team row of their own.'
      );
    }
  }

  // ── View-as gate ──────────────────────────────────────────────────────────
  //
  // The whole safety argument for view-as is that it re-points an ownership filter and
  // nothing else. These lock that down, because a silent inversion here would quietly
  // hand one advisor another's book.

  @IsTest
  static void withoutThePermissionAnAdvisorIdIsIgnored() {
    User viewer = AdvisorCockpitServiceTestKit.advisor();
    User other = AdvisorCockpitServiceTestKit.secondAdvisor();

    System.runAs(other) {
      insert AdvisorCockpitServiceTestKit.household('Theirs', other.Id);
    }
    System.runAs(viewer) {
      insert AdvisorCockpitServiceTestKit.household('Mine', viewer.Id);

      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        other.Id
      );
      AdvisorCockpitService.UnifiedList follow = AdvisorCockpitService.getUnifiedList(
        'mine',
        other.Id,
        'household',
        null,
        null
      );
      Test.stopTest();

      Assert.isTrue(
        k.viewingOwnBook,
        'Without the custom permission a supplied advisorId must be ignored, not honoured.'
      );
      Assert.areEqual(
        1,
        k.householdCount,
        'The viewer should still see only their own one household.'
      );
      Assert.areEqual(
        1,
        follow.householdCount,
        'The follow-up list must fall back to the caller too, not just the KPIs.'
      );
    }
  }

  @IsTest
  static void withoutThePermissionTheAdvisorListIsEmpty() {
    System.runAs(AdvisorCockpitServiceTestKit.advisor()) {
      Test.startTest();
      AdvisorCockpitService.ViewAsOptions opts = AdvisorCockpitService.getAdvisors();
      Test.stopTest();

      Assert.isFalse(
        opts.canViewAny,
        'An advisor without the custom permission cannot view any advisor.'
      );
      Assert.isTrue(
        opts.advisors.isEmpty(),
        'The advisor roster must not be returned to someone who cannot use it.'
      );
    }
  }

  @IsTest
  static void theViewerContextNamesTheUserWithoutLoadingTheRoster() {
    User viewer = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(viewer) {
      Test.startTest();
      AdvisorCockpitService.ViewAsOptions opts = AdvisorCockpitService.getViewerContext();
      Test.stopTest();

      Assert.areEqual(
        viewer.Id,
        opts.currentUserId,
        'The context names the running user, for the page header.'
      );
      Assert.isFalse(
        opts.canViewAny,
        'Without the custom permission View as stays closed.'
      );
      Assert.isTrue(
        opts.advisors.isEmpty(),
        'The context never carries the roster; that loads when the picker is opened.'
      );
    }
  }

  @IsTest
  static void theViewerContextOpensViewAsWithThePermission() {
    User viewer = AdvisorCockpitServiceTestKit.advisor();
    AdvisorCockpitServiceTestKit.grantManager(viewer.Id);
    System.runAs(viewer) {
      Test.startTest();
      AdvisorCockpitService.ViewAsOptions opts = AdvisorCockpitService.getViewerContext();
      Test.stopTest();

      Assert.isTrue(
        opts.canViewAny,
        'With the custom permission the header offers View as.'
      );
      Assert.isTrue(
        opts.advisors.isEmpty(),
        'Even with the permission the roster is left to getAdvisors.'
      );
    }
  }

  @IsTest
  static void withThePermissionAnAdvisorInTheDepartmentCanBeViewed() {
    User viewer = AdvisorCockpitServiceTestKit.advisor();
    User target = AdvisorCockpitServiceTestKit.secondAdvisor();

    // Setup-object DML first: once this transaction has touched an Account, setup DML
    // trips MIXED_DML_OPERATION. The viewer becomes the branch manager, above the target.
    AdvisorCockpitServiceTestKit.moveToRole(
      viewer.Id,
      AdvisorCockpitServiceTestKit.ROLE_TOP
    );
    AdvisorCockpitServiceTestKit.grantManager(viewer.Id);

    System.runAs(target) {
      insert new List<Account>{
        AdvisorCockpitServiceTestKit.household('Theirs A', target.Id),
        AdvisorCockpitServiceTestKit.household('Theirs B', target.Id)
      };
    }

    System.runAs(viewer) {
      insert AdvisorCockpitServiceTestKit.household('Mine', viewer.Id);

      Test.startTest();
      AdvisorCockpitService.Kpis own = AdvisorCockpitService.getKpis(
        'mine',
        null
      );
      AdvisorCockpitService.Kpis theirs = AdvisorCockpitService.getKpis(
        'mine',
        target.Id
      );
      AdvisorCockpitService.ViewAsOptions opts = AdvisorCockpitService.getAdvisors();
      Test.stopTest();

      Assert.areEqual(1, own.householdCount, 'My own book is one household.');
      Assert.isFalse(
        theirs.viewingOwnBook,
        'Viewing another advisor must be reported as such so the UI can say so.'
      );
      Assert.areEqual(
        2,
        theirs.householdCount,
        'With the permission the filter re-points at an advisor below the viewer.'
      );
      Assert.areEqual(
        1,
        opts.advisors.size(),
        'The picker lists the one advisor in the department who owns households.'
      );
      Assert.areEqual(
        String.valueOf(target.Id),
        opts.advisors[0].value,
        'And that advisor is the one below the viewer.'
      );
    }
  }

  @IsTest
  static void withThePermissionAnAdvisorOutsideTheDepartmentIsRefused() {
    User viewer = AdvisorCockpitServiceTestKit.advisor();
    User target = AdvisorCockpitServiceTestKit.secondAdvisor();

    // Viewer and target stay in sibling roles: the target is not below the viewer.
    AdvisorCockpitServiceTestKit.grantManager(viewer.Id);

    Account theirs;
    System.runAs(target) {
      theirs = AdvisorCockpitServiceTestKit.household('Theirs', target.Id);
      insert theirs;
    }
    // Share it, so the refusal is the department rule and not simply missing access.
    System.runAs(new User(Id = UserInfo.getUserId())) {
      insert new AccountShare(
        AccountId = theirs.Id,
        UserOrGroupId = viewer.Id,
        AccountAccessLevel = 'Read',
        OpportunityAccessLevel = 'None',
        CaseAccessLevel = 'None'
      );
    }

    System.runAs(viewer) {
      insert AdvisorCockpitServiceTestKit.household('Mine', viewer.Id);

      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        target.Id
      );
      AdvisorCockpitService.ViewAsOptions opts = AdvisorCockpitService.getAdvisors();
      Test.stopTest();

      Assert.isTrue(
        k.viewingOwnBook,
        'An advisor outside the department must fall back to the viewer\'s own book, ' +
        'even when sharing lets the viewer read that advisor\'s households.'
      );
      Assert.areEqual(1, k.householdCount, 'Only the viewer\'s own household.');
      Assert.isTrue(
        opts.canViewAny,
        'The viewer still holds the permission; only the list is limited.'
      );
      Assert.isTrue(
        opts.advisors.isEmpty(),
        'Nobody sits below the viewer\'s role, so the picker lists nobody.'
      );
    }
  }

  @IsTest
  static void aMalformedAdvisorIdFallsBackToTheCallersBook() {
    User viewer = AdvisorCockpitServiceTestKit.advisor();
    System.runAs(viewer) {
      insert AdvisorCockpitServiceTestKit.household('Mine', viewer.Id);

      Test.startTest();
      AdvisorCockpitService.Kpis k = AdvisorCockpitService.getKpis(
        'mine',
        'not-an-id'
      );
      Test.stopTest();

      Assert.isTrue(
        k.viewingOwnBook,
        'Junk in advisorId must fall back to the caller rather than throwing.'
      );
      Assert.areEqual(1, k.householdCount, 'And still return the real book.');
    }
  }
}
