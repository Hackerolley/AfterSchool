import { HttpError } from "../../utils/http-error.js";

export function schoolHasQuranAccess(schoolType) {
  return schoolType == null || schoolType === "quran" || schoolType === "both";
}

export function requireQuranAccess(req, res, next) {
  if (!schoolHasQuranAccess(req.organization?.schoolType)) {
    next(new HttpError(403, "Quran learning is not enabled for this school."));
    return;
  }
  next();
}
