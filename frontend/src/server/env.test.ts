import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { serverEnv, resetServerEnvForTests, weakSecretReason } =
  await import("./env");

const STRONG = "q8Zr3mVt0pLx7KwN2sYb5HcJ9dFg4eUa";
const prodEnv = {
  NODE_ENV: "production",
  SESSION_SECRET: STRONG,
  APP_ORIGIN: "https://app.pazarvision.com.tr",
  REDIS_URL: "redis://:Xk7Pq2Lm9Rt4Vb8N@redis:6379",
};

function withEnv(env: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
  resetServerEnvForTests();
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetServerEnvForTests();
});

describe("serverEnv (INF-13)", () => {
  it("accepts a complete production environment", () => {
    withEnv(prodEnv);
    expect(serverEnv().production).toBe(true);
  });

  it.each([
    ["SESSION_SECRET", "change-me-change-me-change-me-12345"],
    ["REDIS_URL", "redis://redis:6379"],
    ["REDIS_URL", ""],
    ["REDIS_URL", "redis://:p@ss%%word@%%"],
    ["REDIS_URL", "http://:Xk7Pq2Lm9Rt4Vb8N@redis:6379"],
  ])("production refuses a weak or missing %s", (name, value) => {
    withEnv({ ...prodEnv, [name]: value });
    expect(() => serverEnv()).toThrow();
  });

  it("never puts a malformed URL (which may hold a password) into the error", () => {
    withEnv({ ...prodEnv, REDIS_URL: "redis://:Sup3rS3cr3tPw0rdXYZ@[bad" });
    expect(() => serverEnv()).toThrow("REDIS_URL geçerli bir URL olmalı");
    try {
      serverEnv();
    } catch (error) {
      expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain("Sup3rS3cr3t");
    }
  });

  it("development keeps the length rule only", () => {
    withEnv({ NODE_ENV: "development", SESSION_SECRET: "x".repeat(32) });
    expect(serverEnv().production).toBe(false);
  });

  it("names the weakness without echoing the value", () => {
    expect(weakSecretReason("short")).toBe("en az 32 karakter olmalı");
    expect(weakSecretReason(STRONG)).toBeUndefined();
  });
});
