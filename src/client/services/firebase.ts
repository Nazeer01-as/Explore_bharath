import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

let signInInFlight: Promise<{ success: boolean; message: string | null }> | null = null;

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

export async function signInWithGoogleSafe(): Promise<{
  success: boolean;
  message: string | null;
}> {
  if (signInInFlight) {
    return signInInFlight;
  }

  const startedAt = Date.now();
  signInInFlight = (async () => {
    try {
      await signInWithPopup(auth, googleAuthProvider);
      return { success: true, message: null };
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const elapsedMs = Date.now() - startedAt;

      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        if (elapsedMs < 1200) {
          return {
            success: false,
            message:
              'The Google sign-in popup was closed or blocked by your browser. Please allow popups for this site or open the app in a new browser tab, then click Sign In again.',
          };
        }
        // User intentionally closed the popup window; no scary error banner needed
        return { success: false, message: null };
      }

      if (code === 'auth/popup-blocked') {
        return {
          success: false,
          message:
            'Your browser blocked the Google sign-in popup. Please enable popups for this site and try again.',
        };
      }

      if (code === 'auth/unauthorized-domain') {
        return {
          success: false,
          message:
            'This domain is not authorized for Google sign-in. Open the app using its primary URL and try again.',
        };
      }

      if (code === 'auth/network-request-failed') {
        return {
          success: false,
          message:
            'Network error while reaching Google Sign-In. Please check your connection and try again.',
        };
      }

      return {
        success: false,
        message: 'Sign-in could not be completed right now. Please try again.',
      };
    } finally {
      signInInFlight = null;
    }
  })();

  return signInInFlight;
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
