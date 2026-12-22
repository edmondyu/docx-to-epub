import JSZip from "jszip";
import type { Chapter, ImageRef } from "../../src/types.js";

export const chapter = (title: string, extra: Partial<Chapter> = {}): Chapter => ({
  title,
  level: 1,
  html: `<h1>${title}</h1>\n<p>正文</p>`,
  hidden: false,
  subnav: [],
  nav: true,
  isFrontMatter: false,
  pageClass: "main",
  ...extra,
});

export const image = (data: Uint8Array): ImageRef => ({
  id: "image_001",
  href: "Images/image_001.png",
  data,
  mediaType: "image/png",
  alt: "插圖",
});

export async function unzip(epub: Uint8Array): Promise<(path: string) => Promise<string>> {
  const zip = await JSZip.loadAsync(epub);
  return async (path) => {
    const file = zip.file(path);
    if (!file) throw new Error(`${path} is not in the EPUB`);
    return file.async("string");
  };
}
