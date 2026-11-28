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
