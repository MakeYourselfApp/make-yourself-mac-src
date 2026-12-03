// Runs in the user's browser, on http://localhost - signs in with Google and hands the
// Google token to the desktop app, which is listening on this same local address.
import { initializeApp, getAuth, GoogleAuthProvider, signInWithPopup } from '/vendor/firebase.js';
import { firebaseConfig } from '/firebase-config.js';

const auth = getAuth(initializeApp(firebaseConfig));
const $ = id => document.getElementById(id);
// The app's one-time key for this sign-in (main.js auth:google), then out of the address bar.
const key = new URLSearchParams(location.hash.slice(1)).get('k') || '';
history.replaceState(null, '', location.pathname);

$('go').onclick = async () => {
  $('go').disabled = true;
  $('err').textContent = '';
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await signInWithPopup(auth, provider);
    const cred = GoogleAuthProvider.credentialFromResult(result);
    const sent = await fetch('/done', { method: 'POST', headers: { 'X-Signin-Key': key }, body: JSON.stringify({ idToken: cred.idToken, accessToken: cred.accessToken }) });
    if (!sent.ok) throw { code: 'the app did not accept this tab - start the sign-in again from the app' };
    $('title').textContent = 'Signed in';
    $('text').textContent = `${result.user.email} - go back to Make Yourself. You can close this tab.`;
    $('go').style.display = 'none';
    setTimeout(() => window.close(), 1200);
  } catch (e) {
    $('go').disabled = false;
    $('err').textContent = e && e.code === 'auth/popup-closed-by-user' ? 'The Google window was closed. Try again.' : `Could not sign in (${(e && e.code) || e}).`;
  }
};
