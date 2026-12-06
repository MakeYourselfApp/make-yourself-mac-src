// The only parts of the Firebase SDK the app uses, bundled into one local ES module
// (renderer/vendor/firebase.js) - the page may not load scripts from the internet.
export { initializeApp } from 'firebase/app';
export {
  initializeAuth, indexedDBLocalPersistence, browserPopupRedirectResolver, getAuth,
  GoogleAuthProvider, signInWithCredential, signInWithPopup, onAuthStateChanged, signOut,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, deleteUser
} from 'firebase/auth';
export {
  initializeFirestore, doc, collection, query, where, onSnapshot, runTransaction, setDoc, deleteDoc, getDoc, getDocs, writeBatch
} from 'firebase/firestore';
export { getFunctions, httpsCallable } from 'firebase/functions';
export { getStorage, ref as storageRef, listAll, deleteObject, uploadBytes } from 'firebase/storage';
