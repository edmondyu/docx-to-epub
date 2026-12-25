# @likecoin/docx-to-epub

Turns a Word (`.docx`) manuscript and a cover image into an EPUB 3 that follows the 3ook.com house rules,
in the browser or in Node.

- **AI only labels structure.** A model may say which paragraphs are headings; it never rewrites text.
  The package calls no model itself.
- **Every build is checked** by [epubcheck](https://www.npmjs.com/package/@likecoin/epubcheck-ts)
  and by a source-conservation ledger,
  which compares the Word text with the EPUB text to show that no character was deleted or added
  (see [what the ledger covers](#what-the-conservation-ledger-covers)).

It is a TypeScript port of an internal Python builder.

- [Installation](#installation)
- [Usage](#usage): [browser](#browser), [Node](#node), [command line](#command-line), [tables](#tables), [AI rules](#ai-rules), [InDesign](#indesign)
- [The report](#the-report)
- [Word manuscript requirements](#word-manuscript-requirements) ([繁體中文](#word-稿件要求))
- [Differences from the Python reference](#differences-from-the-python-reference)
- [Development](#development)

## Installation

```sh
npm install @likecoin/docx-to-epub
npm install sharp   # Node and command line only
```

`sharp` is an optional peer dependency.
Building in Node or from the command line needs it, unless you pass your own `images` processor.
The browser entry does not.

## Usage

| Entry | Use |
| --- | --- |
| `@likecoin/docx-to-epub` | Browser; images are processed with `createImageBitmap` and `OffscreenCanvas` |
| `@likecoin/docx-to-epub/node` | Node; same exports, images are processed with `sharp` |
| `@likecoin/docx-to-epub/rules` | Prompt and helpers for AI heading detection |
| `@likecoin/docx-to-epub/idml` | Browser; books from InDesign, see [InDesign](#indesign) |

Each entry also has a CommonJS build for `require`, without type declarations: the declarations describe the ES modules.

### Browser

```ts
import { analyze, build } from "@likecoin/docx-to-epub";

const docx = await docxFile.arrayBuffer();

// Optional: inspect paragraphs, the outline and early problems before building.
const { paragraphs, outline, headingsConsistent, report } = await analyze(docx);

const result = await build({
  docx,
  cover: { data: new Uint8Array(await coverFile.arrayBuffer()), mediaType: "image/jpeg" },
  meta: { title: "My Book", author: "An Author" },
});

// The package always returns the EPUB: blocking a download is the caller's job.
const blocked = result.report.some((item) => item.level === "red");
```

`build` resolves to:

| Field | Content |
| --- | --- |
| `epub` | The EPUB as a `Uint8Array` |
| `report` | `ReportItem[]`: `level`, `code`, `message`, and optionally `paragraph`, `chapter`, `detail` |
| `conservation` | `{ ok, ledger: { deleted, added }, findings }` |
| `outline` | The pages in the table of contents: `{ file, level, title }` |

Its input:

| Field | Content |
| --- | --- |
| `docx` | `Uint8Array` or `ArrayBuffer` |
| `cover` | `{ data, mediaType }`, `image/jpeg` or `image/png`; without it the report has `cover-missing` |
| `meta` | `title`, `author`, and optionally `publisher`, `isbn`, `date`, `lang` (default `zh-TW`), `description`, `tags` |
| `structure` | `{ index, role }[]` with role `h1`, `h2`, `h3` or `body`, overriding the Word heading level of `ParaInfo.index` |
| `options.splitLevel` | `1` (default) or `2`: the heading level that starts a page |
| `options.navLevel` | `1` to `4`: the deepest heading in the table of contents; defaults to, and is never above, `splitLevel` |
| `options.pangu` | Spacing between CJK and Latin text, on by default; `{ dash: "space", ellipsis: "space" }` also spaces —— and …… |
| `options.altCaptions` | Pictures' alt texts shown as captions; `analyze` lists them in `captionAlts`, and `alt-text-not-shown` is reported until you choose |
| `options.stripTitleMarks` | Takes the 《》 or 〈〉 off chapter titles when most of the book's stand in them; `build` lists them in `markedTitles`, and `titles-in-marks` is reported until you choose |
| `options.dropContentsPages` | Leaves out the manuscript's own list of contents; `build` lists its lines in `contentsPages`, and `contents-page-kept` is reported until you choose |
| `options.dropTabName` | Leaves out the name Google Docs gives a tab, such as 分頁 1, exported as a heading above the text; `build` gives it as `tabName`, and `tab-name-kept` is reported until you choose |
| `options.captions` | Lines right after a picture set as its caption; `build` lists them in `possibleCaptions`, and `possible-caption` is reported until you choose |
| `options.notCaptions` | Text beside a picture, set as its caption, that is plain text after all; those of `possibleCaptions` with `isTaken` |
| `options.pageBreaks` | Page breaks within chapters: `"keep"`, as by default, `"star"` for a line of asterisks, or `"drop"`; `build` lists them in `pageBreaks`, and `page-breaks-kept` is reported until you choose |
| `options.typedNotes` | Chapters whose notes were typed by hand, by the `paragraph` of each in `typedNotes`, made footnotes; those with `problems` never are, and `typed-notes` is reported until you choose |
| `options.tablesAsRows` | Tables set as lines of text, by the `paragraph` of each in `tables`; those with a `rowsProblem` never are |
| `options.sceneBreaks` | Paragraphs whose blank lines before them become a scene break; `build` lists them in `blankLines`, and `blank-lines-dropped` is reported until you choose |
| `options.autolink` | Bare URLs made into links, on by default |
| `tables` | What `captureTables` cut out of a PDF of the manuscript; without it every table is reported `table-present` |
| `images` | Your own `ImageProcessor` |

The text functions used by the build (`applyHouseTypo`, `auditHouseTypo`, `fixEllipsis`,
`panguSpace`, `panguBoundary`, `normalizeDashes`, `autolink`),
`checkConservation(docx, epub)` and `writeEpub` are exported too.

### Node

```ts
import { readFile, writeFile } from "node:fs/promises";
import { build } from "@likecoin/docx-to-epub/node";

const { epub, report } = await build({
  docx: await readFile("book.docx"),
  cover: { data: await readFile("cover.jpg"), mediaType: "image/jpeg" },
  meta: { title: "My Book", author: "An Author" },
});
await writeFile("book.epub", epub);
```

### Tables

Tables are cut as pictures out of a PDF saved from the same manuscript, which looks just as its author set it.
The package brings no PDF reader: open the PDF yourself, for example with [pdf.js](https://mozilla.github.io/pdf.js/), and hand its pages over. It is tested with `pdfjs-dist` 5.4.624, which is best pinned: 6.5 joins small figures to the text beside them, so that a table with H₂O in it is refused.

```ts
import { build, captureTables, pdfPictures } from "@likecoin/docx-to-epub";
import { getDocument, OPS } from "pdfjs-dist";

const pdf = await getDocument({ data: await pdfFile.arrayBuffer() }).promise;

const tables = await captureTables(docx, {
  numPages: pdf.numPages,
  async page(number) {
    const page = await pdf.getPage(number);
    const { items } = await page.getTextContent();
    return { view: page.view, rotate: page.rotate, items: items.filter((item) => "str" in item) };
  },
  async pictures(number) {
    const page = await pdf.getPage(number);
    return pdfPictures(await page.getOperatorList(), OPS);
  },
  async render(number, scale) {
    const page = await pdf.getPage(number);
    const viewport = page.getViewport({ scale });
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
    await page.render({ canvas, viewport }).promise;
    return canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  },
});

const result = await build({ docx, meta, tables });
```

A table is cut only where the PDF has the same text, laid out as a table; its picture's alt text says all of it.
One that goes over pages is joined again, or set as several pictures where it is too tall.
`pictures` may be left out, but then every table with pictures in it is reported `table-pictures-fewer`, for its author to check that none is missing.
In a table without lines, another picture right beside it may be counted in place of one that is missing.
In a table that goes over pages, only a page number, a header or footer that other pages have too, and notes, in smaller text or the same as the manuscript's, may stand between its parts.
So it is refused where a header has both a year and a page number apart, or where only that page has the header.
A row more than the manuscript has at the table's end is not noticed where only one of its cells has text.
A table not cut is reported `table-not-captured`, with why and what to do.
Without a PDF, or in its place, `options.tablesAsRows` sets a table of two or three columns as lines of text:

```ts
// Ask for each table: one whose rowsProblem is not null cannot be set so.
const chosen = result.tables.filter(({ shownAs, rowsProblem }) => shownAs === null && rowsProblem === null);
await build({ docx, meta, tables, options: { tablesAsRows: chosen.map(({ paragraph }) => paragraph) } });
```

### Command line

```sh
docx-to-epub <docx> <out.epub> --title <title> --author <author> [options]
```

| Option | Meaning |
| --- | --- |
| `--title <title>` | Required |
| `--author <author>` | Required |
| `--publisher <name>`, `--isbn <isbn>`, `--date <yyyy-mm-dd>`, `--lang <lang>`, `--description <text>` | Metadata |
| `--tags <a,b,c>` | Comma-separated tags |
| `--cover <file>` | JPEG or PNG, recognised by its content; any other file is reported `cover-unsupported` |
| `--split-level 1\|2` | Heading level that starts a page |
| `--alt-captions` | Show pictures' alt texts as captions |
| `--strip-title-marks`, `--drop-contents-pages`, `--drop-tab-name` | As `options.stripTitleMarks`, `options.dropContentsPages` and `options.dropTabName` |
| `--captions <index,index>` | As `options.captions`, from the `paragraph` of each of the report's `possibleCaptions` |
| `--not-captions <index,index>` | As `options.notCaptions` |
| `--page-breaks <mode>` | As `options.pageBreaks`: `keep`, `star` or `drop` |
| `--typed-notes <index,index>` | As `options.typedNotes`, from the `paragraph` of each of the report's `typedNotes` |
| `--tables-as-rows <index,index>` | As `options.tablesAsRows`, from the `paragraph` of each of the report's `tables` |
| `--scene-breaks <index,index>` | As `options.sceneBreaks`, from the `paragraph` of each of the report's `blankLines` |
| `--nav-level 1\|2\|3\|4` | Deepest heading in the table of contents |
| `--structure <labels.json>` | A JSON array of `{ index, role }`, `index` an integer; any other shape is a usage error |
| `--report <report.json>` | Writes all that `build` returns but the EPUB: `{ report, conservation, outline, blankLines, possibleCaptions, contentsPages, tabName, pageBreaks, typedNotes, tables, markedTitles }` |

The EPUB is written even when the report has a red item.

| Exit code | Meaning |
| --- | --- |
| `0` | No red item |
| `2` | The report has a red item |
| `1` | Usage or runtime error |

### AI rules

`@likecoin/docx-to-epub/rules` holds what a server needs to ask a model which paragraphs are headings:

| Export | Purpose |
| --- | --- |
| `STRUCTURE_PROMPT` | The instructions to the model (in Traditional Chinese) |
| `STRUCTURE_EXAMPLES` | Example paragraphs and their expected labels |
| `STRUCTURE_RESPONSE_SCHEMA` | Reply schema, in the subset Vertex AI's `responseSchema` accepts |
| `toPromptLines(paragraphs, maxChars = 80)` | One `index\|style\|size\|bold\|center\|break\|text` line per paragraph |
| `toStructureContents(paragraphs, headings?)` | A batch's model input: the manuscript's styled headings, then its prompt lines |
| `chunkParagraphs(paragraphs, size = 400, overlap = 20)` | Overlapping batches |
| `parseStructureResponse(raw, validIndexes)` | The usable labels of a reply; never throws |
| `reviewChapterNumbers(paragraphs, headings)` | Checks 第 N 章 headings against their sequence: missed ones, odd levels, gaps, and sentences mistaken for headings |
| `isEndMark(text)` | Tells a line that only says a part or the book ends, such as 第二部完 or 待續, which heads nothing |
| `findUnnumberedHeadings(paragraphs, headings)` | Finds lines such as 番外 or 後記 that are not headings, for a person to confirm |
| `dropSentenceHeadings(labels, paragraphs)` | The labels less headings given to plain sentences |

Batches overlap, so **you must merge their labels; the last label of an index wins**:

```ts
import { analyze } from "@likecoin/docx-to-epub";
import {
  STRUCTURE_PROMPT,
  STRUCTURE_RESPONSE_SCHEMA,
  chunkParagraphs,
  parseStructureResponse,
  toPromptLines,
  type StructureLabel,
} from "@likecoin/docx-to-epub/rules";

const { paragraphs } = await analyze(docx);
const labels = new Map<number, StructureLabel>();
for (const batch of chunkParagraphs(paragraphs)) {
  // callModel is yours.
  const reply = await callModel(STRUCTURE_PROMPT, toPromptLines(batch), STRUCTURE_RESPONSE_SCHEMA);
  const indexes = new Set(batch.map((p) => p.index));
  for (const label of parseStructureResponse(reply, indexes)) labels.set(label.index, label);
}
const structure = [...labels.values()];
```

### InDesign

A mostly textual book can be made from its InDesign file, converted to IDML, and the PDF sent to print:

```ts
import { buildIdml, readIdml, titleInfos } from "@likecoin/docx-to-epub/idml";

const book = await readIdml({ idml, pdf });
// titleInfos(book) has a suggested headingLevel for each paragraph; let someone confirm them.
const { epub, report } = await buildIdml({ book, pdf, cover, meta, structure });
```

`pdf` is a `PdfSource`, as for [tables](#tables), with `pictures`.
Text comes from the IDML alone. The PDF tells which page each paragraph is on, proves the text, and gives the pictures.

- The EPUB is always set horizontally.
- Only pictures that stand on their own are put in. Those over a whole page or two, under text or over one another are listed in `pictures-skipped`, and pictures that only the PDF has in `pdf-only-picture`; their text stays in the book.
- Tables of two columns or more, and lines set in three columns or more, are cut out of the PDF with their words for alternative text (`tables-pictured`). Those that cannot be told from what is around them, or have notes or pictures in them, become lines of text (`tables-as-text`, `format-not-kept`).
- Pages of nearly one colour before the first title or after the imprint, which are endpapers, are left out and listed in `pictures-outside`; those there without words to say what they are, in `pictures-wordless`.
- Notes typed at the foot of a page or the end of a chapter are linked where each has one mark. The others are listed in `typed-notes-loose` and `typed-notes-kept`.
- Lines broken by hand because they are full in print are joined (`lines-joined`); those of English that may be verse are kept (`lines-unsure`).
- Paragraphs are set as in print. Titles keep a colour that can be read on white; columns of text and other colours are not kept, and are listed in `format-not-kept`. Notes without a number in the margin follow a paragraph of their page, and are listed in `margin-notes`.
- Whatever text is left out, such as running heads, the printed contents or text beside the page, is listed in `left-out-*` items.
- A second reader, which shares no code with the first, proves that no character was lost (`conservation-failed`) and that each note belongs to its reference (`note-mismatch`).

## The report

| Level | Meaning |
| --- | --- |
| `red` | The book must not be offered for download |
| `yellow` | The author needs to confirm it |
| `green` | Informational; part of the type, but no current code uses it |

| Code | Level | Meaning |
| --- | --- | --- |
| `table-present` | red | A table of more than one cell, missing from the EPUB: give `tables`, or choose `options.tablesAsRows` |
| `table-not-captured` | red | A table that could not be cut out of the PDF; the message says why and what to do, `detail` the pages and the words that differ |
| `tables-pictured` | green | The tables set as pictures, cut out of the PDF |
| `table-text-small` | yellow | Tables whose text comes out small on a phone |
| `table-pictures-fewer` | yellow | Tables with more pictures in the manuscript than were found in the PDF, or whose pictures could not be counted |
| `table-cell-split` | yellow | Tables with a merged cell that goes over a page, where the picture has a line too many |
| `table-notes` | yellow | Tables with footnotes, whose numbers are listed after the picture |
| `tables-as-rows` | yellow | The tables set as lines of text, as chosen |
| `pdf-text-differs` | yellow | Paragraphs that the PDF has not, or not the same; it may be of another version |
| `textbox-present` | red | The document has a text box, which is not supported |
| `image-missing` | red | A picture's file is not in the docx |
| `image-unsupported` | red | A picture cannot be decoded and was left out |
| `image-not-cropped` | yellow | Pictures cropped or shaped in Word that are output whole, as the format (GIF, SVG) or your `images` processor cannot crop; `detail` lists them |
| `image-crop-unsure` | yellow | Cropped photographs with a camera's orientation, whose crop is to be checked |
| `cover-missing` | red | No cover was given |
| `cover-unsupported` | red | The cover is not a JPEG or PNG, or cannot be decoded |
| `object-unsupported` | red | A chart, SmartArt, shape, linked picture, `altChunk`, or a table or picture in a footnote; `detail` names the kind |
| `endnotes-present` | red | The body refers to endnotes, which are not supported |
| `equation-present` | red | The document has an equation, which is not supported |
| `epubcheck-error` | red | epubcheck found an error or fatal problem |
| `conservation-failed` | red | The EPUB text differs from the Word text |
| `content-dropped` | red | A line left out as chosen holds a picture, an object, an equation or a note, which would go with it; `detail` lists the lines |
| `epubcheck-warning` | yellow | epubcheck gave a warning |
| `cover-low-resolution` | yellow | The cover's short side is under 1600 px |
| `cover-reencoded` | yellow | The cover was converted to an sRGB JPEG; check its colours |
| `hidden-text-removed` | yellow | Word hidden text was removed |
| `word-contents-removed` | green | The table of contents Word made was left out, as the EPUB has its own; `detail` lists its lines |
| `hidden-toc-page-numbers-removed` | yellow | Web-hidden text, such as contents page numbers, was removed |
| `hidden-paragraph-mark-kept` | yellow | A paragraph with a hidden mark has visible content and was kept |
| `headings-inconsistent` | yellow | No Heading 1 nor several Heading 2, some lines look like titles without a heading style, or a long text has fewer than three headings; `detail` lists the lines |
| `possible-headings` | yellow | Lines such as 番外篇 or 後記, a chapter number, or a Title paragraph that may name a chapter, not in the contents; `detail` lists them with their chapters, and none starts one |
| `no-headings` | yellow | No chapter heading at all, so the book is a single chapter |
| `only-second-level-headings` | yellow | Heading 2 but no Heading 1 at split level 1, so the book is a single chapter |
| `possible-missed-heading` | yellow | A short bold and underlined body line may be a subheading |
| `underlined-chapter-heading` | yellow | A level 1 or 2 heading is underlined |
| `contents-page-kept` | yellow | The manuscript has a list of contents of its own, whose page numbers mean nothing in an EPUB; `detail` lists it |
| `contents-page-dropped` | green | That list was left out, as chosen; `detail` has every line of it |
| `contents-title-left` | yellow | The line above a table of contents Word made, which is gone, stayed behind on its own; `options.dropContentsPages` leaves it out too |
| `tab-name-kept` | yellow | The first line is the name of a Google Docs tab, exported as a heading; see `options.dropTabName` |
| `tab-name-dropped` | green | That name was left out, as chosen |
| `contents-page-strays` | yellow | Lines within that list repeat no heading and have no page number, or only a number at the end that may be something else, so they may be none of it, but go with it when it is left out; numbers are not named where most of the list is typed so |
| `contents-page-unclear` | yellow | A sentence stands so early in what looks like a list of contents that its extent is unsure, so all of it is kept |
| `contents-page-partial` | yellow | Lines right after that list still look like entries, so it may not have been found, or left out, whole |
| `front-pages-kept` | green | Page breaks before the first chapter each start a page, whatever `options.pageBreaks` is; `detail` lists what follows each |
| `page-breaks-kept` | yellow | Page breaks within chapters start a new page; `detail` lists what follows each |
| `page-break-not-kept` | yellow | Page breaks in the middle of a paragraph or a box start no new page, as they would cut it in two |
| `picture-before-title` | yellow | Pictures right above a chapter title, with no page break between, were set in that chapter; add a page break after those of the chapter before |
| `typed-notes` | yellow | Chapters whose notes were typed by hand and pair off with the numbers in the text; `options.typedNotes` makes them footnotes. `detail` lists the chapters |
| `typed-notes-unmatched` | yellow | Chapters whose typed notes do not pair off, set as they are; `detail` says why for each |
| `typed-notes-converted` | green | The typed notes made footnotes, as chosen |
| `numbered-lines-split` | yellow | A paragraph's numbered lines, such as 1、 2、 3、, were set as paragraphs, their numbers kept; apply Word's numbering for a list |
| `blank-lines-dropped` | yellow | Blank lines that stand out from the usual spacing, perhaps scene breaks, are not output; `detail` lists them |
| `alt-text-missing` | yellow | How many pictures have no alt text, one that Word or a camera wrote not counted as any |
| `titles-in-marks` | yellow | Most chapter titles stand in 《》 or 〈〉; see `options.stripTitleMarks` |
| `possible-scene-break` | yellow | A line of only a number or a 破折號 may number a section or break a scene; it is output as it is |
| `alt-text-not-shown` | yellow | Pictures have alt texts that may be captions; see `options.altCaptions` |
| `possible-caption` | yellow | Short lines right after a picture may be captions lacking Word's Caption style; see `options.captions` |
| `caption-in-picture-paragraph` | yellow | Text after a picture in the same paragraph, of up to 100 characters less web addresses, was set as its caption |
| `picture-among-text` | yellow | A picture shares its paragraph with other text, and Word may show it elsewhere than it is output |
| `small-picture-moved` | yellow | A picture under 2 cm wide within a sentence was moved after the paragraph, so the sentence may lack a word |
| `marker-unbalanced` | yellow | A block marker has no matching opening or closing marker, or closes another block |
| `link-dropped` | yellow | Links to anything but a web or mail address, and those of headings and pictures, keep only their words |
| `link-target-differs` | yellow | The words of a link are another address than the one it leads to, which is output |
| `inline-colour-dropped` | yellow | Text colours are not output; the detail names the headings and paragraphs that use each |
| `guide-class-dropped` | yellow | A `[u:]` or `[gap:]` class that the style sheet lacks was ignored |
| `footnote-only-paragraph` | yellow | A paragraph holds only footnote numbers |
| `check-opening-quote` | yellow | A word-initial `‘` may be an apostrophe or an opening quote |
| `symbol-font-char` | yellow | An Insert › Symbol character that is output, to check |
| `symbol-dropped` | yellow | An Insert › Symbol character left out, as it is a symbol font's private glyph |
| `numbering-label-dropped` | yellow | Word's automatic numbering on a heading, or a list format other than bullets or `1.`, is not shown |
| `frame-holds-chapter` | yellow | A table of one cell, set as a box, holds most of its chapter and may only lay the page out |
| `structure-label-ignored` | yellow | A structure label with an unknown role, or on a table, picture-only or missing paragraph, was ignored |

Messages are in Traditional Chinese and never quote the book; any quoted text is in `detail`.

### What the conservation ledger covers

It compares the ordinary text (`w:t` and non-breaking hyphens) of the body and of the referenced footnotes
with the text of the EPUB's pages.
Word hidden text, tracked deletions and layout markers are not counted as source text.
It folds the house glyph changes (width variants, curly apostrophes, the ellipsis and the 破折號)
and ignores all whitespace, so two Latin words joined together are not caught.

Inserted symbols count when they map to Unicode, on both sides alike.
Ruby annotations are left out on both sides.

Lines left out as an option chose are not counted either, but `content-dropped` is red where anything but text stands in them.

Content that is not ordinary Word text is outside the ledger, so the report covers it instead:
`endnotes-present`, `equation-present` and `object-unsupported` are red,
`symbol-font-char`, `symbol-dropped` and `numbering-label-dropped` are yellow.

## Word manuscript requirements

**Headings**

- Give chapter titles the Word style Heading 1, sections Heading 2 and subsections Heading 3.
  Custom styles work too if they have an outline level or are based on a heading style.
  AI labels can suggest headings for an unstyled manuscript; without either, the book is one chapter.
- Type chapter numbers as text. Word's automatic numbering on a heading is not output (`numbering-label-dropped`).
- A picture inside a heading paragraph is placed after the heading.
- The Title style marks the book title, and Subtitle an introductory block.
  A Title paragraph that reads as a preface or a numbered chapter, or has new words after the first numbered chapter, starts a chapter;
  one that may be either is listed in `possible-headings`.

**Content**

- No text boxes in this version. Tables need a PDF saved from the same document (see [Tables](#tables)).
  A table of a single cell is a frame, and is set as a box.
- Place pictures "In line with text", in a paragraph of their own.
  Use JPEG or PNG. Text in the same paragraph keeps its order: short text after the picture is set as its caption,
  and a picture within a sentence comes after the paragraph (`caption-in-picture-paragraph`, `picture-among-text`).
  A picture just before a chapter heading moves to that chapter's page (see `[keepimg]`).
- A picture cropped in Word is output as cropped, without the part cut off; GIF and SVG cannot be (`image-not-cropped`).
- Links to bookmarks and headings, and cross-references with links, lead to the place in the book (`internal-link-dropped`).
- Add footnotes with Word's footnote feature, text only. Endnotes are not supported (`endnotes-present`).
- In a list of contents typed by hand, a sentence with its note's number after a space (`It rained. 16`)
  is taken for an entry with its page; `contents-page-strays` lists it, so that you can tell.
- No charts, SmartArt, shapes or linked pictures (`object-unsupported`); use a picture.
- No equations (`equation-present`). Insert › Symbol characters are reported (`symbol-font-char`, `symbol-dropped`):
  type characters directly where you can.
- Numbered lists show as 1. 2. 3.; other formats are reported (`numbering-label-dropped`).
- Accept or reject all tracked changes first. Deleted and moved-away text is not output.
- Hidden text is dropped.
- Text colours are not output.

**Cover and layout**

- Cover: JPEG or PNG, short side at least 1600 px. It is scaled to a long edge of at most 1600 px.
- Horizontal text only.

**Layout markers** (optional, typed in the document)

| Marker | Effect |
| --- | --- |
| `[poem]`, `[box]`, `[summary]`, `[intro]`, `[recipe]`, `[quote]`, `[term]`, `[doc]`, `[tip]`, `[colophon]` | Opens a block; close it with `[/poem]` and so on. Each on its own line |
| `[newpage]` | Starts a new page |
| `[kicker]` | Moves the next paragraph onto the following chapter's page |
| `[keepimg]` | Keeps the next picture on the current page |
| `[hide-title]` | Hides the heading above, which stays in the table of contents |
| `[gap]`, `[gap:class]` | A blank space |
| `[tight]`, `[cap]`, `[u:class]` | At the start of a paragraph: no bottom margin, caption, style-sheet class |

## Word 稿件要求

**標題**

- 章名請套用 Word 的「標題 1」樣式，節用「標題 2」，小節用「標題 3」。
  自訂樣式如設有大綱階層，或以標題樣式為基礎，亦可辨認。
  未套用樣式的書稿可由 AI 建議標題；兩者皆無，全書只有一章。
- 章節編號請直接打字。Word 在標題上的自動編號不會輸出（`numbering-label-dropped`）。
- 標題段落內的圖片會放在標題之後。
- 「Title」樣式代表書名，「Subtitle」樣式代表引言區塊。
  用了「Title」樣式的「前言」「後記」等，或第一章之後另一句用「Title」樣式的文字，會當作章名；
  分不清是書名還是章名的，會列入報告（`possible-headings`）。

**內容**

- 本版本不支援文字方塊。書內有表格時，請用同一份稿另存一個 PDF，表格會從 PDF 擷取成圖片。
  擷取不到的表格，如只有兩至三欄，可選擇改成分層列點。
- 圖片請設為「與文字排列」，並單獨成段，格式用 JPEG 或 PNG。
  同段文字按原來次序顯示：圖片後的短文字會當作圖說，句子中間的圖片會移到該段之後
  （`caption-in-picture-paragraph`、`picture-among-text`）。
  緊接章節標題之前的圖片，會移到該章的頁面（可用 `[keepimg]` 保留原位）。
- 在 Word 內裁切過的圖片會照裁切後的樣子輸出，不包括裁走的部分；GIF 和 SVG 不能裁切（`image-not-cropped`）。
- 連到書籤、標題的書內連結和交互參照會保留，可按到書內的位置（`internal-link-dropped`）。
- 註腳請用 Word 的註腳功能，只放文字。不支援章節附註（尾註，`endnotes-present`）。
- 請勿使用圖表、SmartArt、圖案或連結圖片（`object-unsupported`），請改用圖片。
- 不支援方程式（`equation-present`）。「插入 › 符號」的字元會列入報告（`symbol-font-char`、`symbol-dropped`），
  能直接輸入的字元請直接輸入。
- 編號清單會顯示為 1. 2. 3.，其他格式會列入報告（`numbering-label-dropped`）。
- 請先接受或拒絕所有追蹤修訂。已刪除及已移走的文字不會輸出。
- 隱藏文字會被移除。
- 文字顏色不會輸出。

**封面與版面**

- 封面用 JPEG 或 PNG，短邊至少 1600 px。輸出時長邊會縮至最多 1600 px。
- 只支援橫排。

**版面標記**（選用，直接打在文件內）

| 標記 | 效果 |
| --- | --- |
| `[poem]`、`[box]`、`[summary]`、`[intro]`、`[recipe]`、`[quote]`、`[term]`、`[doc]`、`[tip]`、`[colophon]` | 開始一個區塊，以 `[/poem]` 等結束；各佔一行 |
| `[newpage]` | 另起一頁 |
| `[kicker]` | 下一段移到之後一章的頁面 |
| `[keepimg]` | 下一張圖片留在目前頁面 |
| `[hide-title]` | 隱藏上方標題，但保留在目錄 |
| `[gap]`、`[gap:class]` | 留白 |
| `[tight]`、`[cap]`、`[u:class]` | 寫在段首：取消段後距、圖片說明、套用樣式表類別 |

## Differences from the Python reference

These change the output, on purpose:

- Headings are also detected from an outline level, including one inherited through `basedOn`.
- Centred and right alignment is also taken from a paragraph's style, not only from the paragraph itself.
- A box made by Word borders and shading closes at the first paragraph without them,
  instead of staying open until the next heading.
- Inside a marker block, a shaded or Subtitle paragraph stays in that block
  instead of closing it and opening a box or introduction.
- List items enter and leave a shaded box or introduction as other paragraphs do,
  and a list never straddles the edge of a block.
- `[gap] text` keeps its text.
- The EPUB has no `font.css`: the template's sheet only pointed Thai text at a font it never defined.
- The text of a picture's paragraph is output as a paragraph, never as the picture's alt text.
  A marker in that paragraph is left out of both; a line or block marker applies as if on its own line before the picture.
- Page and column breaks produce no `<br/>`.
- Front matter is also split at a paragraph set to start on a new page, by itself or by its style,
  and not at a page break in a tracked deletion.
- Repeated references to one footnote get unique ids,
  and a note referred to from several chapters is listed once, in the first, the others linking to it there.
- Paragraphs holding only footnote references are kept,
  as are the references of a picture's paragraph without text and of a marker line.
- A paragraph whose mark is hidden is kept when it holds a note reference, a symbol or an equation.
- Ruby is output as `<ruby>` with its annotation in `<rt>`.
- A heading paragraph holding a picture stays a heading, with the picture after it.
- Inserted symbols that map to Unicode are output.
- Lists applied through a paragraph style are built as lists (the Python reads only a paragraph's own numbering).
- Lists nest by their Word level, so items of a level that skips another stay siblings;
  a new Word list starts a new EPUB list even right after another,
  and a level whose numbering format is none shows no marker.
- Autolink keeps `&amp;` whole when trimming punctuation from a URL.
- A picture or cover larger than its display box is always scaled down,
  even when its original file is smaller than the scaled JPEG.
- Tracked moves away (`w:moveFrom`) and deletions are not output.
- Alternate content is read from its first choice, or from its fallback when it has no choice,
  never from more than one branch.
- The conservation check folds the house glyph changes and ignores whitespace
  (so joined Latin words are not caught), counts footnotes and skips the nav document.
  It also fails on any deleted or added run of text, not only on the character ledger;
  a moved run does not fail it, nor text that only splits into paragraphs differently.

## Development

Requires Node.js 24 or later.

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

### Book titles

This repository is public, so no real book title, author or text may appear in it.
Tests generate their documents with invented content.
Do not print titles in logs either.

## Licence

BSD-2-Clause
