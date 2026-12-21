/**
 * Nasdaqia Tactics Online v1.8 — Firebase Client, Google Auth & Structured Firestore Error Handling
 */

import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { getFunctions, type Functions } from 'firebase/functions';
import firebaseConfig from '../../firebase-applet-config.json';

export const app: FirebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth: Auth = getAuth(app);

export const db: Firestore = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export const functions: Functions = getFunctions(app, 'us-central1');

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
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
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
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };

  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isFirestorePermissionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (code === 'permission-denied') return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === 'string' && /permission[- ]denied|insufficient permissions/i.test(message);
}

export interface GoogleSignInResult {
  user: User | null;
  error?: string;
  needsStandaloneLink?: boolean;
  standaloneUrl?: string;
}

function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function signInWithGooglePopup(): Promise<GoogleSignInResult> {
  if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
    const normalizedUrl = window.location.href.replace('://127.0.0.1', '://localhost');
    window.location.replace(normalizedUrl);
    return { user: null };
  }

  const standaloneUrl = typeof window !== 'undefined' ? window.location.href : undefined;

  if (isRunningInIframe()) {
    return {
      user: null,
      error:
        'Google Sign-In popups are restricted in embedded previews. Open Nasdaqia Tactics in a standalone browser tab to sign in.',
      needsStandaloneLink: true,
      standaloneUrl,
    };
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const credential = await signInWithPopup(auth, provider);
    return { user: credential.user };
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/popup-blocked') {
      return {
        user: null,
        error:
          'Sign-in popup was blocked by your browser. Allow popups for this site or open in a standalone tab.',
        needsStandaloneLink: true,
        standaloneUrl,
      };
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return {
        user: null,
        error: 'Google Sign-In was cancelled.',
      };
    }
    if (code === 'auth/unauthorized-domain') {
      return {
        user: null,
        error: 'This domain is not yet authorized for Google Sign-In.',
        needsStandaloneLink: true,
        standaloneUrl,
      };
    }
    return {
      user: null,
      error: err instanceof Error ? err.message : 'Google Sign-In failed.',
    };
  }
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}
