// The offline English-Polish word list (data/dict/pl.json, from FreeDict): every meaning of a word,
// and which of them the sentence's translation uses. The phone's twin is book/WordDict.kt.
// One list per language (data/dict/<code>.json). Slovak has none and keeps the machine translation.
export const LABELS = {
  pl: ['ZNACZENIE', 'W TYM ZDANIU', 'MOŻE TEŻ ZNACZYĆ'],
  de: ['BEDEUTUNG', 'IN DIESEM SATZ', 'KANN AUCH BEDEUTEN'],
  cs: ['VÝZNAM', 'V TÉTO VĚTĚ', 'MŮŽE TAKÉ ZNAMENAT'],
  sk: ['VÝZNAM', 'V TEJTO VETE', 'MÔŽE TIEŽ ZNAMENAŤ'],
  it: ['SIGNIFICATO', 'IN QUESTA FRASE', 'PUÒ ANCHE SIGNIFICARE'],
  es: ['SIGNIFICADO', 'EN ESTA FRASE', 'TAMBIÉN PUEDE SIGNIFICAR'],
  fr: ['SENS', 'DANS CETTE PHRASE', 'PEUT AUSSI SIGNIFIER'],
  nb: ['BETYDNING', 'I DENNE SETNINGEN', 'KAN OGSÅ BETY'],
  hu: ['JELENTÉS', 'EBBEN A MONDATBAN', 'AZT IS JELENTHETI'],
};
const lists = {};
const load = async lang => lists[lang] || (lists[lang] = await (await fetch(`data/dict/${lang}.json`)).json());

// herbs -> herb, yielding -> yield, saith is in the list itself
function forms(w) {
  const out = [w];
  const cut = (end, add = '') => { if (w.endsWith(end) && w.length > end.length + 1) out.push(w.slice(0, -end.length) + add); };
  cut("'s"); cut('’s'); cut('ies', 'y'); cut('es'); cut('s'); cut('ied', 'y'); cut('ed'); cut('ed', 'e'); cut('ing'); cut('ing', 'e');
  cut('eth'); cut('eth', 'e'); cut('est'); cut('est', 'e'); cut('ly');
  for (const f of [...out]) if (/(.)\1$/.test(f)) out.push(f.slice(0, -1));      // sitting -> sit
  return out;
}

export async function lookUp(word, lang) {
  if (!LABELS[lang]) return null;
  const all = await load(lang), w = word.toLowerCase();
  for (const f of forms(w)) if (Object.hasOwn(all, f)) return all[f];
  return null;
}

// Polish words change their endings, so a meaning counts when its start stands at the start of a word.
export function inSentence(meanings, sentence) {
  if (!sentence) return -1;
  const text = ' ' + sentence.toLowerCase().replace(/[^\p{L}]+/gu, ' ') + ' ';
  return meanings.findIndex(m => {
    const first = m.toLowerCase().replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || '';
    const stem = first.length <= 4 ? first : first.slice(0, Math.max(4, first.length - 3));
    return stem.length > 1 && (first.length <= 3 ? text.includes(` ${first} `) : text.includes(` ${stem}`));
  });
}
