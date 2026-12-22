import { buildWith } from "./build.js";
import { nodeImageProcessor } from "./image/node.js";
import type { BuildInput, BuildResult } from "./types.js";

export * from "./index.js";
export { nodeImageProcessor };

/** Builds the EPUB and its report, with images processed by sharp unless `images` is given. */
export const build = async (input: BuildInput): Promise<BuildResult> =>
  buildWith(input, input.images ?? (await nodeImageProcessor()));
