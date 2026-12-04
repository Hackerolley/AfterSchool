const isProduction = import.meta.env.PROD;
const configuredApiURL = import.meta.env.VITE_API_URL;
const configuredSocketURL = import.meta.env.VITE_SOCKET_URL;
const productionApiOrigin = configuredApiURL
  ? new URL(configuredApiURL, window.location.origin).origin
  : configuredSocketURL
    ? new URL(configuredSocketURL, window.location.origin).origin
    : window.location.origin;
const API_URL = (
  isProduction
    ? `${productionApiOrigin}${configuredApiURL?.startsWith("/") ? configuredApiURL.replace(/\/$/, "") : "/api/v1"}`
    : configuredApiURL || "/api/v1"
).replace(/\/$/, "");
export const SOCKET_URL = (
  configuredSocketURL
  || (isProduction ? productionApiOrigin : new URL(API_URL, window.location.origin).origin)
).replace(/\/$/, "");
const CSRF_KEY = "afterschool.csrf";
let csrfTokenRequest;

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request(path, options = {}, retryCsrf = true) {
  const { method = "GET", body, organizationId, csrfToken } = options;
  const headers = new Headers({ Accept: "application/json" });
  const isFormData = body instanceof FormData;
  if (body !== undefined && !isFormData) headers.set("Content-Type", "application/json");
  if (organizationId) headers.set("X-Organization-Id", organizationId);
  if (csrfToken) headers.set("X-CSRF-Token", csrfToken);

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), isFormData ? 120_000 : 30_000);
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      credentials: "include",
      body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name === "AbortError") {
      throw new ApiError("The request took too long. Check the server connection and try again.");
    }
    throw new ApiError("Can’t reach the school server. Check that the API is running, then try again.");
  } finally {
    window.clearTimeout(timeout);
  }

  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json().catch(() => null)
    : null;
  if (!payload) {
    const message = response.status === 413
      ? "The file is too large for the upload service. Choose a smaller file and try again."
      : response.status >= 500
      ? `The server couldn't complete this request (${response.status}). Please try again.`
      : "The server returned an unexpected response.";
    throw new ApiError(message, response.status);
  }
  if (!response.ok) {
    if (response.status === 403 && payload.message === "Valid CSRF token required") {
      if (retryCsrf && csrfToken) {
        sessionStorage.removeItem(CSRF_KEY);
        const refreshedToken = await getCsrfToken();
        return request(path, { ...options, csrfToken: refreshedToken }, false);
      }
      throw new ApiError(
        "Your session security token could not be verified. Reload the app and sign in again if needed. If this continues, check that the app and API can share session cookies.",
        response.status,
      );
    }
    if (
      response.status === 401 &&
      !["/auth/login", "/auth/platform/login", "/auth/csrf"].includes(path)
    ) {
      window.dispatchEvent(new Event("afterschool:unauthorized"));
    }
    throw new ApiError(payload.message || "Something went wrong. Please try again.", response.status);
  }
  return payload;
}

export async function getCsrfToken() {
  if (!csrfTokenRequest) {
    csrfTokenRequest = request("/auth/csrf")
      .then((payload) => {
        const token = payload.data.csrfToken;
        sessionStorage.setItem(CSRF_KEY, token);
        return token;
      })
      .finally(() => {
        csrfTokenRequest = undefined;
      });
  }
  return csrfTokenRequest;
}

async function csrfToken() {
  const token = sessionStorage.getItem(CSRF_KEY);
  return token || getCsrfToken();
}

export async function login({ mode, email, password, organizationSlug }) {
  const token = await getCsrfToken();
  const path = mode === "platform" ? "/auth/platform/login" : "/auth/login";
  const body = mode === "platform"
    ? { email, password }
    : { email, password, organizationSlug };
  const payload = await request(path, { method: "POST", body, csrfToken: token });
  sessionStorage.setItem(CSRF_KEY, payload.data.csrfToken);
  return payload.data;
}

export function getSchoolSession(organizationId) {
  return request("/auth/me", { organizationId });
}

export function getPlatformSession() {
  return request("/auth/platform/me");
}

export async function logout() {
  try {
    return await request("/auth/logout", { method: "POST", csrfToken: await csrfToken() });
  } finally {
    sessionStorage.removeItem(CSRF_KEY);
  }
}

export function apiGet(path, organizationId) {
  return request(path, { organizationId });
}

export async function apiPost(path, body, organizationId) {
  return request(path, { method: "POST", body, organizationId, csrfToken: await csrfToken() });
}

export async function apiPostForm(path, body, organizationId) {
  return request(path, { method: "POST", body, organizationId, csrfToken: await csrfToken() });
}

export async function apiPatchForm(path, body, organizationId) {
  return request(path, { method: "PATCH", body, organizationId, csrfToken: await csrfToken() });
}

export function assignmentFileUrl(assignmentId, organizationId, submissionId) {
  const path = submissionId
    ? `/assignments/${assignmentId}/submissions/${submissionId}/file`
    : `/assignments/${assignmentId}/file`;
  return `${API_URL}${path}?organizationId=${encodeURIComponent(organizationId)}`;
}

export function libraryEbookUrl(itemId, organizationId) {
  return `${API_URL}/library/${itemId}/file?organizationId=${encodeURIComponent(organizationId)}`;
}

export function classResourceFileUrl(classId, resourceId, organizationId) {
  return `${API_URL}/classes/${classId}/resources/${resourceId}/file?organizationId=${encodeURIComponent(organizationId)}`;
}

export function classProgressReportUrl(classId, studentMembershipId, organizationId, month) {
  const params = new URLSearchParams({ organizationId, month });
  return `${API_URL}/classes/${classId}/progress-report/${studentMembershipId}.pdf?${params}`;
}

export async function downloadClassProgressReport(classId, studentMembershipId, organizationId, month) {
  let response;
  try {
    response = await fetch(classProgressReportUrl(classId, studentMembershipId, organizationId, month), {
      credentials: "include",
      headers: { Accept: "application/pdf" },
    });
  } catch {
    throw new ApiError("Can’t reach the school server. Check that the API is running, then try again.");
  }

  const contentType = response.headers.get("content-type") || "";
  if (!response.ok || !contentType.includes("application/pdf")) {
    const payload = contentType.includes("application/json")
      ? await response.json().catch(() => null)
      : null;
    if (response.status === 401) {
      window.dispatchEvent(new Event("afterschool:unauthorized"));
    }
    throw new ApiError(
      payload?.message || `The server couldn't prepare this report (${response.status}). Please try again.`,
      response.status,
    );
  }

  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `progress-report-${month}-${studentMembershipId}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export async function downloadStudentInvoice(invoiceId, organizationId, invoiceNumber) {
  let response;
  try {
    response = await fetch(`${API_URL}/finance/invoices/${invoiceId}.pdf`, {
      credentials: "include",
      headers: {
        Accept: "application/pdf",
        "X-Organization-Id": organizationId,
      },
    });
  } catch {
    throw new ApiError("Can’t reach the school server. Check that the API is running, then try again.");
  }

  const contentType = response.headers.get("content-type") || "";
  if (!response.ok || !contentType.includes("application/pdf")) {
    const payload = contentType.includes("application/json")
      ? await response.json().catch(() => null)
      : null;
    if (response.status === 401) {
      window.dispatchEvent(new Event("afterschool:unauthorized"));
    }
    throw new ApiError(
      payload?.message || `The server couldn't prepare this invoice (${response.status}). Please try again.`,
      response.status,
    );
  }

  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `${invoiceNumber || `invoice-${invoiceId}`}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export async function apiPatch(path, body, organizationId) {
  return request(path, { method: "PATCH", body, organizationId, csrfToken: await csrfToken() });
}

export async function apiDelete(path, organizationId) {
  return request(path, { method: "DELETE", organizationId, csrfToken: await csrfToken() });
}

export function quranGet(path, organizationId) {
  return request(`/quran${path}`, { organizationId });
}

export async function quranPost(body, organizationId) {
  return request("/quran/progress", { method: "POST", body, organizationId, csrfToken: await csrfToken() });
}
