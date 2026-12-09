import { HttpError } from "../../utils/http-error.js";
import { QuranProgress } from "./quran.model.js";
import { fetchAlQuranContent } from "./quran.service.js";

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

async function getProgress(req) {
  return QuranProgress.findOneAndUpdate(
    { organization: req.organization._id, user: req.user._id },
    { $setOnInsert: {} },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
}

export async function listChapters(req, res) {
  const data = await fetchAlQuranContent("/surah");
  if (!Array.isArray(data)) throw new HttpError(502, "AlQuran Cloud returned an invalid chapter catalog.");
  res.json({
    success: true,
    data: data.map((chapter) => ({
      id: chapter.number,
      name_simple: chapter.englishName,
      name_arabic: chapter.name,
      verses_count: chapter.numberOfAyahs,
    })),
  });
}

export async function listRecitations(req, res) {
  const data = await fetchAlQuranContent("/edition?format=audio&type=versebyverse");
  if (!Array.isArray(data)) throw new HttpError(502, "AlQuran Cloud returned an invalid recitation catalog.");
  res.json({
    success: true,
    data: data
      .filter((recitation) => recitation.format === "audio" && recitation.type === "versebyverse")
      .map((recitation) => ({
        id: recitation.identifier,
        reciter_name: recitation.englishName || recitation.name,
        translated_name: { name: recitation.name },
      })),
  });
}

export async function listVerses(req, res) {
  const chapterId = Number(req.params.chapterId);
  if (!Number.isInteger(chapterId) || chapterId < 1 || chapterId > 114) {
    throw new HttpError(400, "Choose a valid Quran chapter");
  }

  const { page, recitation, translation } = req.validatedQuery;
  const editions = await fetchAlQuranContent(
    `/surah/${chapterId}/editions/quran-uthmani,${translation},${recitation}`,
  );
  if (!Array.isArray(editions)) throw new HttpError(502, "AlQuran Cloud returned invalid verse data.");
  const arabic = editions.find((edition) => edition.edition?.identifier === "quran-uthmani");
  const translated = editions.find((edition) => edition.edition?.identifier === translation);
  const recited = editions.find((edition) => edition.edition?.identifier === recitation);
  if (
    !Array.isArray(arabic?.ayahs)
    || !Array.isArray(translated?.ayahs)
    || !Array.isArray(recited?.ayahs)
    || !Number.isInteger(arabic.numberOfAyahs)
  ) {
    throw new HttpError(502, "AlQuran Cloud returned invalid verse data.");
  }

  const start = (page - 1) * 50;
  const totalPages = Math.ceil(arabic.numberOfAyahs / 50);
  const verses = arabic.ayahs.slice(start, start + 50).map((ayah, index) => {
    const verseIndex = start + index;
    const translatedAyah = translated.ayahs[verseIndex];
    if (typeof ayah.text !== "string" || typeof translatedAyah?.text !== "string") {
      throw new HttpError(502, "AlQuran Cloud returned invalid verse data.");
    }
    return {
      id: ayah.number,
      verse_key: `${chapterId}:${ayah.numberInSurah}`,
      verse_number: ayah.numberInSurah,
      text_uthmani: ayah.text.replace(/^\uFEFF/, ""),
      text_uthmani_simple: ayah.text.replace(/^\uFEFF/, ""),
      translations: [{ text: translatedAyah.text }],
      audio: { url: recited.ayahs[verseIndex]?.audio || "" },
    };
  });
  res.json({
    success: true,
    data: {
      verses,
      pagination: { current_page: page, total_pages: totalPages },
    },
  });
}

export async function getStudentProgress(req, res) {
  const progress = await getProgress(req);
  const today = todayKey();
  const todayReading = progress.readingLog.find((entry) => entry.date === today);
  const todayTasks = progress.completedTasks
    .filter((entry) => entry.date === today)
    .map((entry) => entry.task);
  const activeDates = new Set(progress.readingLog
    .filter((entry) => entry.verseKeys.length > 0)
    .map((entry) => entry.date));
  let streak = 0;
  const day = new Date(`${today}T00:00:00.000Z`);
  if (!activeDates.has(today)) day.setUTCDate(day.getUTCDate() - 1);
  while (activeDates.has(day.toISOString().slice(0, 10))) {
    streak += 1;
    day.setUTCDate(day.getUTCDate() - 1);
  }
  res.json({
    success: true,
    data: {
      dailyGoal: progress.dailyGoal,
      bookmarks: progress.bookmarks,
      memorizedVerses: progress.memorizedVerses,
      readVerses: progress.readVerses,
      todayReadCount: todayReading?.verseKeys.length || 0,
      todayTasks,
      streak,
      memorizedCount: progress.memorizedVerses.length,
    },
  });
}

export async function updateStudentProgress(req, res) {
  const progress = await getProgress(req);
  const today = todayKey();
  const { action } = req.body;

  if (action === "goal") {
    progress.dailyGoal = req.body.dailyGoal;
  } else if (action === "read") {
    if (!progress.readVerses.includes(req.body.verseKey)) progress.readVerses.push(req.body.verseKey);
    let entry = progress.readingLog.find((item) => item.date === today);
    if (!entry) {
      entry = { date: today, verseKeys: [] };
      progress.readingLog.push(entry);
    }
    if (!entry.verseKeys.includes(req.body.verseKey)) entry.verseKeys.push(req.body.verseKey);
    const oldestDate = new Date(`${today}T00:00:00.000Z`);
    oldestDate.setUTCDate(oldestDate.getUTCDate() - 89);
    const cutoff = oldestDate.toISOString().slice(0, 10);
    progress.readingLog = progress.readingLog.filter((item) => item.date >= cutoff);
  } else if (action === "bookmark") {
    if (!progress.bookmarks.includes(req.body.verseKey)) progress.bookmarks.push(req.body.verseKey);
  } else if (action === "unbookmark") {
    progress.bookmarks = progress.bookmarks.filter((verseKey) => verseKey !== req.body.verseKey);
  } else if (action === "memorize") {
    if (!progress.memorizedVerses.includes(req.body.verseKey)) progress.memorizedVerses.push(req.body.verseKey);
  } else if (action === "unmemorize") {
    progress.memorizedVerses = progress.memorizedVerses.filter((verseKey) => verseKey !== req.body.verseKey);
  } else if (action === "task") {
    const existingIndex = progress.completedTasks.findIndex((entry) => (
      entry.date === today && entry.task === req.body.task
    ));
    if (req.body.completed && existingIndex === -1) {
      progress.completedTasks.push({ date: today, task: req.body.task });
    } else if (!req.body.completed && existingIndex !== -1) {
      progress.completedTasks.splice(existingIndex, 1);
    }
  }

  await progress.save();
  res.json({ success: true, data: { updated: true } });
}
