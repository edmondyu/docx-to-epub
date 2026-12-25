# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `@likecoin/docx-to-epub/idml` makes an EPUB of a mostly textual book from its InDesign file, as IDML, and its PDF.
  `readIdml` puts the text in the order it is read and suggests titles; `buildIdml` makes the EPUB, always set horizontally.
  Pictures that stand on their own are cut out of the PDF; all others, and tables, are listed by page.
  The text is checked against the IDML by a second reader, and against the PDF.
  Notes typed at the foot of the pages or the end of the chapters become footnotes where each has one mark, and a printed list of contents with its page numbers apart gives the titles.
  Paragraphs keep how print sets them: signs and numbers InDesign draws, indents, hanging lines, alignment, sizes, the space between them, a line on their left and the boxes around them.
  Titles keep a colour that can be read on white.
  Not kept yet, and listed by page in `format-not-kept`: columns of text, and all other colours.
  Notes without a number in the margin are listed in `margin-notes`; check where they stand.
- `ReportItem.pages` gives the pages of the PDF an item is about, for these books.
- `PdfPictures.sizes` gives the size of each image in pixels.
- Links within the document, by a bookmark, a `HYPERLINK \l` field or a cross-reference with `\h`, lead to their place in the EPUB;
  `internal-link-dropped` lists those without a target, which keep their words.
- `ContentsPage.hasLinks` tells whether a list of contents in the manuscript leads to the text, as `contents-page-kept` says too.
- `possible-headings` lists lines such as 番外篇 or 後記 that have no heading style, with their chapters.
- `ImageProcessor` may have a `crop` method. Without it, cropped pictures are output whole and reported.

### Changed

- `headings-inconsistent` lists the lines that look like titles. Neither it nor `possible-headings` lists a line that `structure` settles.

### Fixed

- `mergeDocx` keeps a link within its own file where two files name a bookmark alike but for the case, or where its bookmark is missing.
- A note on a `[gap]` line keeps its number, which its link back leads to.
- A picture cropped in Word is output as cropped; it was output whole, with what the author had cut off.
  `image-not-cropped` lists those that cannot be, and `image-crop-unsure` photographs to check.
- A paragraph in the Title style that reads as a preface or a numbered chapter, or has new words after the first numbered chapter,
  starts a chapter; it was taken for the book's title and left out of the contents.

## [0.6.1] - 2026-12-24

### Changed

- `contents-page-strays` also lists lines that repeat no heading and have only a number at the end, unless most of the list is typed so, and `contents-page-dropped` lists every line that went.
- A wide table whose text comes out small on a phone is cut all the same, down to 4 CSS pixels (`table-text-small`); it was refused below 6.
  Its picture is as wide as its text needs to be read when enlarged.
- `conservation-failed` leaves aside the words of tables that are not in the EPUB, each of which has a red item of its own.
  `conservation` still fails for them, and gives the verdict without them as `besidesTables`.
- The alt text of a table's picture says （圖） for a cell that holds pictures alone.
- The manuscript's own footnotes may stand between the parts of a table that goes over pages, whatever their size and length.

### Fixed

- A row more than the manuscript has, right before or after a table without lines, is no longer missed where its text stands somewhere in the manuscript or begins as a number does.
- `pdfPictures` sees a shape whose only slanted edge is the one that closes it.

## [0.6.0] - 2026-12-24

### Added

- `options.dropTabName` (`--drop-tab-name`) leaves out the name of a Google Docs tab that heads the text, such as 分頁 1;
  `build` gives it as `tabName`, and `tab-name-kept` is reported until you choose.
- `planMerge` lists the tab names above each file's text in `tabNames`, and `keepTabNames` on a file keeps them.
- `content-dropped` (red), and the finding `object-deleted`, where a line left out as chosen holds a picture, an object, an equation or a note.
- `contents-page-strays` lists the lines within a typed list of contents that may be none of it, also given as `strays`.
- `captureTables` cuts the tables out of a PDF saved from the same manuscript, and `build` takes them as `tables` and sets each in its place as a picture,
  its alt text saying all of the table; `table-not-captured`, `tables-pictured`, `table-text-small`, `table-pictures-fewer`, `table-cell-split`, `table-notes` and `pdf-text-differs` report on them.
- `pdfPictures` gives the pictures on a page from its pdf.js operator list, for `captureTables` to tell whether a table has all of its own.
- `options.tablesAsRows` (`--tables-as-rows`) sets tables of two or three columns as lines of text, reported `tables-as-rows`; `build` lists the tables in `tables`.
- `./rules`: `isEndMark`, which tells lines such as 第二部完, （全書完） and 待續; they no longer count as numbered chapters.

### Changed

- `typed-notes-converted` also lists the chapters whose notes were left as typed.
- When merging, 分頁 1 and the like go only where they are headings; in the body text they stay.

### Fixed

- A typed list of contents ends before a sentence or another list, so that leaving it out takes no text along;
  `contents-page-unclear` says where that leaves too little to know the list by.
  A sentence whose note's number could pass for a page, such as 他走了。16, ends it too; one with a space before the number is listed in `contents-page-strays`.
- When merging, a file that opens with 目錄 and goes on with the text is no longer taken for an outline, and comes before the chapters.
- A numbered list goes on after a table from where Word counts, the table's own numbers included.
- `front-pages-kept` no longer lists the chapters of a book that has only second-level headings.

## [0.5.0] - 2026-12-24

### Added

- Page breaks within chapters are kept (`page-breaks-kept`); `options.pageBreaks` makes them lines of asterisks or leaves them out,
  `build` lists them in `pageBreaks`, and `page-break-not-kept` lists those within a paragraph or a box.
- `options.notCaptions` sets text beside a picture as plain text; `possibleCaptions` lists it too, with `isTaken`.
- `options.typedNotes` makes notes typed by hand at the end of a chapter footnotes, where each pairs off with one number in the text;
  `build` lists them in `typedNotes` with the words around each number, and `typed-notes-unmatched` says why the rest cannot be.
- The line left behind above a table of contents Word made is listed in `contentsPages`, with `isTitleOnly`, and gets no page of its own (`contents-title-left`).
- `front-pages-kept` lists the page breaks before the first chapter.
- The command line takes `--not-captions`, `--page-breaks` and `--typed-notes`.

### Changed

- A page break at the end of a paragraph, or a section that ends, also parts the pages before the first chapter, after that paragraph rather than before it.

### Fixed

- A list of contents left out keeps the page break before it, and is found whole where some of its pages are set off by spaces.

## [0.4.0] - 2026-12-24

### Added

- `options.dropContentsPages` leaves out the manuscript's own list of contents, which `build` lists in `contentsPages`;
  `contents-page-kept` asks about it until you choose, `contents-page-dropped` lists what went,
  and `contents-page-partial` warns when the lines after it still look like entries.
- `options.captions` sets lines right after pictures as their captions, chosen from `possibleCaptions` in the result of `build`.
- The command line takes `--strip-title-marks`, `--drop-contents-pages`, `--scene-breaks` and `--captions`, and its report lists what they choose from.

### Changed

- Numbered lines within one paragraph, such as 1、 2、 3、, are each set as a paragraph, their numbers kept (`numbered-lines-split`).
- The table of contents Word made is left out, by the marks Word gives it, and `word-contents-removed` lists its lines.

### Fixed

- A picture stays in its chapter when a page or section break stands between it and the next title;
  `picture-before-title` lists the chapters that still take one from above their title.
- `possible-caption` counts Latin letters as half a character, so a longer credit is listed, and passes over title pages.
- Invisible marks of direction are left out of text that has no Arabic, Hebrew or the like.
- `findUnnumberedHeadings` goes by the chapters around a line, whatever sections or volumes the book also has.
- `options.stripTitleMarks` also takes the marks off 「第 1 章《…》」, whose number is set with spaces, and sets a title off from its number.

## [0.3.0] - 2026-12-24

### Added

- Text after a picture in the same paragraph is set as its caption, up to 100 characters (`caption-in-picture-paragraph`).
- `picture-among-text`, for pictures that share a paragraph with other text and may stand elsewhere in Word,
  and `small-picture-moved`, for a small one taken out of a sentence.
- `options.sceneBreaks` turns blank lines into scene breaks, chosen from `blankLines` in the result of `build`.
- `options.stripTitleMarks`, `markedTitles` and `titles-in-marks`, for books whose chapter titles all stand in 《》 or 〈〉.
- `./rules`: `findUnnumberedHeadings`, which finds 番外, 後記 and the like that are not headings, one level lower where they read as part of a chapter.
- `possible-scene-break`, for a line of only a number, a 破折號 or an underline.

### Changed

- Scene breaks typed as asterisks or a keyboard line are all set as a centred 「＊　＊　＊」, and lines of ornaments are centred.
- A picture and the text of its paragraph keep Word's order, instead of the picture always coming first.
- Alt texts that Word or a camera wrote are not output, and `alt-text-missing` counts the pictures without one.
- A symbol that is not output is reported as `symbol-dropped`, no longer as `symbol-font-char`.

### Fixed

- `mergeDocx` gives a renamed bookmark a name that no joined file has.

## [0.2.0] - 2026-12-24

### Added

- `planMerge` and `mergeDocx` join a book that came as one Word file a chapter: files are ordered by the numbers of
  their names, and each is titled from its first paragraph.
- A table of a single cell is set as a box, with its notes and pictures, instead of being refused as a table;
  `frame-holds-chapter` asks about one that holds most of a chapter. One of more than about 200 characters may run over a page.
- Emphasis marks (著重號) are kept, always below the text.
- Word's links to web and mail addresses are kept, in the text and the notes; `link-dropped` and `link-target-differs`
  report the links left out and those whose words are another address.

### Changed

- For documents saved by LibreOffice: `numbering-label-dropped` leaves out headings whose numbering shows nothing,
  and a style named `caption1` makes a caption.

## [0.1.1] - 2026-12-24

### Added

- `./rules`: `toStructureContents`, which lists the manuscript's styled headings before a batch,
  and `dropSentenceHeadings`, which drops heading labels given to plain sentences.
- `./rules`: `reviewChapterNumbers`, which finds missed 第 N 章 headings, odd levels and gaps in the numbering,
  also behind a repeated book or volume name, and sentences taken for headings in a numbered book.
- `only-second-level-headings`, reported in place of `no-headings` when the manuscript styles its chapters as Heading 2.
- `options.altCaptions`, `captionAlts` and `alt-text-not-shown`, for captions the author wrote as alt text.
- `blank-lines-dropped`, for blank lines that may be scene breaks.
- Word's Caption style makes a caption; other short lines right after a picture are listed as `possible-caption`.
- An example of a styled novel whose body has short one-line paragraphs.

### Changed

- `STRUCTURE_PROMPT` now carries the examples, and says that short body sentences are not headings.
- `headings-inconsistent` also covers a manuscript whose numbered chapters are mostly unstyled,
  and a long one with fewer than three headings.
- Several Heading 2s without a Heading 1 count as consistent headings.
- A picture and its captions share one `div.figure`, which no page break splits.
- Numbered lists keep Word's numbers through `start`, so `list-numbering-continued` is gone.
- No space at a 破折號 or after a …… by default; `options.pangu` turns it back on.
- A picture among text stays in its chapter with that text, instead of moving to the next.
- A picture's alt text is only what Word stores on it, no longer the text sharing its paragraph.
- Borders of `nil` or `none` no longer make a grey box.
- `inline-colour-dropped` names the headings and paragraphs that use each colour, and leaves out links.

## [0.1.0] - 2026-12-23

### Added

- Word (`.docx`) and cover to EPUB 3 with the 3ook.com house CSS, typography and structure,
  ported from the Python reference.
- Browser entry (`analyze`, `build`) and Node entry (`./node`, images processed with `sharp`).
- `docx-to-epub` command line tool.
- `./rules`: prompt, examples, reply schema and helpers for AI heading detection.
- Three-level report (red, yellow, green), including epubcheck results.
- Source-conservation check between the Word text and the EPUB text.
- Report items for content the build cannot carry over: `object-unsupported`, `endnotes-present`,
  `equation-present` (red), `symbol-font-char`, `numbering-label-dropped`, `structure-label-ignored` (yellow).
- Ruby output as `<ruby>`, symbols output when they map to Unicode, and pictures in heading paragraphs kept after the heading.
