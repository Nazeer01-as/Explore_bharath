import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Square, Volume2 } from 'lucide-react';
import { errorFrom, request, type Itinerary } from '../services/api';
import { useVoiceAssistant } from '../hooks/useVoiceAssistant';
import { Button, ErrorBox, Link } from '../components/ui';

export interface ChatMessage { role: 'user' | 'assistant'; text: string; hasItinerary?: boolean }

const SUGGESTIONS = [
  'Plan one day in Jaipur under ₹3,000',
  'Which places in Hampi should I see first?',
  'Make my plan less crowded',
];

export default function AssistantPage({ messages, setMessages, itinerary, onItinerary }: {
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  itinerary: Itinerary | null;
  onItinerary: (i: Itinerary) => void;
}) {
  const [input, setInput] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  const voice = useVoiceAssistant({ onFinalTranscript: (t) => setInput(t) });

  useEffect(() => {
    if (messages.length) endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages, status]);
  useEffect(() => () => abort.current?.abort(), []);

  const reply = (patch: (m: ChatMessage) => ChatMessage) =>
    setMessages((all) => [...all.slice(0, -1), patch(all[all.length - 1])]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    setError('');
    setInput('');
    const history = messages.filter((m) => m.text).slice(-12).map((m) => ({ role: m.role, text: m.text.slice(0, 4000) }));
    setMessages((all) => [...all, { role: 'user', text: message }, { role: 'assistant', text: '' }]);
    const controller = new AbortController();
    abort.current = controller;
    let received = false;
    try {
      const res = await request('/api/assistant/chat/stream', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          message,
          history,
          currentProfile: itinerary?.profile ?? null,
          currentStopNames: itinerary?.selectedRoute.stops.map((s) => s.name) ?? [],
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
            reply((m) => ({ ...m, text: m.text + data.text }));
          } else if (name === 'status') setStatus(data.label);
          else if (name === 'itinerary') {
            onItinerary(data.updatedItinerary);
            reply((m) => ({ ...m, hasItinerary: true }));
          } else if (name === 'error') throw new Error(data.error);
          else if (name === 'done') finished = true;
        }
      }
      if (!finished) throw new Error('The reply was interrupted. Please send your message again.');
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
    <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-8">
      <h1 className="text-3xl font-bold">Travel assistant</h1>
      <p className="text-sm text-ink/65">
        {itinerary ? `Ask about or change your ${itinerary.profile.city} plan.` : 'Ask about places in India or describe the trip you want.'}
      </p>

      <div className="card min-h-72 space-y-3" aria-live="polite">
        {messages.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => <button key={s} type="button" className="chip" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'ml-auto w-fit max-w-[85%] rounded-2xl bg-brand px-4 py-2 text-white' : 'max-w-[92%] rounded-2xl bg-brand-soft px-4 py-2'}>
            <p className="whitespace-pre-wrap break-words text-sm">{m.text.replace(/^#{1,6}\s*/gm, '').replace(/\*\*/g, '') || '…'}</p>
            {m.hasItinerary && <Link to="/trip" className="mt-2 inline-block text-sm font-semibold text-brand underline">View the route</Link>}
            {m.role === 'assistant' && m.text && voice.ttsSupported && (
              <button type="button" className="mt-1 block text-ink/50" aria-label={voice.speakingMessageId === String(i) ? 'Stop reading' : 'Read aloud'}
                onClick={() => (voice.speakingMessageId === String(i) ? voice.stopSpeaking() : voice.speak(m.text, String(i)))}>
                {voice.speakingMessageId === String(i) ? <Square className="size-4" /> : <Volume2 className="size-4" />}
              </button>
            )}
          </div>
        ))}
        {status && <p role="status" className="text-sm text-ink/60">{status}</p>}
        <div ref={endRef} />
      </div>

      {error && <ErrorBox message={error} />}
      {voice.voiceError && <ErrorBox message={voice.voiceError} />}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
        <input className="input" aria-label="Message" maxLength={2000} placeholder="Type your message"
          value={voice.isListening && voice.interimTranscript ? voice.interimTranscript : input} onChange={(e) => setInput(e.target.value)} />
        {voice.sttSupported && (
          <Button variant="outline" onClick={voice.toggleListening} aria-label={voice.isListening ? 'Stop listening' : 'Speak'}>
            {voice.isListening ? <MicOff className="size-4" /> : <Mic className="size-4" />}
          </Button>
        )}
        <Button type="submit" busy={busy} disabled={!input.trim()} aria-label="Send"><Send className="size-4" /></Button>
      </form>
    </div>
  );
}
