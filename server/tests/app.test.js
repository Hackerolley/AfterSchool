import assert from "node:assert/strict";
import test from "node:test";
import session from "express-session";
import request from "supertest";
import { createApp } from "../src/app.js";
import { requirePlatformAdmin } from "../src/middleware/authenticate.js";
import { changePasswordSchema, loginSchema, platformAdminLoginSchema } from "../src/modules/auth/auth.validator.js";
import { Membership } from "../src/modules/memberships/membership.model.js";
import { Notification } from "../src/modules/notifications/notification.model.js";
import {
  createOrganizationSchema,
  listOrganizationMembershipsQuerySchema,
  listOrganizationsQuerySchema,
  updateMemberIdFormatsSchema,
  updateOrganizationSchema,
  updateOrganizationTimeZoneSchema,
  updatePlatformMembershipStatusSchema,
} from "../src/modules/organizations/organization.validator.js";
import {
  createUserSchema,
  resetUserPasswordSchema,
  updateStudentSchema,
  updateTeacherSchema,
} from "../src/modules/users/user.validator.js";
import {
  createClassResourceSchema,
  listClassLearningQuerySchema,
  updateStudentAttendanceSchema,
  updateStudentProgressSchema,
} from "../src/modules/classes/class-learning.validator.js";
import {
  listAttendanceQuerySchema,
  recordAttendanceSchema,
  updateClassSchema,
  updateClassTimetableSchema,
} from "../src/modules/classes/class.validator.js";
import { updateCourseSchema } from "../src/modules/courses/course.validator.js";
import {
  canonicalYouTubeUrl,
  createAssignmentSchema,
  reviewAssignmentSubmissionSchema,
  submitAssignmentSchema,
} from "../src/modules/assignments/assignment.validator.js";
import { privateDocumentUrl, privateVideoUrl } from "../src/modules/assignments/cloudinary.service.js";
import { createProgressReportPdf } from "../src/modules/classes/progress-report.pdf.js";
import { createLibraryItemSchema } from "../src/modules/library/library.validator.js";
import { listVersesQuerySchema, updateProgressSchema } from "../src/modules/quran/quran.validator.js";
import { listChapters, listRecitations, listVerses } from "../src/modules/quran/quran.controller.js";
import { requireQuranAccess, schoolHasQuranAccess } from "../src/modules/quran/quran.access.js";
import {
  chatTypingSchema,
  conversationIdSchema,
  createConversationSchema,
  sendMessageSchema,
} from "../src/modules/chat/chat.validator.js";
import { isChatRolePair } from "../src/modules/chat/chat.service.js";
import { clearAlQuranCache, fetchAlQuranContent } from "../src/modules/quran/quran.service.js";
import { isSupportedImage } from "../src/modules/settings/settings.upload.js";
import { formatMemberId } from "../src/modules/users/user-id.js";
import {
  isLocalDateTimeAtOrBefore,
  isValidTimeZone,
  localDateTimeInZone,
  weekdayForDate,
} from "../src/utils/time-zone.js";

function makeApp(configOverrides = {}) {
  return createApp({
    config: {
      NODE_ENV: "test",
      SESSION_SECRET: "test-session-secret-at-least-32-characters",
      SESSION_MAX_AGE_MS: 60_000,
      COOKIE_SAME_SITE: "lax",
      clientOrigins: ["http://localhost:5173"],
      trustProxy: 0,
      ...configOverrides,
    },
    sessionStore: new session.MemoryStore(),
    getDatabaseState: () => "connected",
  });
}

test("health check reports MongoDB connectivity", async () => {
  const response = await request(makeApp()).get("/api/v1/health").expect(200);
  assert.match(response.headers["content-security-policy"], /frame-src 'self' https:\/\/www\.youtube-nocookie\.com/);
  assert.deepEqual(response.body, {
    success: true,
    data: { status: "ok", database: "connected" },
  });
});

test("chat endpoints require an authenticated school session", async () => {
  await request(makeApp()).get("/api/v1/chat/contacts").expect(401);
});

test("AI endpoints require an authenticated school session", async () => {
  const agent = request.agent(makeApp());
  const csrfResponse = await agent.get("/api/v1/auth/csrf").expect(200);
  const paths = [
    ["/api/v1/ai/classes/507f1f77bcf86cd799439011/student-insights", { studentMembershipId: "507f1f77bcf86cd799439012", month: "2026-03" }],
    ["/api/v1/ai/classes/507f1f77bcf86cd799439011/report-comment", { studentMembershipId: "507f1f77bcf86cd799439012", month: "2026-03" }],
    ["/api/v1/ai/classes/507f1f77bcf86cd799439011/assignment-draft", { prompt: "Create a fractions exercise." }],
  ];
  for (const [path, body] of paths) {
    const response = await agent
      .post(path)
      .set("X-CSRF-Token", csrfResponse.body.data.csrfToken)
      .send(body)
      .expect(401);
    assert.equal(response.body.message, "Authentication required");
  }
});

test("chat validation limits conversations to valid IDs and bounded non-empty messages", () => {
  const membershipId = "507f1f77bcf86cd799439011";
  assert.equal(createConversationSchema.safeParse({
    participantMembershipId: membershipId,
  }).success, true);
  assert.equal(conversationIdSchema.safeParse({ conversationId: "invalid" }).success, false);
  assert.equal(sendMessageSchema.safeParse({ conversationId: membershipId, content: "  hello  " }).success, true);
  assert.equal(sendMessageSchema.safeParse({ conversationId: membershipId, content: "   " }).success, false);
  assert.equal(sendMessageSchema.safeParse({ conversationId: membershipId, content: "x".repeat(2001) }).success, false);
});

test("chat typing status requires a valid conversation and boolean state", () => {
  const conversationId = "507f1f77bcf86cd799439011";
  assert.equal(chatTypingSchema.safeParse({ conversationId, isTyping: true }).success, true);
  assert.equal(chatTypingSchema.safeParse({ conversationId, isTyping: false }).success, true);
  assert.equal(chatTypingSchema.safeParse({ conversationId, isTyping: "true" }).success, false);
  assert.equal(chatTypingSchema.safeParse({ conversationId: "invalid", isTyping: true }).success, false);
});

test("chat role pairs are restricted to admin-teacher and teacher-student", () => {
  assert.equal(isChatRolePair("admin", "teacher"), true);
  assert.equal(isChatRolePair("teacher", "student"), true);
  assert.equal(isChatRolePair("admin", "student"), false);
  assert.equal(isChatRolePair("student", "student"), false);
});

test("school ID formats validate and generate dated sequential identifiers", () => {
  const date = new Date("2026-11-07T12:00:00.000Z");
  assert.equal(formatMemberId("ST-{DD}{MM}{YY}{SEQ:3}", date, 1), "ST-071126001");
  assert.equal(formatMemberId("IN-{YY}-{SEQ:4}", date, 12), "IN-26-0012");
  assert.equal(updateMemberIdFormatsSchema.safeParse({
    student: "ST-{DD}{MM}{YY}{SEQ:3}",
    teacher: "IN-{DD}{MM}{YY}{SEQ:3}",
  }).success, true);
  assert.equal(updateMemberIdFormatsSchema.safeParse({
    student: "ST-{DD}{MM}{YY}",
    teacher: "IN-{SEQ}",
  }).success, false);
});

test("school time zones validate and attendance uses the school's local clock", () => {
  assert.equal(updateOrganizationTimeZoneSchema.safeParse({ timeZone: "Africa/Cairo" }).success, true);
  assert.equal(updateOrganizationTimeZoneSchema.safeParse({ timeZone: "Not/A_Timezone" }).success, false);
  assert.equal(isValidTimeZone("UTC"), true);
  assert.equal(weekdayForDate("2026-11-12"), 4);

  const beforeClassEnds = new Date("2026-11-12T14:59:00.000Z");
  const afterClassEnds = new Date("2026-11-12T15:00:00.000Z");
  assert.deepEqual(localDateTimeInZone(afterClassEnds, "Africa/Cairo"), {
    date: "2026-11-12",
    time: "17:00",
  });
  assert.equal(isLocalDateTimeAtOrBefore("2026-11-12", "17:00", "Africa/Cairo", beforeClassEnds), false);
  assert.equal(isLocalDateTimeAtOrBefore("2026-11-12", "17:00", "Africa/Cairo", afterClassEnds), true);
  assert.equal(isLocalDateTimeAtOrBefore("2026-11-11", "23:59", "Africa/Cairo", beforeClassEnds), true);
});

test("private assignment document URLs use authenticated, expiring Cloudinary downloads", () => {
  const attachment = {
    publicId: "afterschool/example/reading",
    originalFilename: "reading.pdf",
    format: "pdf",
  };
  assert.throws(
    () => privateDocumentUrl(attachment, {}),
    (error) => error.status === 503,
  );
  const before = Math.floor(Date.now() / 1000);
  const url = new URL(privateDocumentUrl(attachment, {
    CLOUDINARY_CLOUD_NAME: "test-cloud",
    CLOUDINARY_API_KEY: "test-api-key",
    CLOUDINARY_API_SECRET: "test-api-secret",
  }));
  assert.equal(url.hostname, "api.cloudinary.com");
  assert.match(url.pathname, /\/download$/);
  assert.equal(url.searchParams.get("type"), "authenticated");
  assert.equal(url.searchParams.get("public_id"), "afterschool/example/reading.pdf");
  const expiresAt = Number(url.searchParams.get("expires_at"));
  assert.ok(expiresAt >= before + 300 && expiresAt <= before + 301);
  assert.equal(url.searchParams.get("attachment"), "reading.pdf");
});

test("private class video URLs use authenticated, expiring inline Cloudinary downloads", () => {
  const before = Math.floor(Date.now() / 1000);
  const url = new URL(privateVideoUrl({
    publicId: "afterschool/example/class-videos/lesson",
    format: "mp4",
  }, {
    CLOUDINARY_CLOUD_NAME: "test-cloud",
    CLOUDINARY_API_KEY: "test-api-key",
    CLOUDINARY_API_SECRET: "test-api-secret",
  }));
  assert.equal(url.hostname, "api.cloudinary.com");
  assert.match(url.pathname, /\/download$/);
  assert.equal(url.searchParams.get("type"), "authenticated");
  assert.equal(url.searchParams.get("attachment"), "false");
  const expiresAt = Number(url.searchParams.get("expires_at"));
  assert.ok(expiresAt >= before + 300 && expiresAt <= before + 301);
});

test("health check is unavailable when MongoDB is disconnected", async () => {
  const app = createApp({
    config: {
      NODE_ENV: "test",
      SESSION_SECRET: "test-session-secret-at-least-32-characters",
      SESSION_MAX_AGE_MS: 60_000,
      COOKIE_SAME_SITE: "lax",
      clientOrigins: [],
      trustProxy: 0,
    },
    sessionStore: new session.MemoryStore(),
    getDatabaseState: () => "disconnected",
  });
  const response = await request(app).get("/api/v1/health").expect(503);
  assert.equal(response.body.data.database, "disconnected");
});

test("Quran routes require an authenticated school student", async () => {
  await request(makeApp()).get("/api/v1/quran/chapters").expect(401);
  await request(makeApp()).get("/api/v1/quran/progress").expect(401);
});

test("Quran access follows school curriculum and preserves existing schools", () => {
  assert.equal(schoolHasQuranAccess("quran"), true);
  assert.equal(schoolHasQuranAccess("both"), true);
  assert.equal(schoolHasQuranAccess("western"), false);
  assert.equal(schoolHasQuranAccess(undefined), true);
  assert.equal(schoolHasQuranAccess("unknown"), false);
  let blocked;
  requireQuranAccess({ organization: { schoolType: "western" } }, {}, (error) => { blocked = error; });
  assert.equal(blocked.status, 403);
  let allowed = false;
  requireQuranAccess({ organization: { schoolType: "both" } }, {}, (error) => { allowed = !error; });
  assert.equal(allowed, true);
});

test("Quran progress actions validate goals and canonical verse keys", () => {
  assert.equal(listVersesQuerySchema.safeParse({}).success, true);
  assert.equal(listVersesQuerySchema.safeParse({
    page: "2",
    recitation: "ar.alafasy",
    translation: "en.sahih",
  }).success, true);
  assert.equal(listVersesQuerySchema.safeParse({
    recitation: "../invalid",
  }).success, false);
  assert.equal(updateProgressSchema.safeParse({ action: "goal", dailyGoal: 5 }).success, true);
  assert.equal(updateProgressSchema.safeParse({ action: "goal", dailyGoal: 0 }).success, false);
  assert.equal(updateProgressSchema.safeParse({ action: "bookmark", verseKey: "2:255" }).success, true);
  assert.equal(updateProgressSchema.safeParse({ action: "read", verseKey: "115:1" }).success, false);
  assert.equal(updateProgressSchema.safeParse({ action: "memorize", verseKey: "2:0" }).success, false);
});

test("AlQuran Cloud requests need no credentials and cache successful content", async () => {
  const originalFetch = global.fetch;
 let callCount = 0;
 clearAlQuranCache();
 global.fetch = async (url, options) => {
   callCount += 1;
   assert.equal(String(url), "https://api.alquran.cloud/v1/surah");
   assert.equal(options.headers.Accept, "application/json");
   assert.equal(options.headers.Authorization, undefined);
   return new Response(JSON.stringify({
     code: 200,
     status: "OK",
     data: [{ number: 1 }],
   }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
   assert.deepEqual(await fetchAlQuranContent("/surah"), [{ number: 1 }]);
   assert.deepEqual(await fetchAlQuranContent("/surah"), [{ number: 1 }]);
   assert.equal(callCount, 1);
  } finally {
    global.fetch = originalFetch;
   clearAlQuranCache();
  }
});

test("Quran catalogs and verses are adapted from AlQuran Cloud editions", async () => {
  const originalFetch = global.fetch;
 clearAlQuranCache();
 global.fetch = async (url) => {
   const requestUrl = String(url);
   let data;
   if (requestUrl.endsWith("/surah")) {
     data = [{
       number: 1,
       name: "الفاتحة",
       englishName: "Al-Faatiha",
       numberOfAyahs: 2,
     }];
   } else if (requestUrl.endsWith("/edition?format=audio&type=versebyverse")) {
     data = [{
       identifier: "ar.alafasy",
       englishName: "Alafasy",
       name: "مشاري العفاسي",
       format: "audio",
       type: "versebyverse",
     }];
   } else {
     data = [
       {
         numberOfAyahs: 2,
         edition: { identifier: "quran-uthmani" },
         ayahs: [
           { number: 1, numberInSurah: 1, text: "\uFEFFبِسْمِ اللَّهِ" },
           { number: 2, numberInSurah: 2, text: "الْحَمْدُ لِلَّهِ" },
         ],
       },
       {
         edition: { identifier: "en.sahih" },
         ayahs: [
           { text: "In the name of Allah." },
           { text: "All praise is due to Allah." },
         ],
       },
       {
         edition: { identifier: "ar.alafasy" },
         ayahs: [
           { audio: "https://cdn.example/1.mp3" },
           { audio: "https://cdn.example/2.mp3" },
         ],
       },
     ];
   }
   return new Response(JSON.stringify({ code: 200, status: "OK", data }), {
     status: 200,
     headers: { "Content-Type": "application/json" },
   });
 };

 const response = { json(payload) { this.body = payload; } };
  try {
   await listChapters({ app: { locals: {} } }, response);
   assert.deepEqual(response.body.data[0], {
     id: 1,
     name_simple: "Al-Faatiha",
     name_arabic: "الفاتحة",
     verses_count: 2,
   });

   await listRecitations({ app: { locals: {} } }, response);
   assert.equal(response.body.data[0].id, "ar.alafasy");
   assert.equal(response.body.data[0].reciter_name, "Alafasy");

   await listVerses({
     app: { locals: {} },
     params: { chapterId: "1" },
     validatedQuery: { page: 1, recitation: "ar.alafasy", translation: "en.sahih" },
   }, response);
   assert.deepEqual(response.body.data.verses[0], {
     id: 1,
     verse_key: "1:1",
     verse_number: 1,
     text_uthmani: "بِسْمِ اللَّهِ",
     text_uthmani_simple: "بِسْمِ اللَّهِ",
     translations: [{ text: "In the name of Allah." }],
     audio: { url: "https://cdn.example/1.mp3" },
   });
   assert.deepEqual(response.body.data.pagination, { current_page: 1, total_pages: 1 });
  } finally {
    global.fetch = originalFetch;
   clearAlQuranCache();
  }
});

test("AlQuran Cloud rate limits return a retryable service error", async () => {
 const originalFetch = global.fetch;
 clearAlQuranCache();
 global.fetch = async () => new Response(JSON.stringify({
   code: 429,
   status: "Too Many Requests",
   data: null,
 }), {
   status: 429,
   headers: { "Content-Type": "application/json" },
 });
 try {
   await assert.rejects(
     fetchAlQuranContent("/surah"),
     (error) => error.status === 503 && /busy/.test(error.message),
   );
 } finally {
   global.fetch = originalFetch;
   clearAlQuranCache();
 }
});

test("assignment routes require a signed-in school member", async () => {
  await request(makeApp()).get("/api/v1/assignments").expect(401);
});

test("library routes require a signed-in school member", async () => {
  const agent = request.agent(makeApp());
  const csrfResponse = await agent.get("/api/v1/auth/csrf").expect(200);
  await agent.get("/api/v1/library").expect(401);
  await agent
    .post("/api/v1/library")
    .set("X-CSRF-Token", csrfResponse.body.data.csrfToken)
    .send({})
    .expect(401);
});

test("settings routes require an authenticated account", async () => {
  const agent = request.agent(makeApp());
  const csrfResponse = await agent.get("/api/v1/auth/csrf").expect(200);
  await agent.get("/api/v1/settings/profile").expect(401);
  await agent.get("/api/v1/settings/school").expect(401);
  await agent
    .post("/api/v1/settings/profile/avatar")
    .set("X-CSRF-Token", csrfResponse.body.data.csrfToken)
    .attach("file", Buffer.from("not an image"), "profile.png")
    .expect(401);
});

test("settings image validation accepts supported signatures and rejects non-images", () => {
  assert.equal(isSupportedImage(Buffer.from([0xff, 0xd8, 0xff, 0x00])), true);
  assert.equal(isSupportedImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
  assert.equal(isSupportedImage(Buffer.from("RIFF0000WEBP")), true);
  assert.equal(isSupportedImage(Buffer.from("not an image")), false);
});

test("library validation accepts YouTube resources and rejects unsafe or incomplete entries", () => {
  const youtube = createLibraryItemSchema.safeParse({
    title: "Fractions explained",
    contentType: "youtube",
    youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
  });
  assert.equal(youtube.success, true);
  assert.equal(youtube.data.youtubeUrl, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(createLibraryItemSchema.safeParse({
    title: "Untrusted embed",
    contentType: "youtube",
    youtubeUrl: "https://example.com/watch?v=dQw4w9WgXcQ",
  }).success, false);
  assert.equal(createLibraryItemSchema.safeParse({
    title: "Missing video",
    contentType: "youtube",
  }).success, false);
  assert.equal(createLibraryItemSchema.safeParse({
    title: "An ebook",
    contentType: "ebook",
    youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
  }).success, false);
});

test("assignment validation accepts each supported content format and rejects unsafe video hosts", () => {
  const base = {
    classId: "507f1f77bcf86cd799439011",
    title: "Read and respond",
  };
  assert.equal(createAssignmentSchema.safeParse({
    ...base,
    contentType: "text",
    contentText: "Write a short response.",
  }).success, true);
  assert.equal(createAssignmentSchema.safeParse({
    ...base,
    contentType: "document",
  }).success, true);
  assert.equal(createAssignmentSchema.safeParse({
    ...base,
    contentType: "link",
    linkUrl: "https://example.com/reading",
  }).success, true);
  const youtube = createAssignmentSchema.safeParse({
    ...base,
    contentType: "youtube",
    youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
  });
  assert.equal(youtube.success, true);
  assert.equal(youtube.data.youtubeUrl, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(canonicalYouTubeUrl("https://notyoutube.example/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(canonicalYouTubeUrl("http://youtube.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(createAssignmentSchema.safeParse({
    ...base,
    contentType: "text",
    contentText: "",
  }).success, false);
});

test("assignment submissions validate text, file, and link response requirements", () => {
  assert.equal(submitAssignmentSchema.safeParse({
    submissionType: "text",
    contentText: "My response",
  }).success, true);
  assert.equal(submitAssignmentSchema.safeParse({ submissionType: "file" }).success, true);
  assert.equal(submitAssignmentSchema.safeParse({
    submissionType: "link",
    linkUrl: "https://example.com/my-work",
  }).success, true);
  assert.equal(submitAssignmentSchema.safeParse({
    submissionType: "link",
  }).success, false);
  assert.equal(submitAssignmentSchema.safeParse({
    submissionType: "text",
    contentText: "My response",
    linkUrl: "https://example.com",
  }).success, false);
});

test("assignment reviews require an integer score from 0 to 100 and allow optional feedback", () => {
  assert.deepEqual(reviewAssignmentSubmissionSchema.parse({ score: 85 }), { score: 85, feedback: "" });
  assert.equal(reviewAssignmentSubmissionSchema.safeParse({ score: 0, feedback: "Good work" }).success, true);
  assert.equal(reviewAssignmentSubmissionSchema.safeParse({ score: 100 }).success, true);
  assert.equal(reviewAssignmentSubmissionSchema.safeParse({ score: 101 }).success, false);
  assert.equal(reviewAssignmentSubmissionSchema.safeParse({ score: 75.5 }).success, false);
  assert.equal(reviewAssignmentSubmissionSchema.safeParse({ score: "75" }).success, false);
  assert.equal(reviewAssignmentSubmissionSchema.safeParse({ score: "not a score" }).success, false);
  assert.equal(reviewAssignmentSubmissionSchema.safeParse({ score: 75, unexpected: true }).success, false);
});

test("notifications require an authenticated school member", async () => {
  const agent = request.agent(makeApp());
  const csrfResponse = await agent.get("/api/v1/auth/csrf").expect(200);
  await agent.get("/api/v1/notifications").expect(401);
  await agent
    .delete("/api/v1/notifications/read")
    .set("X-CSRF-Token", csrfResponse.body.data.csrfToken)
    .expect(401);
  await agent
    .delete("/api/v1/notifications/507f1f77bcf86cd799439011")
    .set("X-CSRF-Token", csrfResponse.body.data.csrfToken)
    .expect(401);
});

test("notifications support school updates and auto-expire three days after being read", () => {
  const notification = new Notification({
    organization: "507f1f77bcf86cd799439011",
    recipient: "507f1f77bcf86cd799439012",
    type: "attendance_marked",
    class: "507f1f77bcf86cd799439013",
    title: "Attendance updated",
    message: "Your attendance was marked present.",
  });
  assert.equal(notification.validateSync(), undefined);
  const readExpiryIndex = Notification.schema.indexes().find(([, options]) => options.expireAfterSeconds);
  assert.equal(readExpiryIndex[1].expireAfterSeconds, 3 * 24 * 60 * 60);
  assert.deepEqual(readExpiryIndex[1].partialFilterExpression, { readAt: { $exists: true } });
});

test("class timetables accept Google Meet and Zoom links and reject unsafe or invalid entries", () => {
  const session = {
    dayOfWeek: 1,
    startTime: "09:00",
    endTime: "10:00",
    googleMeetLink: "https://meet.google.com/abc-defg-hij",
  };
  assert.equal(updateClassTimetableSchema.safeParse({ timetable: [session] }).success, true);
  assert.equal(updateClassTimetableSchema.safeParse({
    timetable: [{ ...session, zoomLink: "https://us02web.zoom.us/j/123456789" }],
  }).success, true);
  assert.equal(updateClassTimetableSchema.safeParse({
    timetable: [{
      dayOfWeek: 1,
      startTime: "09:00",
      endTime: "10:00",
      zoomLink: "https://zoom.us/j/123456789",
    }],
  }).success, true);
  assert.equal(updateClassTimetableSchema.safeParse({ timetable: [] }).success, true);
  assert.equal(updateClassTimetableSchema.safeParse({
    timetable: [{ ...session, googleMeetLink: "https://example.com/meeting" }],
  }).success, false);
  assert.equal(updateClassTimetableSchema.safeParse({
    timetable: [{ ...session, googleMeetLink: "http://meet.google.com/abc-defg-hij" }],
  }).success, false);
  assert.equal(updateClassTimetableSchema.safeParse({
    timetable: [{ ...session, googleMeetLink: "https://meet.google.com" }],
  }).success, false);
  assert.equal(updateClassTimetableSchema.safeParse({
    timetable: [{ ...session, googleMeetLink: "https://user:pass@meet.google.com/abc-defg-hij" }],
  }).success, false);
  assert.equal(updateClassTimetableSchema.safeParse({
    timetable: [{ ...session, zoomLink: "https://example.com/meeting" }],
  }).success, false);
  assert.equal(updateClassTimetableSchema.safeParse({
    timetable: [{ dayOfWeek: 1, startTime: "09:00", endTime: "10:00" }],
  }).success, false);
  assert.equal(updateClassTimetableSchema.safeParse({
    timetable: [{ ...session, startTime: "10:00", endTime: "09:00" }],
  }).success, false);
  assert.equal(updateClassTimetableSchema.safeParse({
    timetable: [{ ...session, dayOfWeek: 7 }],
  }).success, false);
});

test("class timetable updates require an authenticated school member", async () => {
  const agent = request.agent(makeApp());
  const csrfResponse = await agent.get("/api/v1/auth/csrf").expect(200);
  await agent
    .patch("/api/v1/classes/507f1f77bcf86cd799439011/timetable")
    .set("X-CSRF-Token", csrfResponse.body.data.csrfToken)
    .send({ timetable: [] })
    .expect(401);
  await agent.get("/api/v1/classes/attendance").expect(401);
  await agent
    .post("/api/v1/classes/507f1f77bcf86cd799439011/timetable-requests")
    .set("X-CSRF-Token", csrfResponse.body.data.csrfToken)
    .send({ timetable: [] })
    .expect(401);
});

test("class and course update schemas accept only valid editable fields", () => {
  const classId = "507f1f77bcf86cd799439011";
  assert.deepEqual(updateClassSchema.parse({ name: "  Year 8 Blue  ", capacity: 24 }), {
    name: "Year 8 Blue",
    capacity: 24,
  });
  assert.equal(updateClassSchema.safeParse({ status: "archived" }).success, true);
  assert.equal(updateClassSchema.safeParse({}).success, false);
  assert.equal(updateClassSchema.safeParse({ name: "" }).success, false);
  assert.equal(updateClassSchema.safeParse({ courseId: "invalid" }).success, false);
  assert.equal(updateClassSchema.safeParse({ name: "Valid", extra: true }).success, false);
  assert.equal(updateCourseSchema.safeParse({ name: "Maths", code: "math-8" }).success, true);
  assert.equal(updateCourseSchema.parse({ code: "math-8" }).code, "MATH-8");
  assert.equal(updateCourseSchema.safeParse({ status: "archived" }).success, true);
  assert.equal(updateCourseSchema.safeParse({}).success, false);
  assert.equal(updateCourseSchema.safeParse({ status: "deleted" }).success, false);
  assert.equal(updateCourseSchema.safeParse({ id: classId }).success, false);
});

test("class and course management writes require authentication and CSRF", async () => {
  const agent = request.agent(makeApp());
  const csrfResponse = await agent.get("/api/v1/auth/csrf").expect(200);
  for (const [method, path, body] of [
    ["patch", "/api/v1/classes/507f1f77bcf86cd799439011", { name: "Year 8" }],
    ["delete", "/api/v1/classes/507f1f77bcf86cd799439011", {}],
    ["patch", "/api/v1/courses/507f1f77bcf86cd799439011", { name: "Maths" }],
    ["delete", "/api/v1/courses/507f1f77bcf86cd799439011", {}],
  ]) {
    await agent[method](path)
      .set("X-CSRF-Token", csrfResponse.body.data.csrfToken)
      .send(body)
      .expect(401);
  }
});

test("class attendance validates session outcomes, reschedules, and date/time values", () => {
  const session = {
    sessionDate: "2026-10-19",
    startTime: "09:00",
    endTime: "10:00",
  };
  assert.equal(recordAttendanceSchema.safeParse({ ...session, action: "completed" }).success, true);
  assert.equal(recordAttendanceSchema.safeParse({ ...session, action: "missed", note: "Teacher unavailable" }).success, true);
  assert.equal(recordAttendanceSchema.safeParse({
    ...session,
    action: "rescheduled",
    rescheduledDate: "2026-10-20",
    rescheduledStartTime: "11:00",
    rescheduledEndTime: "12:00",
  }).success, true);
  assert.equal(recordAttendanceSchema.safeParse({
    ...session,
    action: "rescheduled",
    rescheduledDate: "2026-02-30",
    rescheduledStartTime: "11:00",
    rescheduledEndTime: "12:00",
  }).success, false);
  assert.equal(recordAttendanceSchema.safeParse({
    ...session,
    action: "rescheduled",
    rescheduledDate: "2026-10-20",
    rescheduledStartTime: "12:00",
    rescheduledEndTime: "11:00",
  }).success, false);
  assert.equal(recordAttendanceSchema.safeParse({
    ...session,
    action: "completed",
    endTime: "08:00",
  }).success, false);
  assert.equal(recordAttendanceSchema.safeParse({
    ...session,
    action: "cancelled",
  }).success, false);
  assert.equal(listAttendanceQuerySchema.safeParse({ limit: "200" }).success, true);
  assert.equal(listAttendanceQuerySchema.safeParse({ classId: "invalid" }).success, false);
});

test("class attendance reports require an authenticated school member", async () => {
  await request(makeApp()).get("/api/v1/classes/attendance").expect(401);
});

test("class learning resources accept safe YouTube, file, link, and note types", () => {
  const youtube = createClassResourceSchema.safeParse({
    type: "youtube",
    title: "Fractions",
    youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });
  assert.equal(youtube.success, true);
  assert.equal(youtube.data.youtubeUrl, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(createClassResourceSchema.safeParse({ type: "pdf", title: "Worksheet" }).success, true);
  assert.equal(createClassResourceSchema.safeParse({ type: "video", title: "Lesson recording" }).success, true);
  assert.equal(createClassResourceSchema.safeParse({
    type: "link",
    title: "Reading",
    linkUrl: "javascript:alert(1)",
  }).success, false);
  assert.equal(createClassResourceSchema.safeParse({
    type: "note",
    title: "Homework",
    content: "Complete pages 4-5",
  }).success, true);
  assert.equal(createClassResourceSchema.safeParse({
    type: "youtube",
    title: "Unsafe video",
    youtubeUrl: "https://example.com/watch?v=dQw4w9WgXcQ",
  }).success, false);
});

test("class progress and attendance validate monthly grades and unique student entries", () => {
  const id = "507f1f77bcf86cd799439011";
  const progress = updateStudentProgressSchema.safeParse({
    studentMembershipId: id,
    month: "2026-03",
    currentTopic: "Fractions",
    nextTopic: "Decimals",
    rating: "4",
    grade: 88,
    teacherNotes: "Review equivalent fractions",
    feedback: "Good progress",
  });
  assert.equal(progress.success, true);
  assert.equal(progress.data.grade, 88);
  assert.equal(updateStudentProgressSchema.safeParse({
    studentMembershipId: id,
    month: "2026-13",
    rating: 6,
  }).success, false);
  assert.equal(listClassLearningQuerySchema.safeParse({ month: "2026-03" }).success, true);
  assert.equal(listClassLearningQuerySchema.safeParse({
    month: "2026-03",
    organizationId: id,
  }).success, true);
  assert.equal(listClassLearningQuerySchema.safeParse({ month: "2026-3" }).success, false);
  assert.equal(updateStudentAttendanceSchema.safeParse({
    sessionDate: "2026-03-15",
    records: [{ studentMembershipId: id, status: "present" }],
  }).success, true);
  assert.equal(updateStudentAttendanceSchema.safeParse({
    sessionDate: "2026-02-30",
    records: [{ studentMembershipId: id, status: "present" }],
  }).success, false);
  assert.equal(updateStudentAttendanceSchema.safeParse({
    sessionDate: "2026-03-15",
    records: [
      { studentMembershipId: id, status: "present" },
      { studentMembershipId: id, status: "absent" },
    ],
  }).success, false);
});

test("progress report PDF generation returns a downloadable PDF document", async () => {
  const pdf = await createProgressReportPdf({
    studentName: "Ada Student",
    className: "Year 5 Maths",
    courseName: "Mathematics",
    monthLabel: "March 2026",
    generatedAt: "March 31, 2026",
    attendance: { present: 8, late: 1, absent: 1, excused: 0 },
    assignments: { total: 4, submitted: 3, reviewed: 2, averageScore: 86 },
    progress: {
      rating: 4,
      grade: 88,
      currentTopic: "Fractions",
      nextTopic: "Decimals",
      feedback: "Good progress",
    },
  });
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.length > 500);
  assert.equal((pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length, 1);
});

test("long monthly report feedback continues onto another PDF page", async () => {
  const pdf = await createProgressReportPdf({
    studentName: "Ada Student",
    className: "Year 5 Maths",
    monthLabel: "March 2026",
    generatedAt: "March 31, 2026",
    attendance: { present: 8, late: 1, absent: 1, excused: 0 },
    assignments: { total: 4, submitted: 3, reviewed: 2, averageScore: 86 },
    progress: {
      rating: 4,
      grade: 88,
      currentTopic: "Fractions",
      nextTopic: "Decimals",
      feedback: "Keep practising the weekly exercises. ".repeat(100),
    },
  });
  assert.ok((pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length >= 2);
});

test("unsafe requests require a session CSRF token", async () => {
  const response = await request(makeApp())
    .post("/api/v1/auth/login")
    .send({ email: "invalid", password: "x", organizationId: "invalid" })
    .expect(403);
  assert.equal(response.body.message, "Valid CSRF token required");
});

test("new student and teacher accounts require a password change and password updates validate securely", () => {
  assert.equal(new Membership({ role: "student" }).mustChangePassword, true);
  assert.equal(new Membership({ role: "teacher" }).mustChangePassword, true);
  assert.equal(new Membership({ role: "admin" }).mustChangePassword, false);
  assert.equal(changePasswordSchema.safeParse({ newPassword: "a-secure-new-password" }).success, true);
  assert.equal(changePasswordSchema.safeParse({ newPassword: "123456" }).success, true);
  assert.equal(changePasswordSchema.safeParse({ newPassword: "short" }).success, false);
  assert.equal(changePasswordSchema.safeParse({ newPassword: "a-secure-new-password", extra: true }).success, false);
});

test("student password change requires an authenticated school membership and CSRF", async () => {
  const agent = request.agent(makeApp());
  const csrfResponse = await agent.get("/api/v1/auth/csrf").expect(200);
  await agent
    .patch("/api/v1/auth/password")
    .set("X-CSRF-Token", csrfResponse.body.data.csrfToken)
    .send({ newPassword: "a-secure-new-password" })
    .expect(401);
});

test("class learning endpoints require an authenticated school session", async () => {
  const response = await request(makeApp())
    .get("/api/v1/classes/507f1f77bcf86cd799439011/learning?month=2026-03")
    .set("X-Organization-Id", "507f1f77bcf86cd799439012")
    .expect(401);
  assert.equal(response.body.message, "Authentication required");
});

test("admin password reset requires an authenticated school administrator and CSRF", async () => {
  const agent = request.agent(makeApp());
  const csrfResponse = await agent.get("/api/v1/auth/csrf").expect(200);
  const response = await agent
    .patch("/api/v1/users/507f1f77bcf86cd799439011/password")
    .set("X-Organization-Id", "507f1f77bcf86cd799439012")
    .set("X-CSRF-Token", csrfResponse.body.data.csrfToken)
    .send({ newPassword: "a-secure-new-password" })
    .expect(401);
  assert.equal(response.body.message, "Authentication required");
});

test("CSRF token is session-bound and request validation runs afterward", async () => {
  const agent = request.agent(makeApp());
  const tokenResponse = await agent.get("/api/v1/auth/csrf").expect(200);
  assert.equal(tokenResponse.headers["cache-control"], "no-store");
  const token = tokenResponse.body.data.csrfToken;
  assert.match(token, /^[a-f\d]{64}$/);

  const response = await agent
    .post("/api/v1/auth/login")
    .set("X-CSRF-Token", token)
    .send({ email: "invalid", password: "x", organizationId: "invalid" })
    .expect(400);
  assert.equal(response.body.message, "Request validation failed");
});

test("cross-site session cookies are secure, partitioned, and usable for CSRF login", async () => {
  const agent = request.agent(makeApp({
    NODE_ENV: "production",
    COOKIE_SAME_SITE: "none",
    trustProxy: 1,
  }));
  const tokenResponse = await agent
    .get("/api/v1/auth/csrf")
    .set("X-Forwarded-Proto", "https")
    .expect(200);
  const cookie = tokenResponse.headers["set-cookie"].join("; ");
  assert.match(cookie, /SameSite=None/i);
  assert.match(cookie, /Secure/i);
  assert.match(cookie, /Partitioned/i);
});

test("CSRF validation rejects non-ASCII tokens without throwing", async () => {
  const agent = request.agent(makeApp());
  const tokenResponse = await agent.get("/api/v1/auth/csrf").expect(200);
  const token = tokenResponse.body.data.csrfToken;
  await agent
    .post("/api/v1/auth/login")
    .set("X-CSRF-Token", "é".repeat(token.length))
    .send({ email: "invalid", password: "x", organizationId: "invalid" })
    .expect(403);
});

test("user creation cannot assign the administrator role", () => {
  const result = createUserSchema.safeParse({
    firstName: "Ada",
    lastName: "Example",
    email: "ada@example.com",
    password: "a-long-unique-password",
    role: "admin",
  });
  assert.equal(result.success, false);
  assert.equal(createUserSchema.safeParse({
    firstName: "Ada",
    lastName: "Example",
    email: "ada@example.com",
    password: "123456",
    role: "student",
  }).success, true);
  assert.equal(createUserSchema.safeParse({
    firstName: "Ada",
    lastName: "Example",
    email: "ada@example.com",
    password: "12345",
    role: "student",
  }).success, false);
});

test("student profile fields are accepted and country codes are normalized", () => {
  const result = createUserSchema.safeParse({
    firstName: "Ada",
    lastName: "Example",
    email: "ada@example.com",
    password: "a-long-unique-password",
    role: "student",
    dateOfBirth: "2012-04-15",
    gender: "female",
    countryOfResidence: "gb",
    homeCountry: "NG",
    phoneNumber: "+44 20 7946 0958",
  });
  assert.equal(result.success, true);
  assert.equal(result.data.countryOfResidence, "GB");
  assert.equal(result.data.homeCountry, "NG");
  assert.equal(result.data.dateOfBirth.toISOString(), "2012-04-15T00:00:00.000Z");
  const typedCountry = createUserSchema.safeParse({
    firstName: "Ada",
    lastName: "Example",
    email: "typed-country@example.com",
    role: "student",
    countryOfResidence: "Northern Ireland",
  });
  assert.equal(typedCountry.success, true);
  assert.equal(typedCountry.data.countryOfResidence, "Northern Ireland");
});

test("student profile validation rejects future birthdays and malformed country and phone values", () => {
  const base = {
    firstName: "Ada",
    lastName: "Example",
    email: "ada@example.com",
    password: "a-long-unique-password",
    role: "student",
  };
  assert.equal(
    createUserSchema.safeParse({ ...base, dateOfBirth: "2999-01-01" }).success,
    false,
  );
  assert.equal(
    createUserSchema.safeParse({ ...base, homeCountry: "England" }).success,
    false,
  );
  assert.equal(
    createUserSchema.safeParse({ ...base, phoneNumber: "123" }).success,
    false,
  );
});

test("self-described gender requires a description and student-only fields are rejected for teachers", () => {
  const base = {
    firstName: "Ada",
    lastName: "Example",
    email: "ada@example.com",
    password: "a-long-unique-password",
  };
  assert.equal(
    createUserSchema.safeParse({
      ...base,
      role: "student",
      gender: "self_described",
    }).success,
    false,
  );
  assert.equal(
    createUserSchema.safeParse({
      ...base,
      role: "student",
      gender: "self_described",
      genderDescription: "Another identity",
    }).success,
    true,
  );
  assert.equal(
    createUserSchema.safeParse({
      ...base,
      role: "teacher",
      dateOfBirth: "2012-04-15",
    }).success,
    false,
  );
});

test("student and teacher profile updates accept only their own editable fields", () => {
  const student = updateStudentSchema.safeParse({
    firstName: "Ada",
    email: "ADA@example.com",
    studentNumber: null,
    dateOfBirth: null,
    gender: null,
    phoneNumber: null,
    countryOfResidence: "gb",
  });
  assert.equal(student.success, true);
  assert.equal(student.data.email, "ada@example.com");
  assert.equal(student.data.countryOfResidence, "GB");
  assert.equal(student.data.studentNumber, null);
  assert.equal(student.data.dateOfBirth, null);
  assert.equal(updateStudentSchema.safeParse({ specialization: "Science" }).success, false);
  assert.equal(updateStudentSchema.safeParse({}).success, false);

  const teacher = updateTeacherSchema.safeParse({
    lastName: "Example",
    qualifications: ["B.Ed."],
    specialization: null,
  });
  assert.equal(teacher.success, true);
  assert.deepEqual(teacher.data.qualifications, ["B.Ed."]);
  assert.equal(updateTeacherSchema.safeParse({ guardianName: "Parent" }).success, false);
  assert.equal(updateTeacherSchema.safeParse({}).success, false);
});

test("admin password resets accept no client-supplied password", () => {
  assert.equal(resetUserPasswordSchema.safeParse({}).success, true);
  assert.equal(resetUserPasswordSchema.safeParse({ newPassword: "a-secure-new-password" }).success, false);
});

test("login accepts an organization slug but requires one organization identifier", () => {
  assert.equal(
    loginSchema.safeParse({
      email: "user@example.com",
      password: "correct-horse",
      organizationSlug: "example-school",
    }).success,
    true,
  );
  assert.equal(
    loginSchema.safeParse({
      email: "user@example.com",
      password: "correct-horse",
    }).success,
    false,
  );
});

test("platform organization creation requires an initial school admin and rejects extra fields", () => {
  const valid = createOrganizationSchema.safeParse({
    name: "Example School",
    slug: "example-school",
    admin: {
      firstName: "School",
      lastName: "Admin",
      email: "admin@example.com",
      password: "123456",
    },
  });
  assert.equal(valid.success, true);
  assert.equal(valid.data.schoolType, "both");
  for (const schoolType of ["quran", "western", "both"]) {
    assert.equal(createOrganizationSchema.safeParse({
      name: "Example School",
      slug: "example-school",
      schoolType,
      admin: {
        firstName: "School",
        lastName: "Admin",
        email: "admin@example.com",
        password: "123456",
      },
    }).success, true);
  }
  assert.equal(createOrganizationSchema.safeParse({
    name: "Example School",
    slug: "example-school",
    schoolType: "invalid",
    admin: { firstName: "School", lastName: "Admin", email: "admin@example.com", password: "123456" },
  }).success, false);
  assert.equal(
    createOrganizationSchema.safeParse({
      name: "Example School",
      slug: "example-school",
      admin: {
        firstName: "School",
        lastName: "Admin",
        email: "admin@example.com",
        password: "short",
      },
    }).success,
    false,
  );
  assert.equal(
    createOrganizationSchema.safeParse({
      name: "Example School",
      slug: "example-school",
      platformRole: "platform_admin",
      admin: {
        firstName: "School",
        lastName: "Admin",
        email: "admin@example.com",
        password: "unique-long-password",
      },
    }).success,
    false,
  );
});

test("platform admin login does not accept an organization context", () => {
  assert.equal(
    platformAdminLoginSchema.safeParse({
      email: "platform@example.com",
      password: "valid-password",
    }).success,
    true,
  );
  assert.equal(
    platformAdminLoginSchema.safeParse({
      email: "platform@example.com",
      password: "valid-password",
      organizationSlug: "example-school",
    }).success,
    false,
  );
});

test("creating an organization is denied without an authenticated platform admin", async () => {
  const agent = request.agent(makeApp());
  const { body } = await agent.get("/api/v1/auth/csrf").expect(200);
  const response = await agent
    .post("/api/v1/platform/organizations")
    .set("X-CSRF-Token", body.data.csrfToken)
    .send({})
    .expect(401);
  assert.equal(response.body.message, "Authentication required");
});

test("platform school management validates filters, lifecycle states, and membership actions", () => {
  assert.equal(listOrganizationsQuerySchema.safeParse({ status: "suspended", page: "2" }).success, true);
  assert.equal(listOrganizationsQuerySchema.safeParse({ status: "deleted" }).success, false);
  assert.equal(listOrganizationMembershipsQuerySchema.safeParse({
    role: "admin",
    status: "suspended",
    limit: "50",
  }).success, true);
  assert.equal(updateOrganizationSchema.safeParse({ name: "Updated school", status: "suspended" }).success, true);
  assert.equal(updateOrganizationSchema.safeParse({ schoolType: "quran" }).success, true);
  assert.equal(updateOrganizationSchema.safeParse({ schoolType: "invalid" }).success, false);
  assert.equal(updateOrganizationSchema.safeParse({}).success, false);
  assert.equal(updatePlatformMembershipStatusSchema.safeParse({ status: "active" }).success, true);
  assert.equal(updatePlatformMembershipStatusSchema.safeParse({ status: "deleted" }).success, false);
});

test("platform school and membership management requires platform authentication", async () => {
  const agent = request.agent(makeApp());
  const { body } = await agent.get("/api/v1/auth/csrf").expect(200);
  const csrf = body.data.csrfToken;
  const base = "/api/v1/platform/organizations/507f1f77bcf86cd799439011";

  await agent.get("/api/v1/platform/organizations").expect(401);
  await agent.get(base).expect(401);
  await agent.get(`${base}/memberships`).expect(401);
  await agent
    .patch(base)
    .set("X-CSRF-Token", csrf)
    .send({ status: "suspended" })
    .expect(401);
  await agent
    .patch(`${base}/memberships/507f1f77bcf86cd799439012/status`)
    .set("X-CSRF-Token", csrf)
    .send({ status: "suspended" })
    .expect(401);
});

test("only platform-admin accounts pass platform authorization", () => {
  let deniedError;
  requirePlatformAdmin({ user: { platformRole: null } }, {}, (error) => {
    deniedError = error;
  });
  assert.equal(deniedError.status, 403);

  let allowed = false;
  requirePlatformAdmin({ user: { platformRole: "platform_admin" } }, {}, (error) => {
    assert.equal(error, undefined);
    allowed = true;
  });
  assert.equal(allowed, true);
});
