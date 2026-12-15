export type Currency = "HKD" | "USD";
export async function request<T>(
  path: string,
  body?: unknown,
  timeoutMs = 8000,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      signal: AbortSignal.timeout(timeoutMs),
      ...(body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
  } catch {
    throw new Error(
      "Cannot reach the local journal. Check that the local server is running, then retry. Your input is still here.",
    );
  }
  if (!response.ok) {
    let detail = "";
    try {
      const result = await response.json();
      detail = typeof result.detail === "string" ? result.detail : "";
    } catch {}
    throw new Error(
      detail ||
        "The local journal could not complete this request. Your changes have not been saved.",
    );
  }
  return response.json();
}
// Decimal strings are formatted without converting financial values to binary floats.
export function decimal(value: string | null, places = 2): string {
  if (value === null) return "Unknown";
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  let scaled = BigInt(whole + fraction.padEnd(places, "0").slice(0, places));
  if ((fraction[places] || "0") >= "5") scaled += 1n;
  const digits = scaled.toString().padStart(places + 1, "0");
  const integer = places ? digits.slice(0, -places) : digits;
  return (
    (negative && scaled !== 0n ? "-" : "") +
    integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
    (places ? "." + digits.slice(-places) : "")
  );
}
