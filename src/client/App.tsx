import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import type { PlaceRecord, TravellerProfileInput } from '../shared/types';
import { auth, completeRedirectSignIn, logOut } from './services/firebase';
import { api, type Itinerary } from './services/api';
import { navigate, useLocation } from './utils/router';
import { defaultProfile } from './utils/preferences';
import { Layout } from './components/Layout';
import { PlaceDetail } from './components/PlaceDetail';
import { SignInModal } from './components/SignInModal';
import { Empty, Link, Spinner } from './components/ui';
import HomePage from './pages/HomePage';
import { TripAssistantWidget, type ChatMessage } from './components/TripAssistantWidget';

const ExplorePage = lazy(() => import('./pages/ExplorePage'));
const PlannerPage = lazy(() => import('./pages/PlannerPage'));
const ResultsPage = lazy(() => import('./pages/ResultsPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const ResearchPage = lazy(() => import('./pages/ResearchPage'));

const LAST_TRIP = 'eb_last_trip';
const remember = (id: number | null) => {
  try {
    if (id) localStorage.setItem(LAST_TRIP, String(id));
    else localStorage.removeItem(LAST_TRIP);
  } catch { /* storage unavailable: the trip is still shown until reload */ }
};

export default function App() {
  const { path, search } = useLocation();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [notice, setNotice] = useState('');
  const [signInModal, setSignInModal] = useState<{ open: boolean; reason?: string }>({ open: false });
  const [itinerary, setItinerary] = useState<Itinerary | null>(null);
  const [previous, setPrevious] = useState<Itinerary | null>(null);
  const [draft, setDraft] = useState<TravellerProfileInput>(defaultProfile);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [restoring, setRestoring] = useState(false);
  const shareToken = path === '/trip' ? new URLSearchParams(search).get('share') : null;

  useEffect(() => {
    completeRedirectSignIn().then((res) => {
      if (res && !res.success && res.message) {
        setNotice(res.message);
      }
    });
    return onAuthStateChanged(auth, (next) => {
      setUser(next);
      setAuthReady(true);
      if (next) {
        api('/api/auth/me').catch((e: Error) =>
          setNotice(`Signed in, but your account could not be synced: ${e.message}`)
        );
      }
    });
  }, []);

  // Open a shared link, or bring back the last trip after a reload.
  useEffect(() => {
    if (!authReady) return;
    let url = '';
    if (shareToken) url = `/api/travel/shared/${encodeURIComponent(shareToken)}`;
    else if (!itinerary) {
      let id = '';
      try { id = localStorage.getItem(LAST_TRIP) ?? ''; } catch { /* nothing to restore */ }
      if (/^\d+$/.test(id)) url = `/api/travel/itineraries/${id}`;
    }
    if (!url) return;
    let live = true;
    setRestoring(true);
    api<Itinerary>(url)
      .then((loaded) => live && (setItinerary(loaded), setPrevious(null)))
      .catch((e: Error) => {
        if (!live) return;
        if (shareToken) setNotice(e.message);
        else remember(null);
      })
      .finally(() => live && setRestoring(false));
    return () => { live = false; };
    // Only when auth settles or a share link is opened.
  }, [authReady, shareToken]);

  useEffect(() => {
    setNotice('');
    if (path === '/assistant') navigate('/plan');
  }, [path]);

  const show = useCallback((next: Itinerary) => {
    setItinerary(next);
    setPrevious(null);
    remember(next.itineraryId);
  }, []);

  const open = useCallback((next: Itinerary) => {
    show(next);
    navigate('/trip');
  }, [show]);

  const planPlace = useCallback((place: PlaceRecord) => {
    setDetailId(null);
    setDraft((d) => ({ ...d, city: place.city, destinationState: place.state, preferredAttractions: [place.name] }));
    navigate('/plan');
  }, []);

  const openSignIn = useCallback((reason?: string) => {
    setSignInModal({ open: true, reason });
  }, []);

  const signIn = () => openSignIn();
  const signOut = async () => {
    try {
      await logOut();
      setItinerary(null);
      setPrevious(null);
      setMessages([]);
      remember(null);
    } catch {
      setNotice('Sign out did not complete. Please try again.');
    }
  };

  const actions = { onView: setDetailId, onPlan: planPlace };
  let page;
  if (path === '/') page = <HomePage {...actions} />;
  else if (path === '/explore') page = <ExplorePage key={search} search={search} {...actions} />;
  else if (path === '/plan') {
    page = (
      <PlannerPage
        draft={draft}
        onDraft={setDraft}
        onResult={open}
        user={user}
        onRequireSignIn={() => openSignIn('Please sign in with Google to generate and save your personalized itinerary.')}
      />
    );
  } else if (path === '/trip') {
    page = restoring ? <Spinner label="Loading trip…" /> : (
      <ResultsPage
        itinerary={itinerary}
        previous={previous}
        user={user}
        onRequireSignIn={(reason) => openSignIn(reason)}
        onChange={(next, keepUndo) => {
          if (keepUndo === true) setPrevious(itinerary);
          if (keepUndo === false) setPrevious(null);
          setItinerary(next);
          remember(next.itineraryId);
        }}
        onEdit={() => {
          if (itinerary) setDraft(itinerary.profile);
          navigate('/plan');
        }}
      />
    );
  } else if (path === '/assistant') {
    page = (
      <PlannerPage
        draft={draft}
        onDraft={setDraft}
        onResult={open}
        user={user}
        onRequireSignIn={() => openSignIn('Please sign in with Google to generate and save your personalized itinerary.')}
      />
    );
  } else if (path === '/dashboard') {
    page = (
      <DashboardPage user={user} onSignIn={signIn} onSignOut={signOut} onOpen={open}
        onDeleted={(id) => {
          if (itinerary?.itineraryId === id) {
            setItinerary(null);
            remember(null);
          }
        }} />
    );
  } else if (path === '/research') page = <ResearchPage />;
  else page = <div className="mx-auto max-w-xl px-4 py-16"><Empty title="Page not found"><Link to="/" variant="primary">Go home</Link></Empty></div>;

  return (
    <Layout path={path} user={user} onSignIn={signIn} notice={notice}>
      <Suspense fallback={<Spinner />}>{page}</Suspense>
      {detailId !== null && <PlaceDetail id={detailId} onClose={() => setDetailId(null)} {...actions} />}
      {signInModal.open && (
        <SignInModal
          reason={signInModal.reason}
          onClose={() => setSignInModal({ open: false })}
        />
      )}
      <TripAssistantWidget
        mode={path === '/trip' && itinerary ? 'results' : 'planner'}
        profile={path === '/trip' && itinerary ? itinerary.profile : draft}
        itinerary={path === '/trip' ? itinerary : null}
        messages={messages}
        setMessages={setMessages}
        onRequireSignIn={() => openSignIn('Please sign in with Google to generate or modify an itinerary.')}
        onItinerary={(next) => {
          if (path === '/trip') {
            setPrevious(itinerary);
            setItinerary(next);
            remember(next.itineraryId);
          } else {
            open(next);
          }
        }}
      />
    </Layout>
  );
}
