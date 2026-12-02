import { Membership } from "../memberships/membership.model.js";
import { SchoolClass } from "../classes/class.model.js";
import { Enrollment } from "../enrollments/enrollment.model.js";
import { User } from "../users/user.model.js";
import { HttpError } from "../../utils/http-error.js";

export function isChatRolePair(firstRole, secondRole) {
  return (
    (firstRole === "admin" && secondRole === "teacher")
    || (firstRole === "teacher" && secondRole === "admin")
    || (firstRole === "teacher" && secondRole === "student")
    || (firstRole === "student" && secondRole === "teacher")
  );
}

export async function listChatContacts(organizationId, membership) {
  let contactIds = [];
  if (membership.role === "admin") {
    contactIds = await Membership.find({
      organization: organizationId,
      role: "teacher",
      status: "active",
    }).distinct("_id");
  } else if (membership.role === "teacher") {
    const [classIds, admins] = await Promise.all([
      SchoolClass.find({
        organization: organizationId,
        teacher: membership._id,
        status: "active",
      }).distinct("_id"),
      Membership.find({
        organization: organizationId,
        role: "admin",
        status: "active",
      }).distinct("_id"),
    ]);
    const students = classIds.length
      ? await Enrollment.find({
        organization: organizationId,
        class: { $in: classIds },
        status: "active",
      }).distinct("student")
      : [];
    contactIds = [...admins, ...students];
  } else if (membership.role === "student") {
    const enrollments = await Enrollment.find({
      organization: organizationId,
      student: membership._id,
      status: "active",
    }).populate({
      path: "class",
      match: { organization: organizationId, status: "active" },
      select: "teacher",
    }).select("class");
    contactIds = enrollments.map((enrollment) => enrollment.class?.teacher).filter(Boolean);
  }

  const contacts = await Membership.find({
    _id: { $in: [...new Set(contactIds.map((id) => id.toString()))] },
    organization: organizationId,
    status: "active",
  }).populate({
    path: "user",
    match: { status: "active" },
    select: "firstName lastName avatarUrl",
  });

  return contacts
    .filter((contact) => contact.user)
    .map((contact) => ({
      membershipId: contact._id,
      role: contact.role,
      user: {
        _id: contact.user._id,
        firstName: contact.user.firstName,
        lastName: contact.user.lastName,
        avatarUrl: contact.user.avatarUrl,
      },
    }))
    .sort((a, b) => {
      const aName = `${a.user.firstName} ${a.user.lastName}`.toLowerCase();
      const bName = `${b.user.firstName} ${b.user.lastName}`.toLowerCase();
      return aName.localeCompare(bName);
    });
}

export async function requireEligibleChatPair(organizationId, first, second) {
  if (!second || !isChatRolePair(first.role, second.role)) {
    throw new HttpError(403, "You cannot start a conversation with this member");
  }
  const activeUser = await User.exists({ _id: second.user, status: "active" });
  if (!activeUser) throw new HttpError(403, "The other member is not active");

  const teacher = first.role === "teacher" ? first : second.role === "teacher" ? second : null;
  const student = first.role === "student" ? first : second.role === "student" ? second : null;
  if (!teacher || !student) return;

  const classIds = await SchoolClass.find({
    organization: organizationId,
    teacher: teacher._id,
    status: "active",
  }).distinct("_id");
  const enrollment = classIds.length
    ? await Enrollment.exists({
      organization: organizationId,
      class: { $in: classIds },
      student: student._id,
      status: "active",
    })
    : null;
  if (!enrollment) {
    throw new HttpError(403, "Teachers can only chat with students in their active classes");
  }
}
