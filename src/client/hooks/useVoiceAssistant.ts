import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

const AUTO_SPEAK_STORAGE_KEY = 'explore_barath_auto_speak_v1';

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/₹\s*(\d+)/g, '$1 rupees')
    .replace(/\s*→\s*/g, ' to ')
    .replace(/\s*->\s*/g, ' to ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\n+/g, '. ')
    .replace(/\.\s*\./g, '.')
    .trim();
}

function loadAutoSpeakPref(): boolean {
  try {
    const saved = window.localStorage.getItem(AUTO_SPEAK_STORAGE_KEY);
    return saved === null ? true : saved === 'true';
  } catch {
    return true;
  }
}

export function useVoiceAssistant(options?: {
  onFinalTranscript?: (transcript: string) => void;
}) {
  const onFinalRef = useRef(options?.onFinalTranscript);
  onFinalRef.current = options?.onFinalTranscript;

  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeakState] = useState<boolean>(loadAutoSpeakPref);

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const finalBufferRef = useRef('');

  const sttSupported = Boolean(getSpeechRecognitionCtor());
  const ttsSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

  const setAutoSpeak = useCallback((next: boolean) => {
    setAutoSpeakState(next);
    try {
      window.localStorage.setItem(AUTO_SPEAK_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
    if (!next && ttsSupported) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      setSpeakingMessageId(null);
    }
  }, [ttsSupported]);

  const stopSpeaking = useCallback(() => {
    if (!ttsSupported) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
    setIsSpeaking(false);
    setSpeakingMessageId(null);
  }, [ttsSupported]);

  const speak = useCallback(
    (rawText: string, messageId?: string) => {
      if (!ttsSupported) return;
      const cleaned = stripMarkdownForSpeech(rawText);
      if (!cleaned) return;

      // Stop any ongoing speech first
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }

      const utterance = new SpeechSynthesisUtterance(cleaned.slice(0, 1800));
      utterance.lang = 'en-IN';
      utterance.rate = 1.02;
      utterance.pitch = 1;

      const voices = window.speechSynthesis.getVoices();
      const preferredVoice =
        voices.find((v) => v.lang.toLowerCase() === 'en-in') ??
        voices.find((v) => v.lang.toLowerCase().startsWith('en-')) ??
        voices[0];
      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }

      utterance.onstart = () => {
        setIsSpeaking(true);
        setSpeakingMessageId(messageId ?? null);
      };
      utterance.onend = () => {
        setIsSpeaking(false);
        setSpeakingMessageId(null);
      };
      utterance.onerror = () => {
        setIsSpeaking(false);
        setSpeakingMessageId(null);
      };

      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        setIsSpeaking(false);
        setSpeakingMessageId(null);
      }
    },
    [ttsSupported]
  );

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    setIsListening(false);
  }, []);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError('Voice input is not supported in this browser. Please type your request instead.');
      return;
    }

    // Stop speaking while user starts speaking
    stopSpeaking();
    setVoiceError(null);
    setInterimTranscript('');
    finalBufferRef.current = '';

    try {
      recognitionRef.current?.abort();
    } catch {
      // ignore
    }

    const recognition = new Ctor();
    recognition.lang = 'en-IN';
    recognition.continuous = false;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const phrase = res[0]?.transcript ?? '';
        if (res.isFinal) {
          finalText += phrase;
        } else {
          interim += phrase;
        }
      }
      if (finalText) {
        finalBufferRef.current = `${finalBufferRef.current} ${finalText}`.trim();
      }
      setInterimTranscript(`${finalBufferRef.current} ${interim}`.trim());
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setVoiceError('Microphone access was blocked. Allow microphone permission or type your question.');
      } else if (event.error === 'no-speech') {
        setVoiceError('No speech detected. Tap the microphone and try speaking again.');
      } else if (event.error !== 'aborted') {
        setVoiceError('Could not capture voice clearly. Please try again or type your message.');
      }
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
      const captured = finalBufferRef.current.trim();
      finalBufferRef.current = '';
      setInterimTranscript('');
      if (captured) {
        onFinalRef.current?.(captured);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setIsListening(true);
    } catch {
      setVoiceError('Unable to start microphone right now. Please try again.');
      setIsListening(false);
    }
  }, [stopSpeaking]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
      if (ttsSupported) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [ttsSupported]);

  return {
    sttSupported,
    ttsSupported,
    isListening,
    interimTranscript,
    voiceError,
    clearVoiceError: () => setVoiceError(null),
    isSpeaking,
    speakingMessageId,
    autoSpeak,
    setAutoSpeak,
    startListening,
    stopListening,
    toggleListening,
    speak,
    stopSpeaking,
  };
}
