export const API_BASE = import.meta.env.VITE_API_URL ?? "";
export class ApiError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}
export async function fetchInventory(signal) {
    if (!API_BASE) {
        throw new ApiError("VITE_API_URL is not set for this build", 0);
    }
    const res = await fetch(`${API_BASE.replace(/\/$/, "")}/inventory`, { signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new ApiError(body.error ?? `Request failed with HTTP ${res.status}`, res.status);
    }
    return body;
}
