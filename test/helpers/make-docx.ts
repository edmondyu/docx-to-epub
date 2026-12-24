import JSZip from "jszip";

export interface RunSpec {
  text: string;
  bold?: boolean;
  italic?: boolean;
  em?: string;
  underline?: boolean;
  strike?: boolean;
  dstrike?: boolean;
  /** Wraps the run in a tracked change; removed text is written as w:delText. */
  revision?: "ins" | "del" | "moveFrom" | "moveTo";
  vanish?: boolean;
  webHidden?: boolean;
  vertAlign?: "superscript" | "subscript";
  font?: string;
  color?: string;
  sizePt?: number;
  /** A character style id. */
  style?: string;
  /** Wraps the run in a run-level content control. */
  sdt?: boolean;
}

export interface ParaSpec {
  runs: RunSpec[] | string;
  style?: string;
  align?: "center" | "right";
  /** A manual page break run, at the start of the paragraph. */
  pageBreakBefore?: boolean;
  /** The w:pageBreakBefore paragraph property. */
  breakBeforeProp?: boolean;
  markVanish?: boolean | "spec";
  /** `nil` is the borders Google Docs writes around ordinary paragraphs. */
  shading?: "grey" | "blue" | "nil";
  list?: { numId: number; ilvl: number };
  /** `raw` is the note's whole content, for tables and pictures in a note. */
  footnotes?: { afterRun: number; text: string | RunSpec[] | { raw: string } }[];
  /** After the runs, unless `first`. */
  image?: { png: Uint8Array; alt?: string; first?: boolean };
  sdt?: boolean;
  /** Raw XML appended after the runs, for content the specs cannot express. */
  raw?: string;
}

export interface StyleSpec {
  id: string;
  name: string;
  type?: "paragraph" | "character" | "table";
  /** The w:val of each border a table style sets, by side. */
  borders?: Record<string, string>;
  basedOn?: string;
  vanish?: boolean;
  outlineLvl?: number;
  align?: "center" | "right";
  pageBreakBefore?: boolean;
  bold?: boolean;
  sizePt?: number;
  /** A list numbering the style applies, as Word's numbered heading styles do. */
  numId?: number;
}

export interface DocSpec {
  paragraphs: (ParaSpec | { table: string[][]; sdt?: boolean } | { frame: ParaSpec[]; borders?: string; fill?: string } | { raw: string })[];
  styles?: StyleSpec[];
  /** Every level of a list gets `fmt` and `lvlText`, `%1.` when not given. */
  numbering?: { numId: number; fmt: string; lvlText?: string; start?: number; lvlRestart?: number; abstractId?: number; startOverride?: number }[];
  /** Endnote texts, ids from 1, referenced with raw w:endnoteReference runs. */
  endnotes?: string[];
  docDefaultsVanish?: boolean;
  docDefaultsSizePt?: number;
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";
const NAMESPACES = [
  `xmlns:w="${W}"`,
  `xmlns:r="${R}"`,
  `xmlns:a="${A}"`,
  `xmlns:wp="${WP}"`,
  `xmlns:pic="${PIC}"`,
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:o="urn:schemas-microsoft-com:office:office"',
].join(" ");
const PACKAGE_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const WML = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const SHADING = { grey: "D9D9D9", blue: "CFE2F3", nil: "auto" };

const BUILTIN_STYLES: StyleSpec[] = [
  { id: "Normal", name: "Normal" },
  { id: "Title", name: "Title", basedOn: "Normal" },
  { id: "Subtitle", name: "Subtitle", basedOn: "Normal" },
  { id: "Heading1", name: "heading 1", basedOn: "Normal", outlineLvl: 0 },
  { id: "Heading2", name: "heading 2", basedOn: "Normal", outlineLvl: 1 },
  { id: "Heading3", name: "heading 3", basedOn: "Normal", outlineLvl: 2 },
];

type NoteContent = string | RunSpec[] | { raw: string };

interface Parts {
  footnotes: NoteContent[];
  images: Uint8Array[];
}

const escapeXml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const xmlFile = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${body}`;

const val = (tag: string, value: string | number): string =>
  `<w:${tag} w:val="${escapeXml(String(value))}"/>`;

const sdtXml = (content: string): string => `<w:sdt><w:sdtContent>${content}</w:sdtContent></w:sdt>`;

const textXml = (text: string): string =>
  text
    .split(/(\n|\t)/)
    .map((piece) => {
      if (piece === "\n") return "<w:br/>";
      if (piece === "\t") return "<w:tab/>";
      return piece && `<w:t xml:space="preserve">${escapeXml(piece)}</w:t>`;
    })
    .join("");

function runXml(run: RunSpec): string {
  const font = run.font === undefined ? "" : escapeXml(run.font);
  const rPr = [
    run.style !== undefined && val("rStyle", run.style),
    run.font !== undefined &&
      `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>`,
    run.bold && "<w:b/>",
    run.italic && "<w:i/>",
    run.strike && "<w:strike/>",
    run.dstrike && "<w:dstrike/>",
    run.vanish !== undefined && (run.vanish ? "<w:vanish/>" : val("vanish", 0)),
    run.webHidden && "<w:webHidden/>",
    run.color !== undefined && val("color", run.color),
    run.sizePt !== undefined && val("sz", run.sizePt * 2),
    run.underline && val("u", "single"),
    run.em && val("em", run.em),
    run.vertAlign && val("vertAlign", run.vertAlign),
  ]
    .filter(Boolean)
    .join("");
  const text = run.revision === "del" ? textXml(run.text).replaceAll("w:t ", "w:delText ").replaceAll("</w:t>", "</w:delText>") : textXml(run.text);
  let xml = `<w:r>${rPr && `<w:rPr>${rPr}</w:rPr>`}${text}</w:r>`;
  if (run.revision) xml = `<w:${run.revision} w:id="0" w:author="a">${xml}</w:${run.revision}>`;
  return run.sdt ? sdtXml(xml) : xml;
}

function drawingXml(id: number, alt: string): string {
  const size = 'cx="914400" cy="914400"';
  return (
    `<w:r><w:drawing><wp:inline><wp:extent ${size}/>` +
    `<wp:docPr id="${id}" name="image${id}" descr="${escapeXml(alt)}"/>` +
    `<a:graphic><a:graphicData uri="${PIC}"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="image${id}.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rIdImage${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr>` +
    "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"
  );
}

function paragraphXml(para: ParaSpec, parts: Parts): string {
  const border = ["top", "left", "bottom", "right"]
    .map((side) => `<w:${side} w:val="${para.shading === "nil" ? "nil" : "single"}" w:sz="4" w:space="1" w:color="000000"/>`)
    .join("");
  const pPr = [
    para.style !== undefined && val("pStyle", para.style),
    para.list && `<w:numPr>${val("ilvl", para.list.ilvl)}${val("numId", para.list.numId)}</w:numPr>`,
    para.breakBeforeProp !== undefined &&
      (para.breakBeforeProp ? "<w:pageBreakBefore/>" : val("pageBreakBefore", 0)),
    para.shading &&
      `<w:pBdr>${border}</w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${SHADING[para.shading]}"/>`,
    para.align && val("jc", para.align),
    para.markVanish && `<w:rPr><w:${para.markVanish === "spec" ? "specVanish" : "vanish"}/></w:rPr>`,
  ]
    .filter(Boolean)
    .join("");

  const specs = typeof para.runs === "string" ? [{ text: para.runs }] : para.runs;
  const runs = specs.map(runXml);
  // Later footnotes go in first, so earlier run indexes stay valid.
  const notes = (para.footnotes ?? []).map((note) => ({ ...note, id: parts.footnotes.push(note.text) }));
  for (const note of notes.sort((a, b) => b.afterRun - a.afterRun || b.id - a.id)) {
    runs.splice(
      note.afterRun + 1,
      0,
      `<w:r><w:rPr>${val("vertAlign", "superscript")}</w:rPr><w:footnoteReference w:id="${note.id}"/></w:r>`,
    );
  }
  // A manual break, as Word and Google Docs insert it, rather than w:pageBreakBefore.
  if (para.pageBreakBefore) runs.unshift('<w:r><w:br w:type="page"/></w:r>');
  if (para.image) {
    const drawing = drawingXml(parts.images.push(para.image.png), para.image.alt ?? "");
    if (para.image.first) runs.unshift(drawing);
    else runs.push(drawing);
  }
  if (para.raw) runs.push(para.raw);

  const xml = `<w:p>${pPr && `<w:pPr>${pPr}</w:pPr>`}${runs.join("")}</w:p>`;
  return para.sdt ? sdtXml(xml) : xml;
}

/** A table of one cell. */
function frameXml(paragraphs: string[], borders = "single", fill?: string): string {
  const sides = ["top", "left", "bottom", "right"].map((side) => `<w:${side} w:val="${borders}" w:sz="8"/>`).join("");
  const shade = fill ? `<w:shd w:val="clear" w:fill="${fill}"/>` : "";
  return (
    `<w:tbl><w:tblPr><w:tblBorders>${sides}</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="8000"/></w:tblGrid>` +
    `<w:tr><w:tc><w:tcPr>${shade}</w:tcPr>${paragraphs.join("")}</w:tc></w:tr></w:tbl>`
  );
}

function tableXml(rows: string[][]): string {
  const grid = (rows[0] ?? []).map(() => '<w:gridCol w:w="2000"/>').join("");
  const body = rows
    .map((row) => {
      const cells = row.map((text) => `<w:tc><w:p>${runXml({ text })}</w:p></w:tc>`).join("");
      return `<w:tr>${cells}</w:tr>`;
    })
    .join("");
  return `<w:tbl><w:tblPr/><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>`;
}

function stylesXml(spec: DocSpec): string {
  const byId = new Map([...BUILTIN_STYLES, ...(spec.styles ?? [])].map((s) => [s.id, s]));
  const styles = [...byId.values()]
    .map((s) => {
      const isDefault = s.id === "Normal" ? ' w:default="1"' : "";
      const pPr = [
        s.pageBreakBefore && "<w:pageBreakBefore/>",
        s.align && val("jc", s.align),
        s.outlineLvl !== undefined && val("outlineLvl", s.outlineLvl),
        s.numId !== undefined && `<w:numPr>${val("numId", s.numId)}</w:numPr>`,
      ]
        .filter(Boolean)
        .join("");
      const rPr = [
        s.bold && "<w:b/>",
        s.vanish !== undefined && (s.vanish ? "<w:vanish/>" : val("vanish", 0)),
        s.sizePt !== undefined && val("sz", s.sizePt * 2),
      ]
        .filter(Boolean)
        .join("");
      return (
        `<w:style w:type="${s.type ?? "paragraph"}"${isDefault} w:styleId="${escapeXml(s.id)}">` +
        val("name", s.name) +
        (s.basedOn !== undefined ? val("basedOn", s.basedOn) : "") +
        (pPr && `<w:pPr>${pPr}</w:pPr>`) +
        (rPr && `<w:rPr>${rPr}</w:rPr>`) +
        (s.borders
          ? `<w:tblPr><w:tblBorders>${Object.entries(s.borders).map(([side, border]) => val(side, border)).join("")}</w:tblBorders></w:tblPr>`
          : "") +
        "</w:style>"
      );
    })
    .join("");
  const defaultRPr = [
    spec.docDefaultsVanish && "<w:vanish/>",
    spec.docDefaultsSizePt !== undefined && val("sz", spec.docDefaultsSizePt * 2),
  ]
    .filter(Boolean)
    .join("");
  const defaults =
    defaultRPr && `<w:docDefaults><w:rPrDefault><w:rPr>${defaultRPr}</w:rPr></w:rPrDefault></w:docDefaults>`;
  return xmlFile(`<w:styles xmlns:w="${W}">${defaults}${styles}</w:styles>`);
}

function numberingXml(numbering: NonNullable<DocSpec["numbering"]>): string {
  const abstracts = numbering
    .filter(({ abstractId }) => abstractId === undefined)
    .map(({ numId, fmt, lvlText, start, lvlRestart }) => {
      const levels = Array.from(
        { length: 9 },
        (_, ilvl) =>
          `<w:lvl w:ilvl="${ilvl}">${start === undefined ? "" : val("start", start)}${val("numFmt", fmt)}${lvlRestart === undefined ? "" : val("lvlRestart", lvlRestart)}${val("lvlText", lvlText ?? `%${ilvl + 1}.`)}</w:lvl>`,
      ).join("");
      return `<w:abstractNum w:abstractNumId="${numId}">${levels}</w:abstractNum>`;
    })
    .join("");
  const nums = numbering
    .map(({ numId, abstractId, startOverride }) => {
      const override =
        startOverride === undefined
          ? ""
          : `<w:lvlOverride w:ilvl="0">${val("startOverride", startOverride)}</w:lvlOverride>`;
      return `<w:num w:numId="${numId}">${val("abstractNumId", abstractId ?? numId)}${override}</w:num>`;
    })
    .join("");
  return xmlFile(`<w:numbering xmlns:w="${W}">${abstracts}${nums}</w:numbering>`);
}

function notesXml(kind: "footnote" | "endnote", contents: NoteContent[]): string {
  const separators = ["separator", "continuationSeparator"]
    .map((type, i) => `<w:${kind} w:type="${type}" w:id="${i - 1}"><w:p><w:r><w:${type}/></w:r></w:p></w:${kind}>`)
    .join("");
  const notes = contents
    .map((content, i) => {
      if (!Array.isArray(content) && typeof content !== "string") {
        return `<w:${kind} w:id="${i + 1}">${content.raw}</w:${kind}>`;
      }
      const runs = typeof content === "string" ? [{ text: content }] : content;
      return `<w:${kind} w:id="${i + 1}"><w:p><w:r><w:${kind}Ref/></w:r>${runs.map(runXml).join("")}</w:p></w:${kind}>`;
    })
    .join("");
  return xmlFile(`<w:${kind}s ${NAMESPACES}>${separators}${notes}</w:${kind}s>`);
}

const relationships = (rels: { id: string; type: string; target: string }[]): string =>
  xmlFile(
    `<Relationships xmlns="${PACKAGE_RELS}">` +
      rels
        .map((r) => `<Relationship Id="${r.id}" Type="${R}/${r.type}" Target="${r.target}"/>`)
        .join("") +
      "</Relationships>",
  );

export async function makeDocx(spec: DocSpec): Promise<Uint8Array> {
  const parts: Parts = { footnotes: [], images: [] };
  const body = spec.paragraphs
    .map((p) => {
      if ("raw" in p && !("runs" in p)) return p.raw;
      if ("frame" in p) return frameXml(p.frame.map((para) => paragraphXml(para, parts)), p.borders, p.fill);
      if (!("table" in p)) return paragraphXml(p as ParaSpec, parts);
      return p.sdt ? sdtXml(tableXml(p.table)) : tableXml(p.table);
    })
    .join("");

  const zip = new JSZip();
  const overrides: string[] = [];
  const rels: { id: string; type: string; target: string }[] = [];
  const addPart = (name: string, contentType: string, content: string): void => {
    zip.file(`word/${name}.xml`, content);
    overrides.push(`<Override PartName="/word/${name}.xml" ContentType="${WML}.${contentType}+xml"/>`);
    if (name !== "document") rels.push({ id: `rId_${name}`, type: name, target: `${name}.xml` });
  };

  addPart(
    "document",
    "document.main",
    xmlFile(
      `<w:document ${NAMESPACES}>` +
        `<w:body>${body}<w:sectPr/></w:body></w:document>`,
    ),
  );
  addPart("styles", "styles", stylesXml(spec));
  if (spec.numbering) addPart("numbering", "numbering", numberingXml(spec.numbering));
  if (parts.footnotes.length) addPart("footnotes", "footnotes", notesXml("footnote", parts.footnotes));
  if (spec.endnotes) addPart("endnotes", "endnotes", notesXml("endnote", spec.endnotes));
  parts.images.forEach((png, i) => {
    zip.file(`word/media/image${i + 1}.png`, png);
    rels.push({ id: `rIdImage${i + 1}`, type: "image", target: `media/image${i + 1}.png` });
  });

  zip.file(
    "[Content_Types].xml",
    xmlFile(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="png" ContentType="image/png"/>' +
        `${overrides.join("")}</Types>`,
    ),
  );
  zip.file("_rels/.rels", relationships([{ id: "rId1", type: "officeDocument", target: "word/document.xml" }]));
  zip.file("word/_rels/document.xml.rels", relationships(rels));
  return zip.generateAsync({ type: "uint8array" });
}
