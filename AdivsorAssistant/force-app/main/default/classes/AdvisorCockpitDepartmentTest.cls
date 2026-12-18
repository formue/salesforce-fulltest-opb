/**
 * Tests for AdvisorCockpitDepartment. The role walk is tested on an in-memory tree, so no
 * users or roles are created; the end-to-end view-as behaviour, with real roles, is
 * covered in AdvisorCockpitServiceTest.
 */
@IsTest
private class AdvisorCockpitDepartmentTest {
  // Fake UserRole Ids (key prefix 00E): the walk only compares them.
  private static final Id TOP = '00E000000000001';
  private static final Id BRANCH_A = '00E000000000002';
  private static final Id BRANCH_B = '00E000000000003';
  private static final Id ADVISOR_A = '00E000000000004';
  private static final Id ADVISOR_B = '00E000000000005';
  private static final Id JUNIOR_A = '00E000000000006';

  /** TOP → (BRANCH_A → ADVISOR_A → JUNIOR_A), (BRANCH_B → ADVISOR_B). */
  private static Map<Id, List<Id>> tree() {
    return new Map<Id, List<Id>>{
      TOP => new List<Id>{ BRANCH_A, BRANCH_B },
      BRANCH_A => new List<Id>{ ADVISOR_A },
      ADVISOR_A => new List<Id>{ JUNIOR_A },
      BRANCH_B => new List<Id>{ ADVISOR_B }
    };
  }

  @IsTest
  static void aManagerReachesEveryRoleBelowAtAnyDepth() {
    Set<Id> below = AdvisorCockpitDepartment.belowRole(BRANCH_A, tree());

    Assert.areEqual(
      new Set<Id>{ ADVISOR_A, JUNIOR_A },
      below,
      'A branch manager reaches the advisors under them and the roles under those.'
    );
  }

  @IsTest
  static void theManagersOwnRoleAndOtherBranchesAreNotTheDepartment() {
    Set<Id> below = AdvisorCockpitDepartment.belowRole(BRANCH_A, tree());

    Assert.isFalse(
      below.contains(BRANCH_A),
      'Peers in the manager\'s own role are not their department.'
    );
    Assert.isFalse(
      below.contains(ADVISOR_B),
      'Another branch\'s advisors are not the department, even under the same parent.'
    );
    Assert.isFalse(below.contains(TOP), 'Nor is anyone above the manager.');
  }

  @IsTest
  static void theTopRoleReachesEveryBranch() {
    Set<Id> below = AdvisorCockpitDepartment.belowRole(TOP, tree());

    Assert.areEqual(
      5,
      below.size(),
      'Every role under the top role is included.'
    );
  }

  @IsTest
  static void aRoleWithNobodyBelowHasNoDepartment() {
    Assert.isTrue(
      AdvisorCockpitDepartment.belowRole(JUNIOR_A, tree()).isEmpty(),
      'A leaf role has no department.'
    );
  }

  @IsTest
  static void aBlankAdvisorIsNeverInTheDepartment() {
    Assert.isFalse(
      AdvisorCockpitDepartment.isInDepartment(null),
      'A blank advisor is never in anyone\'s department.'
    );
  }
}
