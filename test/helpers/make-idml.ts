import JSZip from "jszip";
import type { PdfSource } from "../../src/tables/pdf.js";

/** Pages are this large, in points. */
export const PAGE = { width: 400, height: 600 };

export interface ItemSpec {
  /** On the spread of its page, from the page's top left. */
  page: number;
  box: [x0: number, y0: number, x1: number, y1: number];
  story?: string;
  file?: string;
  /** Whether what it shows was turned by a quarter there. */
  isTurned?: boolean;
  /** As large as its link says that is. */
  fileSize?: string;
  id?: string;
  next?: string;
  previous?: string;
  layer?: string;
  /** The attributes of a shape that is only drawn, or of a frame. */
  drawn?: string;
  isLine?: boolean;
}

export interface BookSpec {
  pages: number;
  /** Two pages to a spread, side by side. */
  isFacing?: boolean;
  /** The pages that are not as wide as the others. */
  widths?: Record<number, number>;
  stories: Record<string, string>;
  items: ItemSpec[];
  masterStories?: string[];
  styles?: string;
  /** The fonts, as `Resources/Fonts.xml` has them. */
  fonts?: string;
  /** The colours, as `Resources/Graphic.xml` has them. */
  graphic?: string;
  /** More for the map of the book. */
  map?: string;
  layers?: { id: string; isVisible: boolean }[];
}

/** One paragraph, its runs as raw XML or plain text. */
export const para = (text: string, { style = "body", size = 10, attributes = "" }: { style?: string; size?: number; attributes?: string } = {}): string =>
  `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/${style}"><CharacterStyleRange PointSize="${size}" ${attributes}>` +
  (text.startsWith("<") ? text : `<Content>${text}</Content>`) + `</CharacterStyleRange><CharacterStyleRange><Br/></CharacterStyleRange></ParagraphStyleRange>`;

export const run = (text: string, attributes = ""): string => `</CharacterStyleRange><CharacterStyleRange PointSize="10" ${attributes}><Content>${text}</Content>`;

export const note = (text: string): string => `<Footnote><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange><Content>${text}</Content></CharacterStyleRange></ParagraphStyleRange></Footnote>`;

const path = ([x0, y0, x1, y1]: ItemSpec["box"]): string =>
  `<Properties><PathGeometry><GeometryPathType><PathPointArray>${[[x0, y0], [x0, y1], [x1, y1], [x1, y0]].map(([x, y]) => `<PathPointType Anchor="${x} ${y}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties>`;

export async function makeIdml({ pages, stories, items, masterStories = [], styles = "", graphic = "", fonts = "", layers = [], map = "", isFacing = false, widths = {} }: BookSpec): Promise<Uint8Array> {
  const zip = new JSZip();
  const across = isFacing ? 2 : 1;
  const spread = (index: number): string => {
    const [first, end] = [index * across, Math.min(pages, (index + 1) * across)];
    const left = (page: number): number => (page - first) * PAGE.width;
    const own = items
      .map((item, i) => ({ ...item, id: item.id ?? `i${i}` }))
      .filter(({ page }) => page >= first && page < end)
      .map(({ box: [x0, y0, x1, y1], ...item }) => ({ ...item, box: [x0 + left(item.page), y0, x1 + left(item.page), y1] as ItemSpec["box"] }));
    const sheets = Array.from({ length: end - first }, (_, i) => `<Page Self="p${first + i}" Name="${first + i + 1}" GeometricBounds="0 0 ${PAGE.height} ${widths[first + i] ?? PAGE.width}" ItemTransform="1 0 0 1 ${left(first + i)} 0"/>`);
    return `<Spread Self="s${index}" ItemTransform="1 0 0 1 0 ${index * 1000}">${sheets.join("")}${own
      .map(({ id, box, story, file, fileSize, next = "n", previous = "n", layer = "l1", drawn, isLine, isTurned }) =>
        story !== undefined
          ? `<TextFrame Self="${id}" ParentStory="${story}" NextTextFrame="${next}" PreviousTextFrame="${previous}" ItemLayer="${layer}" ${drawn ?? ""}>${path(box)}</TextFrame>`
          : drawn !== undefined ? `<${isLine ? "GraphicLine" : "Rectangle"} Self="${id}" ItemLayer="${layer}" ${drawn}>${path(box)}</${isLine ? "GraphicLine" : "Rectangle"}>`
          : `<Rectangle Self="${id}" ItemLayer="${layer}">${path(box)}<Image${isTurned ? ' ItemTransform="0 -1 1 0 0 0"' : ""}><Link LinkResourceURI="file:/x/${file}"${fileSize ? ` LinkResourceSize="${fileSize}"` : ""}/></Image></Rectangle>`,
      )
      .join("")}</Spread>`;
  };
  const numbers = Array.from({ length: Math.ceil(pages / across) }, (_, i) => i);
  zip.file(
    "designmap.xml",
    `<Document>${map}${layers.map(({ id, isVisible }) => `<Layer Self="${id}" Visible="${isVisible}"/>`).join("")}<MasterSpread src="MasterSpreads/m.xml"/>${numbers.map((i) => `<Spread src="Spreads/${i}.xml"/>`).join("")}</Document>`,
  );
  zip.file("Resources/Styles.xml", `<Styles><ParagraphStyle Self="ParagraphStyle/body" Name="body" PointSize="10"/>${styles}</Styles>`);
  if (graphic) zip.file("Resources/Graphic.xml", graphic);
  if (fonts) zip.file("Resources/Fonts.xml", fonts);
  zip.file("Resources/Preferences.xml", "<Preferences/>");
  zip.file("MasterSpreads/m.xml", `<MasterSpreads><MasterSpread>${masterStories.map((id) => `<TextFrame ParentStory="${id}"/>`).join("")}</MasterSpread></MasterSpreads>`);
  for (const i of numbers) zip.file(`Spreads/${i}.xml`, `<Spreads>${spread(i)}</Spreads>`);
  for (const [id, xml] of Object.entries(stories)) zip.file(`Stories/Story_${id}.xml`, `<Story><Story Self="${id}">${xml}</Story></Story>`);
  return zip.generateAsync({ type: "uint8array" });
}

/** Draws a page in the colours that `at` gives from its left to its right. */
export const paintedRender = (at: (x: number, y: number) => number[]): PdfSource["render"] => (_, scale) => {
  const [width, height] = [Math.ceil(PAGE.width * scale), Math.ceil(PAGE.height * scale)];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set([...at(i % width, Math.floor(i / width)), 255], i * 4);
  return Promise.resolve({ width, height, data });
};

/** A PDF as pdf.js reads it: the lines of each page with where they stand from its top left, `margins` being what is outside the cut. */
export function fakePdf(pages: [x: number, y: number, text: string, length?: number][][], { images = {}, rules = {}, isSpread = false, bleed = 0, margins, origin = [0, 0] }: { /** The straight lines of a page, as the PDF has them. */ rules?: Record<number, number[][]>; images?: Record<number, { box: number[]; size: number[]; isPlain?: boolean }[]>; isSpread?: boolean; bleed?: number; margins?: { left: number; top: number; right: number; bottom: number }; origin?: [number, number] } = {}): PdfSource {
  const { left, top, right, bottom } = margins ?? { left: bleed, top: bleed, right: bleed, bottom: bleed };
  const [ox, oy] = origin;
  const width = PAGE.width * (isSpread ? 2 : 1) + left + right;
  const height = PAGE.height + top + bottom;
  return {
    numPages: pages.length,
    page: (number) =>
      Promise.resolve({
        view: [ox, oy, ox + width, oy + height],
        // Given only where the sides differ, as the rest is found without.
        ...(margins && { trim: [ox + left, oy + bottom, ox + width - right, oy + height - top] }),
        rotate: 0,
        items: pages[number - 1]!.map(([x, y, str, length = str.length]) => ({ str, transform: [10, 0, 0, 10, ox + x + left, oy + height - top - y], width: length * 10, height: 10 })),
      }) as ReturnType<PdfSource["page"]>,
    pictures: (number) =>
      Promise.resolve({
        images: (images[number] ?? []).map(({ box: [x0, y0, x1, y1] }) => [ox + x0! + left, oy + height - top - y1!, ox + x1! + left, oy + height - top - y0!]),
        sizes: (images[number] ?? []).map(({ size }) => size),
        drawings: [],
        ...(rules[number] && { rules: rules[number] }),
      }),
    // Text is not drawn in any case.
    renderWithout(number, scale) {
      return this.render(number, scale);
    },
    render: (number, scale) => {
      const raster = { width: Math.ceil(width * scale), height: Math.ceil(height * scale), data: new Uint8ClampedArray(Math.ceil(width * scale) * Math.ceil(height * scale) * 4).fill(255) };
      for (const { box, isPlain } of images[number] ?? []) {
        const [x0, y0, x1, y1] = box.map((value, i) => Math.round((value + (i % 2 ? top : left)) * scale)) as [number, number, number, number];
        for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) raster.data.set(isPlain ? [200, 180 + (x % 4) * 4, 160, 255] : [200, (x * 7) % 200, (y * 5) % 200, 255], (y * raster.width + x) * 4);
      }
      return Promise.resolve(raster);
    },
  };
}
