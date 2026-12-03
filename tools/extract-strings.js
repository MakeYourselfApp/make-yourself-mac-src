// Copies the phone app's English text into renderer/data/strings.json, so the desktop app
// shows the same words (streak titles, quotes, labels) instead of a second copy that drifts.
// Run after changing strings in DisciplineApp: node tools/extract-strings.js
const fs = require('fs');
const path = require('path');

const RES = path.join(__dirname, '..', '..', 'DisciplineApp', 'app', 'src', 'main', 'res', 'values');
const OUT = path.join(__dirname, '..', 'renderer', 'data', 'strings.json');

function unescape(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\\n/g, '\n')
    .replace(/\\(['"@?])/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/^"([\s\S]*)"$/, '$1')
    .trim();
}

const strings = {};
const arrays = {};
for (const file of fs.readdirSync(RES).filter(f => f.endsWith('.xml'))) {
  const xml = fs.readFileSync(path.join(RES, file), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  for (const m of xml.matchAll(/<string\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/string>/g)) {
    strings[m[1]] = unescape(m[2]);
  }
  for (const m of xml.matchAll(/<(string-array|integer-array|array)\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g)) {
    const items = [...m[3].matchAll(/<item>([\s\S]*?)<\/item>/g)].map(i => unescape(i[1]));
    arrays[m[2]] = m[1] === 'integer-array' ? items.map(Number) : items;
  }
}
// Welcome screen 2 lines live in Kotlin (WelcomeMessageProvider.kt), not in resources.
const WELCOME = path.join(__dirname, '..', '..', 'DisciplineApp', 'app', 'src', 'main', 'java', 'com', 'disciplineapp', 'WelcomeMessageProvider.kt');
const welcome = {};
for (const m of fs.readFileSync(WELCOME, 'utf8').matchAll(/val (\w+)_MESSAGES = listOf\(([\s\S]*?)\n\s*\)/g)) {
  welcome[m[1].toLowerCase()] = [...m[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(x => x[1].replace(/\\(.)/g, '$1'));
}

// The phone's privacy policy, shown under Support > Privacy Policy.
const POLICY = path.join(__dirname, '..', '..', 'DisciplineApp', 'PLAY_LISTING', 'privacy-policy.md');
const policy = fs.existsSync(POLICY) ? fs.readFileSync(POLICY, 'utf8') : '';

// Daedalus page templates (IdeaTemplates.kt): which blocks each template lays down, in order.
// The words come from its string-array (name, blurb, page title, then one per block that takes text).
const TPL = path.join(__dirname, '..', '..', 'DisciplineApp', 'app', 'src', 'main', 'java', 'com', 'disciplineapp', 'discipline', 'IdeaTemplates.kt');
const templates = [];
{
  const src = fs.readFileSync(TPL, 'utf8');
  const groups = {};
  for (const m of src.matchAll(/private val (\w+) = R\.string\.(\w+)/g)) groups[m[1]] = m[2];
  const re = /IdeaTemplate\("([^"]+)",\s*(\w+),\s*R\.array\.(\w+)\)\s*\{\s*listOf\(([\s\S]*?)\)\s*\}/g;
  for (const m of src.matchAll(re)) {
    const calls = [...m[4].matchAll(/\b(h|t|blank|todo|todo0|quote0|callout|callout0|divider|counter|target|date)\(([^)]*)\)/g)].map(c => [c[1], c[2].trim()]);
    templates.push({ id: m[1], group: groups[m[2]] || m[2], array: m[3], calls });
  }
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ strings, arrays, welcome, policy, templates }));
console.log(`${Object.keys(strings).length} strings, ${Object.keys(arrays).length} arrays -> ${OUT}`);
