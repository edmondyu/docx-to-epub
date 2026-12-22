import { describe, expect, it } from "vitest";
import { browserImageProcessor } from "../../src/image/browser.js";
import { UnsupportedImageError } from "../../src/image/processor.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("browserImageProcessor outside a browser", () => {
  it("says to use the node entry, rather than blaming the image", async () => {
    const error = await browserImageProcessor.size(PNG).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UnsupportedImageError);
    expect((error as Error).message).toBe("browserImageProcessor needs a browser; use the node entry");
  });
});
