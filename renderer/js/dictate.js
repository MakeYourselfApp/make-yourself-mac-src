// Dictation on the laptop - the phone's two paths (speech/DictationController):
//
//  PRO  = the phone's CloudDictationDialog: the voice is recorded here, sent to the same Firebase
//         function `transcribe` (europe-west1) and the words come back. The function only accepts
//         the phone's format - AAC in an .m4a whose header says how long it is - so the laptop
//         records AAC with MediaRecorder and rewrites it as that plain file (defragment + mp4 below). Nothing on the
//         server had to change. The server decides who is Pro (tester document, or a Play
//         subscription the phone has used in the last hours); when it says no, the free path runs.
//  FREE = the system's own dictation, as the phone opens Google's sheet: Windows voice typing
//         (Win+H) into the field that has the caret. main.js presses the keys.
import { getFunctions, httpsCallable } from '../vendor/firebase.js';
import { syncUser as cloudUser } from './cloud.js';
import { isPro } from './pro.js';
import { toast } from './ui.js';
export { recordAac, canRecordAac } from './audio-aac.js';


/** Windows voice typing into whatever field has focus. */
export function systemDictation(field) {
  field?.focus();
  if (!window.desktop?.voiceTyping) return toast('Press Win + H to dictate');
  window.desktop.voiceTyping();
}

/** Sends a finished recording (one or more pieces) to the phone's transcribe function. Resolves to the text. */
export async function transcribe(files) {
  const parts = [];
  for (const f of Array.isArray(files) ? files : [files]) parts.push(await transcribeOne(f));
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

async function transcribeOne(file) {
  const user = cloudUser();
  if (!user) { const e = new Error('signed_out'); e.reason = 'signed_out'; throw e; }
  const fn = httpsCallable(getFunctions(undefined, 'europe-west1'), 'transcribe', { timeout: 120000 });
  let bin = '';
  for (let i = 0; i < file.length; i += 0x8000) bin += String.fromCharCode.apply(null, file.subarray(i, i + 0x8000));
  const langs = [...new Set([...(navigator.languages || []), 'en', 'pl'].map(l => l.slice(0, 2).toLowerCase()))].slice(0, 4);
  const res = await fn({ audio: btoa(bin), languages: langs });
  return (res.data?.text || '').trim();
}

/** Pro and signed in: cloud dictation is worth trying first. */
export const cloudDictationPossible = () => isPro() && !!cloudUser();

