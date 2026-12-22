// Fails when any title listed in BOOK_TITLES (one per line) appears in a tracked text file.
// Matches are reported by position only, so public CI logs never repeat a title.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const titles = (process.env.BOOK_TITLES ?? "")
  .split("\n")
  .map((title) => title.trim())
  .filter(Boolean);

if (!titles.length) {
  console.warn("Warning: BOOK_TITLES is empty, no titles were scanned.");
  process.exit(0);
}

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);

// Titles also wrap across lines, often inside comments,
// so each file is scanned a second time with line breaks, markers and spaces removed;
// a Markdown blockquote's > is such a marker too.
const squash = (text) => text.replace(/\s+/g, "");
const COMMENT_MARKER = /^\s*(?:#+|\/\/+|\/\*+|\*+|>+)?/;

function findTitleLines(text) {
  const lines = text.split("\n");
  const found = new Set();
  const starts = [];
  let joined = "";
  lines.forEach((line, index) => {
    if (titles.some((title) => line.includes(title))) found.add(index + 1);
    starts.push(joined.length);
    joined += squash(line.replace(COMMENT_MARKER, ""));
  });
  for (const title of titles.map(squash)) {
    for (let at = joined.indexOf(title); at >= 0; at = joined.indexOf(title, at + 1)) {
      found.add(starts.findLastIndex((start) => start <= at) + 1);
    }
  }
  return [...found].sort((a, b) => a - b);
}

const redact = (path) => titles.reduce((result, title) => result.replaceAll(title, "***"), path);

let found = false;
const report = (location) => {
  console.log(location);
  found = true;
};

for (const file of files) {
  const path = redact(file);
  if (path !== file) report(path);
  const content = readFileSync(file);
  if (content.includes(0)) continue; // binary
  for (const line of findTitleLines(content.toString("utf8"))) report(`${path}:${line}`);
}

if (found) process.exit(1);
