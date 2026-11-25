import assert from "node:assert/strict";
import { it } from "node:test";
import { buildOnboardingRequests, type OnboardingPurpose } from "../src/lib/auth.ts";

const profiles = [
  ["personal", "salary", "personal", ["personal"], true, false],
  ["personal", "freelance", "personal", ["freelancer"], true, false],
  ["personal", "both", "personal", ["personal", "freelancer"], true, false],
  ["personal", "other", "personal", ["personal"], true, false],
  ["sole_owner", "service", "all", ["small_business"], true, true],
  ["company", "retail", "business", ["general_business"], false, true],
] as const satisfies readonly (readonly [OnboardingPurpose, string, string, readonly string[], boolean, boolean])[];

for (const [purpose, profile, scope, roles, personal, business] of profiles) {
  it(`sends matching v2 preferences and workspace creation requests for ${purpose} / ${profile}`, () => {
    const { preferences, workspaces } = buildOnboardingRequests(purpose, profile, "  Acme  ");
    assert.deepEqual(preferences, {
      flow_version: 2,
      space_choice: scope,
      selected_roles: roles,
      preferences: { purpose, profile, ...(business ? { business_name: "Acme" } : {}) },
    });
    assert.equal(workspaces.space_choice, scope);
    assert.equal(Boolean(workspaces.personal), personal);
    assert.equal(Boolean(workspaces.business), business);
    if (business) {
      assert.equal(workspaces.business?.name, "Acme");
      assert.equal(workspaces.business?.business_type, profile);
    }
  });
}
