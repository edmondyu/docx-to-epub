import { describe, expect, it } from "vitest";
import { pythonFailure } from "./run-python.js";

describe("pythonFailure", () => {
  it("keeps only the exception type and the start of its message", () => {
    const stderr = [
      "Traceback (most recent call last):",
      '  File "build_epub.py", line 1, in <module>',
      "    print(book_text)",
      `ValueError: ${"書".repeat(200)}`,
    ].join("\n");
    const message = pythonFailure(1, stderr);
    expect(message).toBe(`build_epub.py exited 1: ValueError: ${"書".repeat(80)}`);
    expect(message).not.toContain("book_text");
  });

  it("caps a line that is not an exception", () => {
    const message = pythonFailure(2, "x".repeat(500));
    expect(message.length).toBeLessThanOrEqual(200);
  });
});
