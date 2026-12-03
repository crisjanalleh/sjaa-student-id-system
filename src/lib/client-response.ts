export async function readJsonResponse<T>(response: Response, fallback: string): Promise<T> {
  let value: unknown;
  try {
    value = await response.json();
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "name" in error &&
      error.name === "AbortError"
    ) {
      throw error;
    }
    throw new Error(`${fallback} (HTTP ${response.status}).`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${fallback} (HTTP ${response.status}).`);
  }
  return value as T;
}

/**
 * Like readJsonResponse, but also requires response.ok. A non-2xx response is
 * thrown as an error carrying the server's message (when present) so callers
 * can surface it instead of silently treating the response as success.
 */
export async function readJsonResponseStrict<T>(
  response: Response,
  fallback: string,
): Promise<T> {
  const value = await readJsonResponse<T>(response, fallback);
  if (!response.ok) {
    const message =
      value && typeof value === "object" && "error" in value && typeof value.error === "string" && value.error.trim()
        ? value.error
        : `${fallback} (HTTP ${response.status}).`;
    throw new Error(message);
  }
  return value;
}
