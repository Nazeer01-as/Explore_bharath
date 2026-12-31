import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bot,
  Compass,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { TravellerProfileInput } from '../../shared/types';
import { errorFrom, request, type Itinerary } from '../services/api';
import { inr, TRANSPORT_LABELS } from '../utils/format';

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  hasItinerary?: boolean;
}

function sanitizeProfile(
  profile?: Partial<TravellerProfileInput> | null
): Record<string, unknown> | null {
  if (!profile) return null;
  const out: Record<string, unknown> = {};
  if (profile.startingLocation && profile.startingLocation.trim().length >= 1) {
    out.startingLocation = profile.startingLocation.trim();
  }
  if (typeof profile.startLat === 'number' && Number.isFinite(profile.startLat)) {
    out.startLat = profile.startLat;
  }
  if (typeof profile.startLng === 'number' && Number.isFinite(profile.startLng)) {
    out.startLng = profile.startLng;
  }
  if (profile.city && profile.city.trim().length >= 2) {
    out.city = profile.city.trim();
  }
  if (profile.destinationState && profile.destinationState.trim().length >= 1) {
    out.destinationState = profile.destinationState.trim();
  }
  if (profile.travelDate && /^\d{4}-\d{2}-\d{2}$/.test(profile.travelDate)) {
    out.travelDate = profile.travelDate;
  }
  if (profile.startTime && /^\d{2}:\d{2}$/.test(profile.startTime)) {
    out.startTime = profile.startTime;
  }
  if (typeof profile.availableHours === 'number' && profile.availableHours >= 2 && profile.availableHours <= 14) {
    out.availableHours = profile.availableHours;
  }
  if (typeof profile.tripDays === 'number' && profile.tripDays >= 1 && profile.tripDays <= 14) {
    out.tripDays = Math.round(profile.tripDays);
  }
  if (profile.visitorType) out.visitorType = profile.visitorType;
  if (typeof profile.travellers === 'number' && profile.travellers >= 1 && profile.travellers <= 20) {
    out.travellers = Math.round(profile.travellers);
  }
  if (typeof profile.weatherAware === 'boolean') out.weatherAware = profile.weatherAware;
  if (typeof profile.budgetInr === 'number' && profile.budgetInr >= 200 && profile.budgetInr <= 200000) {
    out.budgetInr = Math.round(profile.budgetInr);
  }
  if (Array.isArray(profile.interests) && profile.interests.length > 0) {
    out.interests = profile.interests.slice(0, 12);
  }
  if (Array.isArray(profile.preferredAttractions)) {
    out.preferredAttractions = profile.preferredAttractions.slice(0, 20);
  }
  if (profile.travelPace) out.travelPace = profile.travelPace;
  if (profile.crowdTolerance) out.crowdTolerance = profile.crowdTolerance;
  if (profile.groupType) out.groupType = profile.groupType;
  if (profile.transportMode) out.transportMode = profile.transportMode;
  return Object.keys(out).length > 0 ? out : null;
}

function renderInlineBold(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? (
      <strong key={i} className="font-semibold text-ink">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

function FormattedReply({ text }: { text: string }) {
  if (!text) return <span className="text-ink/50">Thinking…</span>;
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-ink/90">
      {lines.map((raw, i) => {
        const line = raw.trim();
        if (!line) return null;
        if (/^#{1,4}\s+/.test(line)) {
          return (
            <p key={i} className="pt-1 font-display text-xs font-bold uppercase tracking-wide text-brand">
              {line.replace(/^#{1,4}\s+/, '')}
            </p>
          );
        }
        if (/^[-*•]\s+/.test(line)) {
          return (
            <div key={i} className="flex items-start gap-1.5 pl-1">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#529B5E]" aria-hidden />
              <span>{renderInlineBold(line.replace(/^[-*•]\s+/, ''))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineBold(line)}</p>;
      })}
    </div>
  );
}

export function TripAssistantWidget({
  mode,
  profile,
  itinerary,
  messages,
  setMessages,
  onItinerary,
  onRequireSignIn,
}: {
  mode: 'planner' | 'results';
  profile: TravellerProfileInput;
  itinerary?: Itinerary | null;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onItinerary: (next: Itinerary) => void;
  onRequireSignIn?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [open, messages, status]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const cityLabel = profile.city?.trim() || '';
  const allStops = itinerary
    ? itinerary.multiDayPlans?.length
      ? itinerary.multiDayPlans.flatMap((d) => d.route.stops)
      : itinerary.selectedRoute.stops
    : [];
  const stopNames = allStops.map((s) => s.name);

  const quickPrompts =
    mode === 'results' && itinerary
      ? [
          `Summarize my ${cityLabel} trip & timings`,
          `Recommend more places to add near ${cityLabel}`,
          'Tips to avoid crowds & cut wait times',
          `Add 1 more day to my ${cityLabel} plan`,
        ]
      : cityLabel
        ? [
            `Top places to visit in ${cityLabel}`,
            `Best duration & budget tips for ${cityLabel}`,
            `Suggest a ${profile.tripDays ?? 2}-day ${cityLabel} plan`,
            `How to avoid crowds in ${cityLabel}?`,
          ]
        : [
            'Suggest a 3-day South India heritage trip',
            'Best destinations in India under ₹3,000/day',
            'Quiet destinations with low crowds',
            'How does Explore Barath optimize routes?',
          ];

  const updateLast = (patch: (m: ChatMessage) => ChatMessage) =>
    setMessages((all) => [...all.slice(0, -1), patch(all[all.length - 1])]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    setError('');
    setInput('');
    const history = messages
      .filter((m) => m.text)
      .slice(-10)
      .map((m) => ({ role: m.role, text: m.text.slice(0, 4000) }));

    setMessages((all) => [...all, { role: 'user', text: message }, { role: 'assistant', text: '' }]);
    const controller = new AbortController();
    abortRef.current = controller;
    let received = false;

    try {
      const res = await request('/api/assistant/chat/stream', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          message,
          history,
          currentProfile: sanitizeProfile(itinerary?.profile ?? profile),
          currentStopNames: stopNames,
        }),
      });
      if (!res.ok || !res.body) throw await errorFrom(res);

      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';
        for (const raw of events) {
          const name = raw.match(/^event: (.*)$/m)?.[1];
          const data = JSON.parse(raw.match(/^data: (.*)$/m)?.[1] ?? '{}');
          if (name === 'delta') {
            received = true;
            setStatus('');
            updateLast((m) => ({ ...m, text: m.text + data.text }));
          } else if (name === 'status') {
            setStatus(data.label);
          } else if (name === 'itinerary') {
            onItinerary(data.updatedItinerary);
            updateLast((m) => ({ ...m, hasItinerary: true }));
          } else if (name === 'error') {
            throw new Error(data.error);
          } else if (name === 'done') {
            finished = true;
          }
        }
      }
      if (!finished) throw new Error('The reply was interrupted. Please try again.');
    } catch (e) {
      if (!controller.signal.aborted) {
        setError((e as Error).message);
        if (!received) {
          setMessages((all) => all.slice(0, -2));
          setInput(message);
        }
      }
    } finally {
      setBusy(false);
      setStatus('');
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-[1050] flex flex-col items-end gap-3 sm:bottom-6 sm:right-6 print:hidden">
      {open && (
        <section
          aria-label="AI Trip Assistant"
          className="flex h-[min(34rem,calc(100vh-7rem))] w-[min(24.5rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl border border-brand/20 bg-[#FCFAF6] shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 bg-brand-sidebar px-4 py-3 text-white">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#63A86E] text-white">
                <Bot className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="truncate font-display text-sm font-bold leading-tight">
                  AI Trip Assistant
                </h2>
                <p className="truncate text-[11px] text-white/75">
                  {cityLabel ? `Helping with ${cityLabel}` : 'Pan-India travel guidance'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => { setMessages([]); setError(''); }}
                  title="Clear chat"
                  aria-label="Clear chat"
                  className="rounded-full p-1.5 text-white/75 hover:bg-white/10 hover:text-white"
                >
                  <Trash2 className="size-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close AI Assistant"
                className="rounded-full p-1.5 text-white/80 hover:bg-white/10 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          {/* Current trip snapshot strip */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-brand/10 bg-brand-soft px-4 py-2 text-[11px] font-medium text-brand-dark">
            <Compass className="size-3.5 shrink-0 text-brand" aria-hidden />
            {cityLabel ? (
              <span className="truncate">
                <strong>{cityLabel}</strong> · {profile.tripDays ?? 1}d · {profile.availableHours}h/day · {inr(profile.budgetInr)} · {TRANSPORT_LABELS[profile.transportMode]}
                {stopNames.length > 0 ? ` · ${stopNames.length} stops` : ''}
              </span>
            ) : (
              <span>Pick a destination or ask me for recommendations!</span>
            )}
          </div>

          {/* Chat body */}
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
            {messages.length === 0 && (
              <div className="space-y-3">
                <div className="rounded-2xl bg-white p-3 text-xs leading-relaxed text-ink/80 shadow-sm border border-brand/10">
                  <p className="font-semibold text-brand-dark">
                    Hi! I&apos;m your Explore Barath AI assistant.
                  </p>
                  <p className="mt-1">
                    Ask anything about your selected trip — entry fees, opening hours, crowds, budget, nearby places, or say <em>&ldquo;add 1 more day&rdquo;</em> to regenerate!
                  </p>
                </div>
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-ink/55">
                    Quick prompts
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {quickPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void send(prompt)}
                        className="rounded-xl border border-brand/15 bg-white px-3 py-2 text-left text-xs font-medium text-brand-dark transition hover:border-brand/40 hover:bg-brand-soft"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {messages.map((m, i) => (
              <div
                key={i}
                className={
                  m.role === 'user'
                    ? 'ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-brand px-3.5 py-2 text-[13px] text-white shadow-sm'
                    : 'max-w-[95%] rounded-2xl rounded-bl-sm border border-brand/10 bg-white px-3.5 py-2.5 shadow-sm'
                }
              >
                {m.role === 'user' ? (
                  <p className="whitespace-pre-wrap break-words">{m.text}</p>
                ) : (
                  <>
                    <FormattedReply text={m.text} />
                    {m.hasItinerary && (
                      <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-[11px] font-semibold text-brand-dark">
                        <Sparkles className="size-3" aria-hidden /> Trip updated!
                      </p>
                    )}
                  </>
                )}
              </div>
            ))}

            {status && (
              <p role="status" className="flex items-center gap-2 text-xs text-ink/60">
                <Loader2 className="size-3.5 animate-spin text-brand" aria-hidden />
                {status}
              </p>
            )}
            {error && (
              <div role="alert" className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-900">
                <p>{error}</p>
                {onRequireSignIn && /sign in|unauthorized/i.test(error) && (
                  <button
                    type="button"
                    onClick={onRequireSignIn}
                    className="rounded-full bg-brand px-3 py-1 text-[11px] font-semibold text-white hover:bg-brand-dark"
                  >
                    Sign in with Google
                  </button>
                )}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Input footer */}
          <form
            className="flex items-center gap-2 border-t border-brand/10 bg-white p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <input
              type="text"
              value={input}
              maxLength={2000}
              onChange={(e) => setInput(e.target.value)}
              placeholder={cityLabel ? `Ask about ${cityLabel}…` : 'Ask about your trip…'}
              aria-label="Ask the AI trip assistant"
              className="input !rounded-full !py-2 !text-sm"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              aria-label="Send message"
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-white transition hover:bg-brand-dark disabled:opacity-40"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
            </button>
          </form>
        </section>
      )}

      {/* Corner floating launcher button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? 'Close AI Trip Assistant' : 'Open AI Trip Assistant'}
        className="group flex items-center gap-2.5 rounded-full bg-brand-sidebar px-4 py-3 text-sm font-bold text-white shadow-xl ring-2 ring-gold/60 transition hover:scale-[1.03] hover:bg-brand"
      >
        <span className="flex size-7 items-center justify-center rounded-full bg-[#63A86E] text-white">
          {open ? <X className="size-4" /> : <Sparkles className="size-4" />}
        </span>
        <span>{open ? 'Hide Assistant' : 'AI Trip Assistant'}</span>
      </button>
    </div>
  );
}
