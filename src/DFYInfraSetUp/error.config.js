import HttpErrors from "http-errors";

export function classifyDfyError(error) {
  if (HttpErrors.isHttpError(error)) {
    return { status: error.status, message: error.message };
  }

  if (error.response?.status) {
    const upstream = error.response.status;
    const message = error.response.data?.message || error.response.data?.error || error.message;

    if (upstream === 401) return { status: 502, message: "OAuth provider authentication failed" };
    if (upstream === 400) return { status: 400, message: message || "Bad request from OAuth provider" };
    if (upstream >= 500) return { status: 502, message: `OAuth provider error: ${message}` };

    return { status: upstream, message };
  }

  if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
    return { status: 504, message: "OAuth provider request timed out" };
  }

  if (error.name === "CastError" || error.name === "ValidationError") {
    return { status: 400, message: error.message };
  }

  return { status: 500, message: error.message || "Internal server error" };
}
