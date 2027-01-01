// Classifies localStorage failures so callers can distinguish a full disk
// from blocked storage (private browsing) and surface the real cause.

export function isQuotaError(error) {
  return Boolean(error) && (
    error.name === "QuotaExceededError"
    || error.name === "NS_ERROR_DOM_QUOTA_REACHED"
    || error.name === "OVERQUOTA"
    || error.code === 22
    || error.code === 1014
  );
}

export function isSecurityError(error) {
  return Boolean(error) && error.name === "SecurityError";
}

export function describeStorageError(error) {
  if (isQuotaError(error)) {
    return "This device is out of storage space. Free up space, then try again.";
  }
  if (isSecurityError(error)) {
    return "This browser blocks local storage, such as in private browsing. Messages can’t be saved here.";
  }
  return null;
}