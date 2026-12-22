import { describe, expect, it } from "vitest";
import { autolink } from "../../src/text/autolink.js";

const U = "https://www.mardep.gov.hk/en/forms/pdf/md682.pdf";
const A = `<a href="${U}">${U}</a>`;
const W = "https://en.wikipedia.org/wiki/Buoy_(nautical)";
const Q = "http://a.hk/x?a=1&amp;b=2";

// test_autolink.py, case for case.
const cases: [string, string, string][] = [
  ["plain body URL", `<p>表格：${U}</p>`, `<p>表格：${A}</p>`],
  ["full-width punctuation stays outside", `<p>網址${U}。下一句</p>`, `<p>網址${A}。下一句</p>`],
  ["full-width brackets stay outside", `<p>（${U}）</p>`, `<p>（${A}）</p>`],
  ["trailing full stop", `<p>See ${U}.</p>`, `<p>See ${A}.</p>`],
  ["unbalanced paren", `<p>(${U})</p>`, `<p>(${A})</p>`],
  ["balanced parens kept", `<p>${W}</p>`, `<p><a href="${W}">${W}</a></p>`],
  ["escaped query string", `<p>${Q}</p>`, `<p><a href="${Q}">${Q}</a></p>`],
  ["heading untouched", `<h2>${U}</h2>`, `<h2>${U}</h2>`],
  ["only the paragraph after a heading", `<h3 class="x"><u>${U}</u></h3><p>${U}</p>`, `<h3 class="x"><u>${U}</u></h3><p>${A}</p>`],
  ["existing link untouched", `<p><a href="#n1">${U}</a></p>`, `<p><a href="#n1">${U}</a></p>`],
  ["attributes untouched", `<p><img src="../Images/a.jpg" alt="${U}"/></p>`, `<p><img src="../Images/a.jpg" alt="${U}"/></p>`],
  ["inside an emphasis span", `<p><span class="red">${U}</span></p>`, `<p><span class="red">${A}</span></p>`],
  ["self-closing tag", `<p>A<br/>${U}</p>`, `<p>A<br/>${A}</p>`],
  ["no URL", "<p>沒有網址</p>", "<p>沒有網址</p>"],
  ["bare scheme", "<p>http://</p>", "<p>http://</p>"],
];

describe("autolink", () => {
  it.each(cases)("%s", (_name, input, want) => {
    expect(autolink(input).html).toBe(want);
  });

  it.each([1, 2, 3, 4, 5, 6])("leaves h%i alone", (level) => {
    const html = `<h${level}>${U}</h${level}>`;
    expect(autolink(html)).toEqual({ html, count: 0 });
  });

  it.each(["。", "，", "）", "」"])("leaves %s outside the link", (mark) => {
    expect(autolink(`<p>${U}${mark}</p>`).html).toBe(`<p>${A}${mark}</p>`);
  });

  // `&` reaches the text only as `&amp;`, which must never be cut in two.
  it.each(["", "."])("leaves a final &amp; whole, outside the link, before %j", (mark) => {
    expect(autolink(`<p>${U}&amp;${mark}</p>`).html).toBe(`<p>${A}&amp;${mark}</p>`);
  });

  it("keeps an &amp; in mid-query whole in href and text", () => {
    const url = "http://a.hk/?x=1&amp;y=2";
    expect(autolink(`<p>${url}</p>`).html).toBe(`<p><a href="${url}">${url}</a></p>`);
  });

  it("counts the links", () => {
    expect(autolink(`<p>${U} ${U}</p>`).count).toBe(2);
  });
});
