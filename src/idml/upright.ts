import { placing, type PdfPage, type PdfPictures, type PdfSource } from "../tables/pdf.js";

/** How a page lies, and where its points come to stand. */
interface Turn {
  width: number;
  height: number;
  at(x: number, y: number): [number, number];
  isTurned: boolean;
}

function turnedBox({ at }: Turn, [x0, y0, x1, y1]: number[]): number[] {
  const [p, q] = [at(x0!, y0!), at(x1!, y1!)];
  return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
}

/** The PDF with every page as it is read, which `render` alone draws so for a page stored turned. */
export function uprightPdf(source: PdfSource): PdfSource {
  // Kept without the text, which takes long to read and much memory.
  const known = new Map<number, Turn>();
  const turnOf = ({ view, rotate = 0 }: PdfPage): Turn => {
    const corners = view as [number, number, number, number];
    const place = placing(corners, rotate);
    const [p, q] = [place([corners[0], corners[1]]), place([corners[2], corners[3]])];
    const [width, height] = [Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])];
    /** From the bottom left, as a PDF counts. */
    const at = (x: number, y: number): [number, number] => {
      const [across, down] = place([x, y]);
      return [across, height - down];
    };
    return { width, height, at, isTurned: rotate % 360 !== 0 };
  };
  const { pictures, renderWithout } = source;
  return {
    numPages: source.numPages,
    render: (number, scale) => source.render(number, scale),
    ...(renderWithout && { renderWithout: (number, scale, what) => renderWithout.call(source, number, scale, what) }),
    async page(number): Promise<PdfPage> {
      const page = await source.page(number);
      const turn = turnOf(page);
      known.set(number, turn);
      const { width, height, at, isTurned } = turn;
      if (!isTurned) return page;
      const items = page.items.map((item) => {
        const [a, b, c, d, e, f] = item.transform as [number, number, number, number, number, number];
        const [origin, along, up] = [at(e, f), at(e + a, f + b), at(e + c, f + d)];
        return { ...item, transform: [along[0] - origin[0], along[1] - origin[1], up[0] - origin[0], up[1] - origin[1], ...origin] };
      });
      return { ...(page.isMissing && { isMissing: true }), view: [0, 0, width, height], ...(page.trim && { trim: turnedBox(turn, page.trim) }), items };
    },
    ...(pictures && {
      async pictures(number: number): Promise<PdfPictures> {
        const found = await pictures.call(source, number);
        const turn = known.get(number) ?? turnOf(await source.page(number));
        known.set(number, turn);
        if (!turn.isTurned) return found;
        const placed = (box: number[]): number[] => turnedBox(turn, box);
        return { ...found, images: found.images.map(placed), wholes: found.wholes?.map(placed), drawings: found.drawings.map(placed), rules: found.rules?.map(placed) };
      },
    }),
  };
}
