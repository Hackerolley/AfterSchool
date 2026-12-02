import assert from "node:assert/strict";
import test from "node:test";
import bcrypt from "bcryptjs";
import { Membership } from "../src/modules/memberships/membership.model.js";
import { resetUserPassword } from "../src/modules/users/user.controller.js";
import { User } from "../src/modules/users/user.model.js";

test("admin password resets return a role-specific temporary password and require a change", async (t) => {
  let role = "student";
  const user = {
    _id: "user-id",
    passwordHash: "old-hash",
    async save() {},
  };
  const membershipUpdates = [];
  t.mock.method(Membership, "findOne", async (filter) => {
    assert.equal(filter.organization, "organization-id");
    assert.deepEqual(filter.role, { $in: ["student", "teacher"] });
    return { user: user._id, role };
  });
  t.mock.method(Membership, "updateMany", async (...args) => {
    membershipUpdates.push(args);
  });
  t.mock.method(User, "findById", async () => user);

  const passwords = [];
  for (role of ["student", "teacher"]) {
    const headers = {};
    const response = {
      set(name, value) {
        headers[name] = value;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };

    await resetUserPassword({
      params: { membershipId: "membership-id" },
      organization: { _id: "organization-id" },
    }, response);

    const temporaryPassword = response.body.data.temporaryPassword;
    assert.match(temporaryPassword, new RegExp(`^${role}-[A-Za-z0-9_-]{24}$`));
    assert.notEqual(temporaryPassword, `${role}password`);
    assert.equal(await bcrypt.compare(temporaryPassword, user.passwordHash), true);
    assert.equal(response.body.data.mustChangePassword, true);
    assert.equal(headers["Cache-Control"], "no-store");
    passwords.push(temporaryPassword);
  }

  assert.notEqual(passwords[0], passwords[1]);
  assert.equal(membershipUpdates.length, 2);
  assert.deepEqual(membershipUpdates[0][1], { $set: { mustChangePassword: true } });
});
