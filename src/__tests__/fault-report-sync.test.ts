import { describe, expect, it } from "vitest";
import { classifySyncResponse, parseRetryAfter, retryDelayMs } from "@/lib/fault-report-sync";

describe("fault report synchronisation retry policy", () => {
  it("uses the configured exponential targets with jitter and a one-hour cap", () => {
    expect(retryDelayMs(1, () => 0)).toBe(24_000);
    expect(retryDelayMs(2, () => 0.5)).toBe(60_000);
    expect(retryDelayMs(3, () => 1)).toBe(144_000);
    expect(retryDelayMs(100, () => 1)).toBe(3_600_000);
  });

  it("honours Retry-After seconds and HTTP dates", () => {
    const now = Date.UTC(2026, 0, 1);
    expect(parseRetryAfter("45", now)).toBe(now + 45_000);
    expect(parseRetryAfter("Thu, 01 Jan 2026 00:02:00 GMT", now)).toBe(now + 120_000);
    expect(parseRetryAfter("not a date", now)).toBeNull();
  });

  it("distinguishes acknowledgement, authentication, retryable and permanent responses", () => {
    expect(classifySyncResponse(201, "submitted")).toBe("success");
    expect(classifySyncResponse(200, "already-submitted")).toBe("success");
    expect(classifySyncResponse(401, "unauthenticated")).toBe("auth");
    expect(classifySyncResponse(409, "account-mismatch")).toBe("auth");
    expect(classifySyncResponse(429, "rate-limited")).toBe("retry");
    expect(classifySyncResponse(503, "server-error")).toBe("retry");
    expect(classifySyncResponse(422, "unsupported-evidence")).toBe("permanent");
    expect(classifySyncResponse(404, "water-point-unavailable")).toBe("permanent");
  });
});
