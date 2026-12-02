import mongoose from "mongoose";
import { extname } from "node:path";
import { deleteDocument, deleteVideo, privateDocumentUrl, privateVideoUrl, uploadDocument, uploadVideo } from "../assignments/cloudinary.service.js";
import { Enrollment } from "../enrollments/enrollment.model.js";
import { Membership } from "../memberships/membership.model.js";
import { SchoolClass } from "./class.model.js";
import { ClassResource } from "./class-resource.model.js";
import { StudentAttendance } from "./student-attendance.model.js";
import { StudentProgress } from "./student-progress.model.js";
import { getMonthPeriod, getMonthlyClassMetrics, getMonthlyStudentMetrics } from "./class-learning.metrics.js";
import { StudentProfile } from "../students/student-profile.model.js";
import { getVisibleClass } from "./class.controller.js";
import { createProgressReportPdf } from "./progress-report.pdf.js";
import { HttpError } from "../../utils/http-error.js";
import { notifyMemberships } from "../notifications/notification.service.js";
import { isLocalDateTimeAtOrBefore, localDateTimeInZone, weekdayForDate } from "../../utils/time-zone.js";

function safeResource(resource) {
  const value = resource.toObject ? resource.toObject() : resource;
  return {
    ...value,
    attachment: value.attachment
      ? { originalFilename: value.attachment.originalFilename, format: value.attachment.format, bytes: value.attachment.bytes }
      : undefined,
  };
}

async function listActiveStudents(organizationId, classId, studentId) {
  const filter = { organization: organizationId, class: classId, status: "active" };
  if (studentId) filter.student = studentId;
  const enrollments = await Enrollment.find(filter)
    .populate({ path: "student", select: "user", populate: { path: "user", select: "firstName lastName email" } })
    .sort({ enrolledAt: 1, _id: 1 })
    .lean();
  return enrollments.filter((enrollment) => enrollment.student);
}

async function requireEditableClass(req) {
  if (!["admin", "teacher"].includes(req.membership.role)) {
    throw new HttpError(403, "Teacher permission required");
  }
  const schoolClass = await getVisibleClass(req);
  if (schoolClass.status !== "active") throw new HttpError(404, "Active class not found");
  return schoolClass;
}

export async function listClassResources(req, res) {
  const schoolClass = await getVisibleClass(req);
  const resources = await ClassResource.find({
    organization: req.organization._id,
    class: schoolClass._id,
  }).sort({ createdAt: -1, _id: -1 }).lean();
  res.json({ success: true, data: resources.map(safeResource) });
}

export async function createClassResource(req, res) {
  const schoolClass = await requireEditableClass(req);
  const type = req.body.type;
  if (["pdf", "video"].includes(type) && !req.file) {
    throw new HttpError(400, type === "pdf" ? "Choose a PDF to upload" : "Choose a video to upload");
  }
  if (!["pdf", "video"].includes(type) && req.file) {
    throw new HttpError(400, "Files are only accepted for PDF and video resources");
  }
  const uploadedPdf = req.file && extname(req.file.originalname).toLowerCase() === ".pdf";
  if (req.file && ((type === "pdf") !== uploadedPdf)) {
    throw new HttpError(400, "The uploaded file type must match the selected resource type");
  }

  let attachment;
  try {
    if (type === "pdf") attachment = await uploadDocument(req.file, req.organization._id, req.app.locals.config);
    if (type === "video") attachment = await uploadVideo(req.file, req.organization._id, req.app.locals.config);
    const resource = await ClassResource.create({
      organization: req.organization._id,
      class: schoolClass._id,
      teacher: req.membership._id,
      ...req.body,
      ...(attachment ? { attachment } : {}),
    });
    res.status(201).json({ success: true, data: safeResource(resource) });
  } catch (error) {
    if (attachment) {
      if (type === "video") await deleteVideo(attachment, req.app.locals.config);
      else await deleteDocument(attachment, req.app.locals.config);
    }
    throw error;
  }
}

export async function deleteClassResource(req, res) {
  const schoolClass = await requireEditableClass(req);
  const resource = await ClassResource.findOneAndDelete({
    _id: req.params.resourceId,
    organization: req.organization._id,
    class: schoolClass._id,
  });
  if (!resource) throw new HttpError(404, "Class resource not found");
  if (resource.attachment) {
    if (resource.type === "video") await deleteVideo(resource.attachment, req.app.locals.config);
    else await deleteDocument(resource.attachment, req.app.locals.config);
  }
  res.json({ success: true, data: { id: resource._id } });
}

export async function getClassResourceFile(req, res) {
  const schoolClass = await getVisibleClass(req);
  const resource = await ClassResource.findOne({
    _id: req.params.resourceId,
    organization: req.organization._id,
    class: schoolClass._id,
  }).select("type attachment");
  if (!resource?.attachment) throw new HttpError(404, "Class resource file not found");
  const url = resource.type === "video"
    ? privateVideoUrl(resource.attachment, req.app.locals.config)
    : privateDocumentUrl(resource.attachment, req.app.locals.config);
  res.redirect(url);
}

export async function getClassLearning(req, res) {
  const schoolClass = await getVisibleClass(req);
  const period = getMonthPeriod(req.validatedQuery.month);
  const studentId = req.membership.role === "student" ? req.membership._id : undefined;
  const [resources, enrollments, progressRecords] = await Promise.all([
    ClassResource.find({ organization: req.organization._id, class: schoolClass._id })
      .sort({ createdAt: -1, _id: -1 }).lean(),
    listActiveStudents(req.organization._id, schoolClass._id, studentId),
    StudentProgress.find({
      organization: req.organization._id,
      class: schoolClass._id,
      month: period.month,
      ...(studentId ? { student: studentId } : {}),
    }).lean(),
  ]);
  const metricsByStudent = await getMonthlyClassMetrics(
    req.organization._id,
    schoolClass._id,
    enrollments.map((enrollment) => enrollment.student._id),
    period,
  );
  const progressByStudent = new Map(progressRecords.map((record) => [record.student.toString(), record]));
  const students = enrollments.map((enrollment) => {
    const membership = enrollment.student;
    const metrics = metricsByStudent.get(membership._id.toString());
    const progress = progressByStudent.get(membership._id.toString()) || null;
    if (req.membership.role === "student" && progress) delete progress.teacherNotes;
    return {
      membershipId: membership._id,
      user: membership.user,
      enrolledAt: enrollment.enrolledAt,
      progress,
      ...metrics,
    };
  });
  res.json({
    success: true,
    data: {
      month: period.month,
      resources: resources.map(safeResource),
      students,
    },
  });
}

export async function updateStudentProgress(req, res) {
  const schoolClass = await requireEditableClass(req);
  const enrollment = await Enrollment.exists({
    organization: req.organization._id,
    class: schoolClass._id,
    student: req.body.studentMembershipId,
    status: "active",
  });
  if (!enrollment) throw new HttpError(404, "Active student enrollment not found");

  const { studentMembershipId, month, ...progressData } = req.body;
  const filter = {
    organization: req.organization._id,
    class: schoolClass._id,
    student: studentMembershipId,
    month,
  };
  const progress = await StudentProgress.findOneAndUpdate(
    filter,
    { $set: { ...progressData, updatedBy: req.membership._id }, $setOnInsert: filter },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
  ).lean();
  res.json({ success: true, data: progress });
}

export async function updateStudentAttendance(req, res) {
  const schoolClass = await requireEditableClass(req);
  const timeZone = req.organization.timeZone || "UTC";
  const now = new Date();
  const currentDate = localDateTimeInZone(now, timeZone).date;
  if (req.body.sessionDate > currentDate) {
    throw new HttpError(400, "Attendance cannot be recorded for a future date");
  }
  const scheduledSessions = schoolClass.timetable.filter(
    (slot) => slot.dayOfWeek === weekdayForDate(req.body.sessionDate),
  );
  if (!scheduledSessions.length) {
    throw new HttpError(400, "Attendance can only be recorded on a scheduled class day");
  }
  if (!scheduledSessions.every((slot) => (
    isLocalDateTimeAtOrBefore(req.body.sessionDate, slot.endTime, timeZone, now)
  ))) {
    throw new HttpError(400, "Attendance can only be recorded after all scheduled sessions have ended");
  }

  const studentIds = req.body.records.map((record) => record.studentMembershipId);
  const activeStudentIds = await Enrollment.find({
    organization: req.organization._id,
    class: schoolClass._id,
    status: "active",
  }).distinct("student");
  const activeStudents = new Set(activeStudentIds.map((studentId) => studentId.toString()));
  if (
    activeStudents.size !== studentIds.length
    || studentIds.some((studentId) => !activeStudents.has(studentId))
  ) {
    throw new HttpError(400, "Include every active student in this class when recording attendance");
  }

  const attendanceRecords = req.body.records.map(({ studentMembershipId, status }) => ({
    organization: req.organization._id,
    class: schoolClass._id,
    student: studentMembershipId,
    sessionDate: req.body.sessionDate,
    status,
    markedBy: req.membership._id,
  }));
  const databaseSession = await mongoose.startSession();
  try {
    await databaseSession.withTransaction(async () => {
      if (await StudentAttendance.exists({
        organization: req.organization._id,
        class: schoolClass._id,
        sessionDate: req.body.sessionDate,
      }).session(databaseSession)) {
        throw new HttpError(409, "Attendance has already been recorded for this class session");
      }
      await StudentAttendance.insertMany(attendanceRecords, { session: databaseSession });
    });
  } catch (error) {
    if (error.code === 11000) {
      throw new HttpError(409, "Attendance has already been recorded for one or more students in this session");
    }
    throw error;
  } finally {
    await databaseSession.endSession();
  }
  await Promise.all(req.body.records.map(({ studentMembershipId, status }) => notifyMemberships({
    organization: req.organization._id,
    recipients: [studentMembershipId],
    type: "attendance_marked",
    title: `Attendance updated · ${schoolClass.name}`,
    message: `Your attendance for ${req.body.sessionDate} was marked ${status}.`,
    schoolClass,
  })));
  res.json({ success: true, data: { sessionDate: req.body.sessionDate, updated: studentIds.length } });
}

export async function downloadProgressReport(req, res) {
  const schoolClass = await getVisibleClass(req);
  const studentId = req.params.studentId;
  if (!/^[a-f\d]{24}$/i.test(studentId)) throw new HttpError(400, "Invalid student membership ID");
  if (req.membership.role === "student" && req.membership._id.toString() !== studentId) {
    throw new HttpError(403, "You do not have permission");
  }
  const [enrollment, membership, studentProfile] = await Promise.all([
    Enrollment.exists({
      organization: req.organization._id,
      class: schoolClass._id,
      student: studentId,
      status: "active",
    }),
    Membership.findOne({
      _id: studentId,
      organization: req.organization._id,
      role: "student",
    }).populate("user", "firstName lastName avatarUrl"),
    StudentProfile.findOne({
      organization: req.organization._id,
      membership: studentId,
    }).select("studentNumber gender").lean(),
  ]);
  if (!enrollment || !membership) throw new HttpError(404, "Active student enrollment not found");

  const period = getMonthPeriod(req.validatedQuery.month);
  const [progress, metrics] = await Promise.all([
    StudentProgress.findOne({
      organization: req.organization._id,
      class: schoolClass._id,
      student: studentId,
      month: period.month,
    }).select("-teacherNotes").lean(),
    getMonthlyStudentMetrics(req.organization._id, schoolClass._id, studentId, period),
  ]);
  const studentName = [membership.user.firstName, membership.user.lastName].filter(Boolean).join(" ");
  const pdf = await createProgressReportPdf({
    studentName,
    student: {
      studentNumber: studentProfile?.studentNumber || "",
      gender: studentProfile?.gender || "",
      avatarUrl: membership.user.avatarUrl || "",
    },
    school: {
      name: req.organization.name,
      logoUrl: req.organization.logoUrl || "",
    },
    teacherName: [
      schoolClass.teacher?.user?.firstName,
      schoolClass.teacher?.user?.lastName,
    ].filter(Boolean).join(" "),
    className: schoolClass.name,
    courseName: schoolClass.course?.name,
    monthLabel: period.monthLabel,
    generatedAt: new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "UTC" }).format(new Date()),
    ...metrics,
    progress: {
      rating: progress?.rating ?? null,
      grade: progress?.grade ?? null,
      currentTopic: progress?.currentTopic || "",
      nextTopic: progress?.nextTopic || "",
      feedback: progress?.feedback || "",
    },
  });
  const filename = `progress-report-${period.month}-${studentId}.pdf`;
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(pdf);
}
