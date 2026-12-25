import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import { loginEmailForUsername } from '../shared/loginAccount';
import { CREDITS_CHANGED_EVENT, INSUFFICIENT_CREDITS_EVENT, parseCreditError } from './creditEvents';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

/** `username` must already be normalized. */
export async function signInWithUsername(username: string, password: string) {
  return signInWithEmailAndPassword(auth, loginEmailForUsername(username), password);
}

export async function signOutUser() {
  return signOut(auth);
}

/**
 * Syncs minimal profile metadata for the verified owner inside /users/{uid}.
 * Adheres strictly to firebase-blueprint.json maxLength and pattern bounds.
 */
export async function syncOwnerProfile(user: User): Promise<void> {
  if (!user.uid || !user.email || !user.emailVerified) return;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(user.uid)) return;

  const userPath = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const safeDisplayName = (user.displayName || user.email.split('@')[0] || 'Owner')
    .trim()
    .slice(0, 120);
  const safeEmail = user.email.trim().slice(0, 254);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: safeDisplayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

/** 402 → "not enough credits" toast; any successful POST may have changed the balance. */
function announceCreditEffects(response: Response, method?: string) {
  if (typeof window === 'undefined') return;
  if (response.status === 402) {
    response
      .clone()
      .json()
      .then((body) => {
        const err = parseCreditError(402, body);
        if (err) window.dispatchEvent(new CustomEvent(INSUFFICIENT_CREDITS_EVENT, { detail: err }));
      })
      .catch(() => undefined);
  } else if (response.ok && (method ?? 'GET').toUpperCase() === 'POST') {
    window.dispatchEvent(new Event(CREDITS_CHANGED_EVENT));
  }
}

/**
 * Attaches the current Firebase ID Token as an Authorization Bearer header
 * for all protected backend /api/* requests.
 */
export async function authFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const user = auth.currentUser;
  const headers = new Headers(init.headers);

  if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response = await fetch(input, { ...init, headers });

  // Retry once with a force-refreshed token if the server reports an expired token
  if (response.status === 401 && user) {
    try {
      const freshToken = await user.getIdToken(true);
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set('Authorization', `Bearer ${freshToken}`);
      response = await fetch(input, { ...init, headers: retryHeaders });
    } catch {
      // Keep original 401 response
    }
  }

  announceCreditEffects(response, init.method);
  return response;
}
