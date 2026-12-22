# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

### Added

- Word (`.docx`) and cover to EPUB 3 with the 3ook.com house CSS, typography and structure,
  ported from the Python reference.
- Browser entry (`analyze`, `build`) and Node entry (`./node`, images processed with `sharp`).
- `docx-to-epub` command line tool.
- `./rules`: prompt, examples, reply schema and helpers for AI heading detection.
- Three-level report (red, yellow, green), including epubcheck results.
- Source-conservation check between the Word text and the EPUB text.
- Python parity tests and a CI scan for book titles.
- Report items for content the build cannot carry over: `object-unsupported`, `endnotes-present`,
  `equation-present` (red), `symbol-font-char`, `numbering-label-dropped`, `structure-label-ignored` (yellow).
- Ruby output as `<ruby>`, symbols output when they map to Unicode, and pictures in heading paragraphs kept after the heading.
