import { useState } from 'react';
import { ExternalLink, LogIn, ShieldCheck } from 'lucide-react';
import { signInWithGoogleSafe } from '../services/firebase';
import { Button, ErrorBox, Modal } from './ui';

export function SignInModal({
  reason,
  onClose,
  onSuccess,
}: {
  reason?: string;
  onClose: () => void;
  onSuccess?: () => void;
}) {
  const [busy, setBusy] = useState<'popup' | 'redirect' | null>(null);
  const [error, setError] = useState('');
  const [showRedirectHint, setShowRedirectHint] = useState(false);

  const handleSignIn = async (useRedirect: boolean) => {
    setBusy(useRedirect ? 'redirect' : 'popup');
    setError('');
    const result = await signInWithGoogleSafe({ redirect: useRedirect });
    if (result.redirecting) {
      return;
    }
    setBusy(null);
    if (result.success) {
      onSuccess?.();
      onClose();
      return;
    }
    setError(result.message ?? 'Sign-in did not complete. Please try again.');
    if (
      result.code === 'auth/popup-blocked' ||
      result.code === 'auth/popup-closed-by-user' ||
      result.code === 'auth/cancelled-popup-request'
    ) {
      setShowRedirectHint(true);
    }
  };

  return (
    <Modal title="Sign in to Explore Barath" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-2xl bg-brand-soft p-4 text-sm text-brand-dark">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
          <p>
            {reason ||
              'Sign in with your Google account to generate personalized itineraries, save trips, and submit reviews.'}
          </p>
        </div>

        {error && <ErrorBox message={error} />}

        <div className="flex flex-col gap-2.5">
          <Button
            className="w-full !py-3 !text-base"
            busy={busy === 'popup'}
            disabled={busy !== null}
            onClick={() => void handleSignIn(false)}
          >
            <LogIn className="size-4" aria-hidden />
            {busy === 'popup' ? 'Opening Google Sign-In…' : 'Continue with Google'}
          </Button>

          <Button
            variant="outline"
            className="w-full !py-2.5"
            busy={busy === 'redirect'}
            disabled={busy !== null}
            onClick={() => void handleSignIn(true)}
          >
            <ExternalLink className="size-4" aria-hidden />
            {busy === 'redirect'
              ? 'Redirecting to Google…'
              : showRedirectHint
                ? 'Popup blocked? Sign in with redirect'
                : 'Sign in with redirect (alternative)'}
          </Button>
        </div>

        <p className="text-center text-xs text-ink/55">
          Signing in uses Firebase Authentication. No password is stored by Explore Barath.
        </p>
      </div>
    </Modal>
  );
}
