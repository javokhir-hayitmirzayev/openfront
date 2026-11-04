import { afterEach, describe, expect, it, vi } from "vitest";
import { copyToClipboard } from "../../src/client/Utils";

describe("copyToClipboard on a plain-http page", () => {
  const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

  afterEach(() => {
    if (realClipboard) {
      Object.defineProperty(navigator, "clipboard", realClipboard);
    } else {
      delete (navigator as { clipboard?: unknown }).clipboard;
    }
    vi.restoreAllMocks();
  });

  function noClipboard() {
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
  }

  it("falls back to execCommand when navigator.clipboard is missing", async () => {
    noClipboard();
    let copied = "";
    document.execCommand = vi.fn(() => {
      copied = document.querySelector("textarea")?.value ?? "";
      return true;
    });
    const onSuccess = vi.fn();
    await copyToClipboard("http://192.168.0.177:9000/game/abc", onSuccess);
    expect(copied).toBe("http://192.168.0.177:9000/game/abc");
    expect(onSuccess).toHaveBeenCalled();
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("still fails when the fallback cannot copy either", async () => {
    noClipboard();
    document.execCommand = vi.fn(() => false);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(copyToClipboard("x")).rejects.toThrow();
  });

  it("falls back when navigator.clipboard rejects", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
      configurable: true,
    });
    document.execCommand = vi.fn(() => true);
    await expect(copyToClipboard("x")).resolves.toBeUndefined();
  });
});
