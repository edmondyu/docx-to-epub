import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = resolve(__dirname, "../scripts/scan-titles.mjs");

describe("scan-titles", () => {
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "scan-titles-"));
    writeFileSync(join(repo, "筆記.md"), "第一行\n這裡提及測試書名甲。\n");
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["add", "."], { cwd: repo });
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  const scan = (titles: string): ReturnType<typeof spawnSync> =>
    spawnSync(process.execPath, [script], {
      cwd: repo,
      env: { ...process.env, BOOK_TITLES: titles },
      encoding: "utf8",
    });

  it("fails when a listed title appears", () => {
    const { status, stdout, stderr } = scan("不存在的書\n測試書名甲\n");
    expect(status).toBe(1);
    expect(stdout).toContain("筆記.md:2");
    // CI logs of a public repo must not repeat the title.
    expect(`${stdout}${stderr}`).not.toContain("測試書名甲");
  });

  const track = (name: string, content: string): void => {
    writeFileSync(join(repo, name), content);
    execFileSync("git", ["add", "."], { cwd: repo });
  };

  it("catches a title wrapped across comment lines", () => {
    track("a.py", "x = 1\n# 見《測試書\n#   名丙》的版式\n");
    const { status, stdout } = scan("測試書名丙");
    expect(status).toBe(1);
    expect(stdout).toContain("a.py:2");
  });

  it("catches a title wrapped across blockquote lines", () => {
    track("b.md", "前文\n> 引自《測試書\n> 名戊》一書\n");
    const { status, stdout } = scan("測試書名戊");
    expect(status).toBe(1);
    expect(stdout).toContain("b.md:2");
  });

  it("catches a title in a file path without repeating it", () => {
    track("測試書名丁.txt", "內文\n");
    const { status, stdout } = scan("測試書名丁");
    expect(status).toBe(1);
    expect(stdout).toContain("***.txt");
    expect(stdout).not.toContain("測試書名丁");
  });

  it("passes when no title appears", () => {
    expect(scan("測試書名乙").status).toBe(0);
  });

  it("warns and passes when the list is empty", () => {
    const { status, stderr } = scan("\n");
    expect(status).toBe(0);
    expect(stderr).toContain("BOOK_TITLES is empty");
  });
});
