type Properties = ReadonlyMap<string, string>;

/**
 * The signs of fonts that have pictures for letters, by the code each has there from 0x20 on, a space where it has none or none is known.
 * Of two signs that look alike, such as a circle of one weight or another, it is the one that more fonts of readers have.
 * Worked out from the mapping files of Adobe and Unicode, and from dingbat-to-unicode, copyright (c) 2021 Michael Williamson, BSD-2-Clause.
 */
const TABLES: Record<string, string> = {
  wingdings: " 🖉✂✁👓🕭🕮🕯🕿✆🖂🖃📪📫📬📭🗀🗁🗎🗏🗐🗄⌛🖮🖰🖲🖳🖴🖫🖬✇✍🖎✌🖏👍👎☜☞☝☟🖐☺😐☹💣🕱🏳🏱✈☼🌢❄🕆✞🕈"
    + "✠✡☪☯🕉☸♈♉♊♋♌♍♎♏♐♑♒♓&&●○■□□❑❒◆◆◆❖◆⌧⮹⌘🏵🏶❝❞▯🄋➀➁➂➃➄➅➆➇➈➉🄌➊➋➌➍"
    + "➎➏➐➑➒➓🙢🙠🙡🙣🙞🙜🙝🙟∙•▪○○○◉◎○▪□🟁✦★✶✷✹✷⯐⌖✧✧⯑✪✰🕐🕑🕒🕓🕔🕕🕖🕗🕘🕙🕚🕛⮰⮱⮲⮳⮴"
    + "⮵⮶⮷🙪🙫🙕🙔🙗🙖🙐🙑🙒🙓⌫⌦⮘➤⮙⮛⮈⮊⮉⮋←→↑↓↖↗↙↘←→↑↓↖↗↙↘⇦⇨⇧⇩⬄⇳⬁⬀⬃⬂▫▫🗶✓🗷🗹 ",
  wingdings2: " 🖊🖋🖌🖍✄✀🕾🕽🗅🗆🗇🗈🗉🗊🗋🗌🗍📋🗑🗔🖵🖶🖷🖸🖭🖯🖱🖒🖓🖘🖙🖚🖛👈👉🖜🖝🖞🖟🖠🖡👆👇🖢🖣🖑🗴🗸🗵☑☒☒⊗⊗🛇"
    + "⦸&&&&‽‽‽‽🙦🙤🙥🙧🙚🙘🙙🙛⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿ ☉🌕☽☾⸿✝🕇🕜🕝🕞🕟🕠🕡🕢🕣🕤"
    + "🕥🕦🕧🙨🙩⋅•⦁●○○○○⊙⦿▪▪▪■□□□□▣▣▣▣◆◆◆◆◇◈◈◈◈◆◆◆◆◊◈◖◗◓◒■◆⬟⯂⬣⬢⯃⯄✚✚"
    + "✚✚✚✚✚✕✕✕✖✖✖✖✱✱✱✱✱✱✱✱✱✱✱✱✱✱✱✱✱🟀🟂✦✦★★✶✶✶✷✹✹🟃✧✯✶✹✦✦※⁂      ",
  wingdings3: " ←→↑↓↖↗↙↘⭰⭲⭱⭳⭶⭸⭻⭽↔↕⭪⭬⭫⭭⭍⮠⮡⮢⮣⮤⮥⮦⮧⮐⮑⮒⮓⮀⮃⭾⭿⮄⮆⮅⮇⮏⮍⮎⮌⭮⭯⎋⌤⌃⌥␣⍽"
    + "⇪⮸🢠🢡🢢🢣🢤🢥🢦🢧🢨🢩🢪🢫←→↑↓↖↗↙↘↔↕▲▼△▽◀▶◁▷◣◢◤◥◀▶▲ ▼▲▼◀▶⮜⮞⮝⮟←→↑↓←→↑"
    + "↓←→↑↓←→↑↓←→↑↓←→↑↓←→↑↓🠠🠢🠤🠦🠨🠪🠬🢜🢝🢞🢟🠮🠰🠲🠴🠶←→↑↓🢘🢚🢙🢛←→↑↓←→↑↓←→↑"
    + "↓⮨⮩⮪⮫⮬⮭⮮⮯←→↑↓↖↗↙↘←→↑↓↖↗↙↘←→↑↓↖↗↙↘←→↑↓←→↑↓               ",
  webdings: " 🕷🕸🕲🕶🏆🎖🖇🗨🗩🗰🗱🌶🎗🙾🙼🗕🗖🗗⏴⏵⏶⏷⏪⏩⏮⏭⏸⏹⏺🗚🗳🛠🏗🏘🏙🏚🏜🏭🏛🏠🏖🏝🛣🔍🏔👁👂🏞🏕🛤🏟🛳🕬🕫🕨"
    + "🔈🎔🎕🗬🙽🗭🗪🗫⮔✔🚲□🛡📦🛱■🚑🛈🛩🛰🟈🕴●🛥🚔🗘🗙❓🛲🚇🚍⛳⦸⊖🚭🗮⏐🗯🗲 🚹🚺🛉🛊🚼👽🏋⛷🏂🏌🏊🏄🏍🏎🚘🗠"
    + "🛢💰🏷💳👪🗡🗢🗣✯🖄🖅🖃🖆🖹🖺🖻🕵🕰🖽🖾📋🗒🗓🕮📚🗞🗟🗃🗂🖼🎭🎜🎘🎙🎧💿🎞📷🎟🎬📽📹📾📻🎚🎛📺💻🖥🖦🖧🕹🎮🕻🕼📟"
    + "🖁🖀🖨🖩🖿🖪🗜🔒🔓🗝📥📤🕳🌣🌤🌥🌦☁🌨🌧🌩🌪🌬🌫🌜🌡🛋🛏🍽🍸🛎🛍Ⓟ♿🛆🖈🎓🗤🗥🗦🗧🛪🐿🐦🐟🐕🐈🙬🙮🙭🙯🗺🌍🌏🌎🕊",
  symbol: " !∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩ"
    + "ΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼                 "
    + "                €ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵ℵℑℜ℘⊗⊕∅∩"
    + "∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪ 〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭ ",
  zapfdingbats: " ✁✂✃✄☎✆✇✈✉☛☞✌✍✎✏✐✑✒✓✔✕✖✗✘✙✚✛✜✝✞✟✠✡✢✣✤✥✦✧★✩✪✫✬✭✮✯✰✱✲✳✴✵✶✷"
    + "✸✹✺✻✼✽✾✿❀❁❂❃❄❅❆❇❈❉❊❋●❍■❏❐❑❒▲▼◆❖◗❘❙❚❛❜❝❞                 "
    + "                 ❡❢❣❤❥❦❧♣♦♥♠①②③④⑤⑥⑦⑧⑨⑩❶❷❸❹❺❻❼❽❾❿➀➁➂➃➄➅➆➇"
    + "➈➉➊➋➌➍➎➏➐➑➒➓➔→↔↕➘➙➚➛➜➝➞➟➠➡➢➣➤➥➦➧➨➩➪➫➬➭➮➯ ➱➲➳➴➵➶➷➸➹➺➻➼➽➾ ",
};
const FIRST = 0x20;
const SIGNS = new Map(Object.entries(TABLES).map(([font, signs]) => [font, [...signs]]));

/** A letter that means something in its own font only. */
export const PRIVATE = /[\ue000-\uf8ff]/g;
/** The signs that few fonts of readers have, such as the ornaments and most of the arrows Unicode took from these fonts. */
export const RARE = /[\u{1f650}-\u{1f67f}\u{1f780}-\u{1f8ff}\u2b4e-\u2bff]/gu;

/** The names these fonts go by, as others that have such a word in theirs are of real letters. */
const ALSO: Record<string, string> = { symbolmt: "symbol", symbolstd: "symbol" };

/** The letters that Windows has where the others of a byte have none. */
const WINDOWS = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";

/** The signs that point, each after the one it is a quarter turn from. */
const TURNS = ["↑→↓←", "↖↗↘↙", "▲▶▼◀", "△▷▽◁", "◤◥◢◣", "⇧⇨⇩⇦", "⇑⇒⇓⇐", "☝☞☟☜"];
const TURNED = new Map([...TURNS.flatMap((ring) => [...ring].map((sign, i): [string, string] => [sign, ring[(i + 1) % ring.length]!])), ["↔", "↕"], ["↕", "↔"], ["⇔", "⇕"]]);

/** The signs of the font a run is in, `null` where it is one of letters. */
function signsOf(font: string | undefined): string[] | null {
  const name = (font ?? "").toLowerCase().replace(/[\s_-]+|regular$/g, "");
  // As ITC Zapf Dingbats Std and ZapfDingbats BT.
  return SIGNS.get(name.includes("zapfdingbats") ? "zapfdingbats" : (ALSO[name] ?? name)) ?? null;
}

export const isSignFont = (font: string | undefined): boolean => signsOf(font) !== null;

/** The code a letter stands for in such a font: its own, or one of the private ones that Windows has for them. */
function codeOf(letter: string): number | null {
  const code = letter.codePointAt(0)!;
  if (code >= 0xf000 && code <= 0xf0ff) return code - 0xf000;
  if (code <= 0xff) return code;
  const at = WINDOWS.indexOf(letter);
  return at < 0 ? null : 0x80 + at;
}

/** The sign a letter is in a font of signs, "" where that is not known. */
export function signOf(letter: string, font: string | undefined): string {
  const signs = signsOf(font);
  const code = codeOf(letter);
  // What has no code there is a sign already, or a letter that InDesign took from another font.
  if (!signs || code === null) return letter;
  // Symbol has signs that a file may say by their own code, as × and ©.
  if (signs === SIGNS.get("symbol") && letter > "~" && !letter.match(PRIVATE) && signs.includes(letter)) return letter;
  return (signs[code - FIRST] ?? " ").trim();
}

/** What a run reads as where its font has pictures for letters, and the letters in it of which that is not known. */
export function withSigns(text: string, properties: Properties, isVertical: boolean): { text: string; unknown: string[] } {
  const font = properties.get("AppliedFont");
  if (!isSignFont(font)) return { text, unknown: [] };
  // They lie on their side in a line that runs down, like other letters of the West.
  const isTurned = isVertical && properties.get("Tatechuyoko") !== "true" && properties.get("RotateSingleByteCharacters") !== "true";
  const unknown: string[] = [];
  const out = [...text].map((letter) => {
    if (/\s/.test(letter) || letter === UNCODED) return letter;
    const sign = signOf(letter, font);
    if (!sign) unknown.push(letter);
    return (isTurned && TURNED.get(sign)) || sign;
  });
  return { text: out.join(""), unknown };
}

const SHAPES = String.raw`\u2190-\u21ff\u25a0-\u25ca\u25cc-\u25ff\u2600-\u26ff\u2701-\u2775\u2794-\u27bf\u2b00-\u2bff※`;
/** A sign, or a run of it, at either end of a title; a circle may stand for a word, unless a space is after it. */
const ENDS = new RegExp(String.raw`^(?:[${SHAPES}]+|[○●]+(?=\s))\s*|\s*[${SHAPES}]+$`, "gu");
/** A sign between two parts of a title. */
const BETWEEN = /\s*[◆◇◈❖■□※]+\s*/gu;

/** A title between two dots, which in other places part the names of one person. */
const DOTTED = /^[・·‧•]\s*(.+?)\s*[・·‧•]$/u;

/** How a sign is told of by its code. */
export const codeName = (sign: string): string => `U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

/** A title as the table of contents has it, without the signs around its words and between its parts. */
export const withoutSigns = (title: string): string => title.trim().replace(DOTTED, "$1").replace(ENDS, "").replace(BETWEEN, " ").trim();

/** Stands for a letter that the file has by its place in the font alone, which no XML has of its own; and the instruction for one. */
export const UNCODED = "\u001a";
export const GLYPH = "1a";
/** The sign © where only that can be meant by a letter without a code between two texts, null for another. */
export const signWithoutCode = (before: string, after: string): "©" | null =>
  /(?:版權所有|版权所有|著作權所有|著作权所有|copyright)\s*$/i.test(before) && /^\s*(?:19|20)\d\d/.test(after) ? "©" : null;
