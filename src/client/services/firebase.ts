import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export interface SignInResult {
  success: boolean;
  redirecting?: boolean;
  message: string | null;
  code?: string;
}

let signInInFlight: Promise<SignInResult> | null = null;

function formatAuthError(err: unknown, elapsedMs: number): SignInResult {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
  console.error('[Auth] Google sign-in error:', code || err);

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    if (elapsedMs < 1500) {
      return {
        success: false,
        code,
        message:
          'The Google sign-in popup closed or was blocked immediately. Allow popups for this site or click "Sign in with redirect" below.',
      };
    }
    return {
      success: false,
      code,
      message: 'Sign-in window was closed before completing. Click below to try again.',
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      success: false,
      code,
      message:
        'Your browser blocked the Google sign-in popup. Allow popups or click "Sign in with redirect" below.',
    };
  }

  if (code === 'auth/unauthorized-domain') {
    return {
      success: false,
      code,
      message: `Domain "${host}" is not authorized in Firebase Console (Authentication → Settings → Authorized domains). Add "${host}" there and try again.`,
    };
  }

  if (code === 'auth/operation-not-allowed') {
    return {
      success: false,
      code,
      message:
        'Google Sign-In is disabled in this Firebase project. Enable it under Firebase Console → Authentication → Sign-in method.',
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      success: false,
      code,
      message:
        'Network error while reaching Google Sign-In. Check your internet connection and try again.',
    };
  }

  return {
    success: false,
    code,
    message: code
      ? `Sign-in failed (${code}). Try "Sign in with redirect" or check browser popup settings.`
      : 'Sign-in could not be completed right now. Try "Sign in with redirect" below.',
  };
}

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

export async function signInWithGoogleSafe(options?: { redirect?: boolean }): Promise<SignInResult> {
  if (signInInFlight) {
    return signInInFlight;
  }

  const startedAt = Date.now();
  signInInFlight = (async (): Promise<SignInResult> => {
    try {
      if (options?.redirect) {
        await signInWithRedirect(auth, googleAuthProvider);
        return { success: true, redirecting: true, message: null };
      }
      await signInWithPopup(auth, googleAuthProvider);
      return { success: true, message: null };
    } catch (err: unknown) {
      const result = formatAuthError(err, Date.now() - startedAt);
      // If popup was blocked, offer redirect clearly in the modal instead of silently hanging.
      return result;
    } finally {
      signInInFlight = null;
    }
  })();

  return signInInFlight;
}

/** Completes redirect-based Google sign-in if returning from signInWithRedirect. */
export async function completeRedirectSignIn(): Promise<SignInResult | null> {
  try {
    const res = await getRedirectResult(auth);
    if (res?.user) return { success: true, message: null };
    return null;
  } catch (err) {
    return formatAuthError(err, 2000);
  }
}

export const logOut = () => signOut(auth);

export async function getOptionalAuthHeaders(): Promise<Record<string, string>> {
  try {
    await Promise.race([
      auth.authStateReady(),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
    const user = auth.currentUser;
    if (!user) return {};
    const token = await Promise.race([
      user.getIdToken(),
      new Promise<string>((_resolve, reject) =>
        setTimeout(() => reject(new Error('auth-token-timeout')), 2000)
      ),
    ]);
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const authHeaders = await getOptionalAuthHeaders();
  const headers = new Headers(init.headers);
  if (authHeaders.Authorization) {
    headers.set('Authorization', authHeaders.Authorization);
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
