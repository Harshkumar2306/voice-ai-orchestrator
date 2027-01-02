import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Radio,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  completeWebCall,
  getWebCallStatus,
  sendWebCallTurn,
  startWebCall,
} from '../api';

const DEFAULT_VOICES = ['diana', 'daniel', 'autumn', 'austin', 'hannah', 'troy'];

const VOICE_LABELS = {
  diana: 'Diana — Professional',
  daniel: 'Daniel — Calm & Clear',
  autumn: 'Autumn — Warm',
  austin: 'Austin — Deep',
  hannah: 'Hannah — Friendly',
  troy: 'Troy — Upbeat',
};

const pickBestBrowserVoice = () => {
  if (typeof window === 'undefined' || !window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices?.() || [];
  if (!voices.length) return null;
  const preferredNames = [
    'ava',
    'allison',
    'zoe',
    'aria',
    'emma',
    'jenny',
    'samantha',
    'karen',
    'google us english',
    'google uk english female',
    'natural',
    'neural',
    'enhanced',
    'premium',
  ];
  const english = voices.filter((v) => /^en(-|_)/i.test(v.lang || ''));
  const pool = english.length ? english : voices;
  for (const hint of preferredNames) {
    const match = pool.find((v) => (v.name || '').toLowerCase().includes(hint));
    if (match) return match;
  }
  return pool[0] || null;
};

const STAGE_META = {
  idle: { label: 'Ready', tone: 'v-text-muted bg-slate-500/10 border-slate-500/20' },
  connecting: {
    label: 'Connecting…',
    tone: 'text-blue-500 bg-blue-500/12 border-blue-500/25',
  },
  speaking: {
    label: 'AI Speaking',
    tone: 'text-cyan-500 bg-cyan-500/12 border-cyan-500/25',
  },
  listening: {
    label: 'Listening',
    tone: 'text-emerald-500 bg-emerald-500/12 border-emerald-500/25',
  },
  recording: {
    label: 'Capturing Speech',
    tone: 'text-emerald-500 bg-emerald-500/15 border-emerald-500/35',
  },
  transcribing: {
    label: 'Transcribing…',
    tone: 'text-amber-500 bg-amber-500/12 border-amber-500/25',
  },
  thinking: {
    label: 'Thinking…',
    tone: 'text-indigo-500 bg-indigo-500/12 border-indigo-500/25',
  },
  ending: {
    label: 'Evaluating…',
    tone: 'text-indigo-500 bg-indigo-500/12 border-indigo-500/25',
  },
  ended: {
    label: 'Call Complete',
    tone: 'text-emerald-500 bg-emerald-500/12 border-emerald-500/25',
  },
  error: {
    label: 'Error',
    tone: 'text-rose-500 bg-rose-500/12 border-rose-500/25',
  },
};

const formatDuration = (seconds) => {
  const m = String(Math.floor(seconds / 60)).padStart(2, '0');
  const s = String(seconds % 60).padStart(2, '0');
  return `${m}:${s}`;
};

const pickRecorderMimeType = () => {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  return candidates.find((type) => window.MediaRecorder.isTypeSupported?.(type)) || '';
};

const blobToBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });

// Encode a browser AudioBuffer into a compact 16 kHz mono PCM WAV blob so speech
// transcription receives a universally valid container across Chrome, Safari, and mobile.
const audioBufferToWav16k = (audioBuffer) => {
  const targetRate = 16000;
  const numChannels = audioBuffer.numberOfChannels || 1;
  const srcLength = audioBuffer.length;
  const srcRate = audioBuffer.sampleRate;

  // Mix down to mono float32
  const mono = new Float32Array(srcLength);
  for (let ch = 0; ch < numChannels; ch += 1) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < srcLength; i += 1) {
      mono[i] += data[i] / numChannels;
    }
  }

  // Linear downsample to 16 kHz
  const outLength = Math.max(1, Math.round((srcLength * targetRate) / srcRate));
  const pcm = new Int16Array(outLength);
  const ratio = srcRate / targetRate;
  for (let i = 0; i < outLength; i += 1) {
    const srcIdx = i * ratio;
    const low = Math.floor(srcIdx);
    const high = Math.min(low + 1, srcLength - 1);
    const frac = srcIdx - low;
    const sample = mono[low] * (1 - frac) + mono[high] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i += 1) {
    view.setInt16(44 + i * 2, pcm[i], true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
};

const normalizeBlobForUpload = async (blob) => {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      try {
        const arr = await blob.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr.slice(0));
        if (decoded && decoded.duration >= 0.25) {
          return audioBufferToWav16k(decoded);
        }
        return null; // Too short to contain real speech
      } finally {
        ctx.close().catch(() => {});
      }
    }
  } catch {
    // Fall back to original MediaRecorder blob if browser cannot decode its own chunk
  }
  return blob;
};

const WebCallModal = ({
  isOpen,
  company,
  customer,
  onClose,
  onCallSaved,
  onInspectTranscript,
}) => {
  const companyId = company?._id || '';
  const customerId = customer?._id || '';

  const [statusMeta, setStatusMeta] = useState(null);
  const [voice, setVoice] = useState('diana');
  const [saveToCrm, setSaveToCrm] = useState(Boolean(customerId));
  const [handsFree, setHandsFree] = useState(true);
  const [stage, setStage] = useState('idle');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [history, setHistory] = useState([]);
  const [typedMessage, setTypedMessage] = useState('');
  const [callSeconds, setCallSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [audioMuted, setAudioMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [lastLatency, setLastLatency] = useState(null);
  const [resultSummary, setResultSummary] = useState(null);

  const historyRef = useRef([]);
  const sessionIdRef = useRef('');
  const voiceRef = useRef(voice);
  const handsFreeRef = useRef(handsFree);
  const isMutedRef = useRef(isMuted);
  const audioMutedRef = useRef(audioMuted);
  const activeRef = useRef(false);
  const busyRef = useRef(false);
  const callSecondsRef = useRef(0);

  const audioElRef = useRef(null);
  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const vadRafRef = useRef(null);
  const speakingStartedRef = useRef(false);
  const lastVoiceMsRef = useRef(0);
  const recordStartedMsRef = useRef(0);
  const discardRecordingRef = useRef(false);
  const transcriptEndRef = useRef(null);
  const endCallRef = useRef(null);
  const startListeningRef = useRef(null);
  const useBrowserSttRef = useRef(false);
  const recognitionRef = useRef(null);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);
  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);
  useEffect(() => {
    voiceRef.current = voice;
  }, [voice]);
  useEffect(() => {
    handsFreeRef.current = handsFree;
  }, [handsFree]);
  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);
  useEffect(() => {
    audioMutedRef.current = audioMuted;
  }, [audioMuted]);
  useEffect(() => {
    callSecondsRef.current = callSeconds;
  }, [callSeconds]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history, stage]);

  const stopPlayback = useCallback(() => {
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
        audioElRef.current.currentTime = 0;
      } catch {
        // Ignore pause errors
      }
      audioElRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
  }, []);

  const stopRecordingLoop = useCallback((discard = true) => {
    discardRecordingRef.current = discard;
    if (vadRafRef.current) {
      cancelAnimationFrame(vadRafRef.current);
      vadRafRef.current = null;
    }
    const recognition = recognitionRef.current;
    if (recognition) {
      recognitionRef.current = null;
      try {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.abort();
      } catch {
        // Ignore abort errors
      }
    }
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors
      }
    }
    setMicLevel(0);
  }, []);

  const releaseMic = useCallback(() => {
    stopRecordingLoop(true);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
  }, [stopRecordingLoop]);

  // Load Groq pipeline readiness metadata once when opened
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    getWebCallStatus()
      .then((data) => {
        if (cancelled) return;
        setStatusMeta(data);
        if (data?.tts_voice) setVoice(data.tts_voice);
      })
      .catch(() => {
        if (!cancelled) setStatusMeta({ configured: false });
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Call duration timer
  useEffect(() => {
    if (!isOpen || ['idle', 'connecting', 'ending', 'ended', 'error'].includes(stage)) {
      return undefined;
    }
    const id = setInterval(() => {
      setCallSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [isOpen, stage]);

  // Full cleanup on unmount
  useEffect(() => {
    return () => {
      activeRef.current = false;
      stopPlayback();
      releaseMic();
    };
  }, [releaseMic, stopPlayback]);

  const speakText = useCallback(
    (text, audioBase64, mimeType) =>
      new Promise((resolve) => {
        if (!activeRef.current || audioMutedRef.current) {
          resolve();
          return;
        }
        setStage('speaking');

        if (audioBase64) {
          try {
            const audio = new Audio(`data:${mimeType || 'audio/wav'};base64,${audioBase64}`);
            audioElRef.current = audio;
            const finish = () => {
              if (audioElRef.current === audio) audioElRef.current = null;
              resolve();
            };
            audio.onended = finish;
            audio.onerror = () => {
              if (audioElRef.current === audio) audioElRef.current = null;
              if (typeof window !== 'undefined' && window.speechSynthesis && text) {
                const utter = new SpeechSynthesisUtterance(text);
                const chosen = pickBestBrowserVoice();
                if (chosen) utter.voice = chosen;
                utter.rate = 0.98;
                utter.pitch = 1.0;
                utter.onend = () => resolve();
                utter.onerror = () => resolve();
                window.speechSynthesis.speak(utter);
              } else {
                resolve();
              }
            };
            audio.play().catch(() => {
              // Autoplay fallback to speechSynthesis
              audioElRef.current = null;
              if (typeof window !== 'undefined' && window.speechSynthesis && text) {
                const utter = new SpeechSynthesisUtterance(text);
                const chosen = pickBestBrowserVoice();
                if (chosen) utter.voice = chosen;
                utter.rate = 0.98;
                utter.pitch = 1.0;
                utter.onend = () => resolve();
                utter.onerror = () => resolve();
                window.speechSynthesis.speak(utter);
              } else {
                resolve();
              }
            });
            return;
          } catch {
            // Fall through to browser speechSynthesis
          }
        }

        if (typeof window !== 'undefined' && window.speechSynthesis && text) {
          const utter = new SpeechSynthesisUtterance(text);
          const chosen = pickBestBrowserVoice();
          if (chosen) utter.voice = chosen;
          utter.rate = 0.98;
          utter.pitch = 1.0;
          utter.onend = () => resolve();
          utter.onerror = () => resolve();
          window.speechSynthesis.speak(utter);
          return;
        }
        resolve();
      }),
    []
  );

  const ensureMicReady = useCallback(async () => {
    if (streamRef.current && audioCtxRef.current && analyserRef.current) {
      if (audioCtxRef.current.state === 'suspended') {
        await audioCtxRef.current.resume().catch(() => {});
      }
      return true;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder === 'undefined') {
      setNotice('Microphone recording is unavailable in this browser. You can still type below.');
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.25;
      source.connect(analyser);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      return true;
    } catch {
      setNotice('Microphone access blocked. You can still test the full LLM + TTS loop by typing.');
      return false;
    }
  }, []);

  const submitTurn = useCallback(
    async ({ blob = null, text = '' }) => {
      if (!activeRef.current || busyRef.current || !companyId) return;
      busyRef.current = true;
      stopPlayback();
      setError('');

      try {
        setStage(blob ? 'transcribing' : 'thinking');
        const payload = {
          company_id: companyId,
          customer_id: customerId || undefined,
          session_id: sessionIdRef.current || undefined,
          voice: voiceRef.current,
          history: historyRef.current,
        };

        if (blob) {
          const uploadBlob = await normalizeBlobForUpload(blob);
          if (!uploadBlob) {
            busyRef.current = false;
            if (activeRef.current && handsFreeRef.current && !isMutedRef.current) {
              startListeningRef.current?.();
            } else {
              setStage('listening');
            }
            return;
          }
          payload.audio_base64 = await blobToBase64(uploadBlob);
          payload.mime_type = uploadBlob.type || 'audio/wav';
          payload.filename = uploadBlob.type?.includes('wav')
            ? 'turn.wav'
            : uploadBlob.type?.includes('mp4')
            ? 'turn.mp4'
            : uploadBlob.type?.includes('ogg')
            ? 'turn.ogg'
            : 'turn.webm';
        } else {
          payload.user_text = text;
        }

        const res = await sendWebCallTurn(payload);
        if (!activeRef.current) return;

        if (res.latency_ms) setLastLatency(res.latency_ms);

        if (res.heard_nothing) {
          busyRef.current = false;
          if (activeRef.current && handsFreeRef.current && !isMutedRef.current) {
            startListeningRef.current?.();
          } else {
            setStage('listening');
          }
          return;
        }

        const nextHistory = [
          ...historyRef.current,
          { role: 'user', content: res.user_text },
          { role: 'assistant', content: res.reply },
        ];
        historyRef.current = nextHistory;
        setHistory(nextHistory);

        if (res.tts_source === 'browser_fallback' && res.tts_error) {
          setNotice('Using standard browser voice.');
        }

        await speakText(res.reply, res.audio_base64, res.mime_type);
        busyRef.current = false;

        if (!activeRef.current) return;

        if (res.end_call_suggested) {
          setNotice(
            res.opt_out_detected
              ? 'Opt-out detected. Ending call and flagging contact.'
              : 'Conversation wrapped up. Saving call summary…'
          );
          await endCallRef.current?.();
          return;
        }

        if (handsFreeRef.current && !isMutedRef.current) {
          startListeningRef.current?.();
        } else {
          setStage('listening');
        }
      } catch (err) {
        busyRef.current = false;
        const status = err.response?.status;
        const msg = err.response?.data?.detail || err.message || 'Voice turn failed.';
        const SpeechRec =
          typeof window !== 'undefined' &&
          (window.SpeechRecognition || window.webkitSpeechRecognition);

        // If server-side STT is org-disabled (503) and browser supports SpeechRecognition,
        // automatically switch to built-in live listening so the call keeps working seamlessly.
        if (
          blob &&
          status === 503 &&
          SpeechRec &&
          !useBrowserSttRef.current &&
          /speech transcription/i.test(msg)
        ) {
          useBrowserSttRef.current = true;
          setError('');
          setNotice('Switched to live browser listening. Please repeat your sentence.');
          if (activeRef.current && !isMutedRef.current) {
            startListeningRef.current?.();
          } else {
            setStage('listening');
          }
          return;
        }

        setError(msg);
        if (text && !blob) setTypedMessage(text);
        if (activeRef.current) setStage('listening');
      }
    },
    [companyId, customerId, speakText, stopPlayback]
  );

  const startListening = useCallback(async () => {
    if (!activeRef.current || busyRef.current || isMutedRef.current) {
      if (activeRef.current && !busyRef.current) setStage('listening');
      return;
    }

    const SpeechRec =
      typeof window !== 'undefined' &&
      (window.SpeechRecognition || window.webkitSpeechRecognition);

    if (useBrowserSttRef.current && SpeechRec) {
      stopRecordingLoop(true);
      try {
        const rec = new SpeechRec();
        rec.lang = 'en-US';
        rec.continuous = false;
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        let gotResult = false;
        recognitionRef.current = rec;
        setStage('listening');

        rec.onresult = (ev) => {
          const transcript = ev.results?.[0]?.[0]?.transcript?.trim() || '';
          if (transcript) {
            gotResult = true;
            recognitionRef.current = null;
            submitTurn({ text: transcript });
          }
        };
        rec.onspeechstart = () => {
          if (activeRef.current) setStage('recording');
        };
        rec.onerror = (ev) => {
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
            setNotice('Browser speech access blocked. You can still type your reply below.');
          }
        };
        rec.onend = () => {
          if (recognitionRef.current === rec) recognitionRef.current = null;
          if (!gotResult && activeRef.current && !busyRef.current && !isMutedRef.current && handsFreeRef.current) {
            setTimeout(() => {
              if (activeRef.current && !busyRef.current && !isMutedRef.current) {
                startListeningRef.current?.();
              }
            }, 180);
          }
        };
        rec.start();
        return;
      } catch {
        useBrowserSttRef.current = false;
      }
    }

    const ok = await ensureMicReady();
    if (!ok || !activeRef.current || busyRef.current || isMutedRef.current) {
      if (activeRef.current && !busyRef.current) setStage('listening');
      return;
    }

    stopRecordingLoop(true);
    const mimeType = pickRecorderMimeType();
    let recorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(streamRef.current, { mimeType })
        : new MediaRecorder(streamRef.current);
    } catch {
      recorder = new MediaRecorder(streamRef.current);
    }

    chunksRef.current = [];
    discardRecordingRef.current = false;
    speakingStartedRef.current = false;
    recordStartedMsRef.current = performance.now();
    lastVoiceMsRef.current = recordStartedMsRef.current;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
    };

    recorder.onstop = () => {
      setMicLevel(0);
      if (vadRafRef.current) {
        cancelAnimationFrame(vadRafRef.current);
        vadRafRef.current = null;
      }
      const shouldDiscard = discardRecordingRef.current;
      const recordedChunks = chunksRef.current;
      chunksRef.current = [];
      if (shouldDiscard || !activeRef.current || recordedChunks.length === 0) return;

      const blob = new Blob(recordedChunks, {
        type: recorder.mimeType || mimeType || 'audio/webm',
      });
      if (blob.size < 2400) {
        if (handsFreeRef.current && !isMutedRef.current && activeRef.current) {
          startListeningRef.current?.();
        } else {
          setStage('listening');
        }
        return;
      }
      submitTurn({ blob });
    };

    recorderRef.current = recorder;
    recorder.start(); // Single intact container prevents corrupt WebM/MP4 headers.
    setStage('listening');

    const analyser = analyserRef.current;
    const data = new Uint8Array(analyser.fftSize);
    const SPEECH_THRESHOLD = 0.035;
    const SILENCE_HANG_MS = 1000;
    const MAX_TURN_MS = 22000;

    const monitor = () => {
      if (!activeRef.current || recorderRef.current !== recorder || recorder.state !== 'recording') {
        return;
      }
      analyser.getByteTimeDomainData(data);
      let sumSq = 0;
      for (let i = 0; i < data.length; i += 1) {
        const v = (data[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / data.length);
      setMicLevel(Math.min(1, rms * 8));

      const now = performance.now();
      if (rms >= SPEECH_THRESHOLD) {
        lastVoiceMsRef.current = now;
        if (!speakingStartedRef.current) {
          speakingStartedRef.current = true;
          setStage('recording');
        }
      }

      if (handsFreeRef.current) {
        if (speakingStartedRef.current && now - lastVoiceMsRef.current >= SILENCE_HANG_MS) {
          discardRecordingRef.current = false;
          recorder.stop();
          return;
        }
        if (now - recordStartedMsRef.current >= MAX_TURN_MS) {
          discardRecordingRef.current = !speakingStartedRef.current;
          recorder.stop();
          return;
        }
      }

      vadRafRef.current = requestAnimationFrame(monitor);
    };

    vadRafRef.current = requestAnimationFrame(monitor);
  }, [ensureMicReady, stopRecordingLoop, submitTurn]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  const handleEndCall = useCallback(async () => {
    if (stage === 'ending' || stage === 'ended') return;
    activeRef.current = false;
    busyRef.current = false;
    stopPlayback();
    releaseMic();

    const currentHistory = historyRef.current;
    if (currentHistory.length === 0) {
      setStage('idle');
      onClose?.();
      return;
    }

    setStage('ending');
    try {
      const res = await completeWebCall({
        company_id: companyId,
        customer_id: customerId || undefined,
        session_id: sessionIdRef.current || undefined,
        duration_seconds: callSecondsRef.current,
        save_to_crm: Boolean(customerId && saveToCrm),
        history: currentHistory,
      });
      setResultSummary(res);
      setStage('ended');
      if (res?.saved && onCallSaved) {
        onCallSaved(res);
      }
    } catch (err) {
      setError(err.response?.data?.detail || 'Could not finalize web call.');
      setStage('ended');
    }
  }, [companyId, customerId, onCallSaved, onClose, releaseMic, saveToCrm, stage, stopPlayback]);

  useEffect(() => {
    endCallRef.current = handleEndCall;
  }, [handleEndCall]);

  const handleStartCall = async () => {
    if (!company?._id) {
      setError('Select a workspace before starting a web call.');
      return;
    }
    setError('');
    setNotice('');
    setResultSummary(null);
    setHistory([]);
    historyRef.current = [];
    setCallSeconds(0);
    setLastLatency(null);
    setStage('connecting');
    activeRef.current = true;
    busyRef.current = false;

    try {
      await ensureMicReady();
      const res = await startWebCall({
        company_id: company._id,
        customer_id: customer?._id || undefined,
        voice: voiceRef.current,
      });
      if (!activeRef.current) return;

      setSessionId(res.session_id);
      sessionIdRef.current = res.session_id;
      if (res.latency_ms) setLastLatency(res.latency_ms);
      if (res.tts_source === 'browser_fallback' && res.tts_error) {
        setNotice('Using standard browser voice.');
      }

      const greeting = [{ role: 'assistant', content: res.first_message }];
      historyRef.current = greeting;
      setHistory(greeting);

      await speakText(res.first_message, res.audio_base64, res.mime_type);
      if (!activeRef.current) return;

      if (handsFreeRef.current && !isMutedRef.current) {
        startListeningRef.current?.();
      } else {
        setStage('listening');
      }
    } catch (err) {
      activeRef.current = false;
      releaseMic();
      setError(err.response?.data?.detail || err.message || 'Could not start web call.');
      setStage('error');
    }
  };

  const handleSendRecordedNow = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state === 'recording') {
      discardRecordingRef.current = false;
      recorder.stop();
    } else if (!busyRef.current && activeRef.current) {
      startListening();
    }
  };

  const handleInterrupt = () => {
    stopPlayback();
    if (activeRef.current && !busyRef.current && !isMutedRef.current) {
      startListening();
    }
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    isMutedRef.current = next;
    if (next) {
      stopRecordingLoop(true);
      if (activeRef.current && !busyRef.current) setStage('listening');
    } else if (activeRef.current && !busyRef.current && stage === 'listening') {
      startListening();
    }
  };

  const handleSendTyped = (e) => {
    e.preventDefault();
    const clean = typedMessage.trim();
    if (!clean || !activeRef.current || busyRef.current) return;
    stopRecordingLoop(true);
    setTypedMessage('');
    submitTurn({ text: clean });
  };

  const handleClose = () => {
    activeRef.current = false;
    busyRef.current = false;
    stopPlayback();
    releaseMic();
    onClose?.();
  };

  if (!isOpen) return null;

  const meta = STAGE_META[stage] || STAGE_META.idle;
  const inCall = ['connecting', 'speaking', 'listening', 'recording', 'transcribing', 'thinking'].includes(stage);
  const voiceList = statusMeta?.available_voices?.length ? statusMeta.available_voices : DEFAULT_VOICES;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-black/55 backdrop-blur-xs animate-fade-in"
      onClick={inCall ? undefined : handleClose}
    >
      <div
        className="v-surface-elevated rounded-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden border v-border shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 sm:px-5 sm:py-4 border-b v-border bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white flex items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center shrink-0">
              <Radio className={`w-5 h-5 text-cyan-300 ${inCall ? 'animate-pulse' : ''}`} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-display text-sm sm:text-base font-semibold truncate">
                  {customer ? `Web Call · ${customer.name}` : `Web Voice Call · ${company?.name || 'Workspace'}`}
                </h3>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${meta.tone}`}>
                  {meta.label}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 truncate mt-0.5">
                {inCall ? formatDuration(callSeconds) + ' · ' : ''}
                Live Voice Call
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={inCall ? handleEndCall : handleClose}
            aria-label="Close web call"
            className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-3.5 sm:p-5 space-y-3 sm:space-y-4">
          {statusMeta && !statusMeta.configured && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-600 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Voice calling is not configured yet</p>
                <p className="mt-0.5 opacity-90">
                  Contact your workspace administrator to enable live voice responses.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="break-words">{error}</span>
              </div>
              <button type="button" onClick={() => setError('')} className="p-1 hover:bg-rose-500/10 rounded-lg">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {notice && (
            <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-cyan-600 text-[11px] flex items-center justify-between gap-2">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice('')} className="p-0.5 hover:bg-cyan-500/10 rounded">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Pre-call setup */}
          {stage === 'idle' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl v-surface-muted space-y-3">
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold v-text-muted uppercase tracking-wider mb-1.5">
                      Voice
                    </label>
                    <select
                      value={voice}
                      onChange={(e) => setVoice(e.target.value)}
                      className="w-full h-9 px-3 rounded-xl v-input text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/25 capitalize"
                    >
                      {voiceList.map((v) => (
                        <option key={v} value={v}>
                          {VOICE_LABELS[v] || (v.charAt(0).toUpperCase() + v.slice(1))}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col justify-end">
                    <label className="flex items-center gap-2 text-xs v-text-secondary cursor-pointer select-none h-9 px-3 rounded-xl v-surface border v-border">
                      <input
                        type="checkbox"
                        checked={handsFree}
                        onChange={(e) => setHandsFree(e.target.checked)}
                        className="rounded accent-blue-600"
                      />
                      <span>Auto-detect silence (hands-free)</span>
                    </label>
                  </div>
                </div>

                {customer?._id && (
                  <label className="flex items-center gap-2 text-xs v-text-secondary cursor-pointer select-none pt-1">
                    <input
                      type="checkbox"
                      checked={saveToCrm}
                      onChange={(e) => setSaveToCrm(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                    <span>Save call &amp; analyze <strong>{customer.name}</strong></span>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-center">
                {[
                  ['Voice Input', 'Automatic'],
                  ['Assistant', 'Live AI'],
                  ['Voice Output', voice.charAt(0).toUpperCase() + voice.slice(1)],
                ].map(([label, value]) => (
                  <div key={label} className="p-2.5 rounded-xl v-surface border v-border">
                    <p className="text-[10px] font-semibold uppercase tracking-wider v-text-muted">
                      {label}
                    </p>
                    <p className="text-[11px] font-medium v-text-primary truncate mt-1">
                      {value}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live waveform & turn controls */}
          {inCall && (
            <div className="p-4 rounded-xl v-surface-muted border v-border space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex items-end gap-1 h-8 px-3 py-1.5 rounded-xl bg-slate-950/85 border border-white/10">
                    {[0.4, 0.8, 1, 0.7, 0.5].map((scale, i) => {
                      const heightPx =
                        stage === 'speaking'
                          ? 10 + ((i % 2 === 0 ? 12 : 6))
                          : stage === 'recording' || stage === 'listening'
                          ? Math.max(4, Math.round(micLevel * 22 * scale))
                          : 5;
                      return (
                        <span
                          key={i}
                          className={`w-1 rounded-full transition-all duration-100 ${
                            stage === 'speaking'
                              ? 'bg-cyan-400 animate-pulse'
                              : stage === 'recording'
                              ? 'bg-emerald-400'
                              : stage === 'transcribing' || stage === 'thinking'
                              ? 'bg-indigo-400 animate-pulse'
                              : 'bg-slate-500/70'
                          }`}
                          style={{ height: `${heightPx}px` }}
                        />
                      );
                    })}
                  </div>
                  <div>
                    <p className="text-xs font-semibold v-text-primary">{meta.label}</p>
                    <p className="text-[11px] v-text-muted">
                      {stage === 'speaking'
                        ? 'Click Interrupt to speak over the AI.'
                        : stage === 'listening' && handsFree
                        ? 'Speak naturally — pauses auto-send your reply.'
                        : stage === 'recording'
                        ? 'Recording… pause to send or press Send Turn.'
                        : stage === 'transcribing'
                        ? 'Transcribing speech…'
                        : stage === 'thinking'
                        ? 'Preparing reply…'
                        : 'Connecting call…'}
                    </p>
                  </div>
                </div>

                {lastLatency && lastLatency.total > 0 && (
                  <div className="hidden sm:flex items-center gap-1.5 text-[10px] font-mono v-text-muted px-2.5 py-1 rounded-lg v-surface border v-border tabular-nums shrink-0">
                    <Activity className="w-3 h-3 text-cyan-500" />
                    <span>{lastLatency.total}ms</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {stage === 'speaking' ? (
                  <button
                    type="button"
                    onClick={handleInterrupt}
                    className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-600 border border-amber-500/30 hover:bg-amber-500/25 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Interrupt
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSendRecordedNow}
                    disabled={['connecting', 'transcribing', 'thinking'].includes(stage) || isMuted}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500/15 text-emerald-600 border border-emerald-500/30 hover:bg-emerald-500/25 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    {stage === 'recording' ? 'Send Turn Now' : 'Speak Now'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleToggleMute}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
                    isMuted
                      ? 'bg-amber-500/15 text-amber-600 border-amber-500/30'
                      : 'v-surface v-text-secondary v-border hover:text-blue-500'
                  }`}
                >
                  {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  {isMuted ? 'Mic Muted' : 'Mic On'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = !audioMuted;
                    setAudioMuted(next);
                    if (next) stopPlayback();
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
                    audioMuted
                      ? 'bg-rose-500/12 text-rose-500 border-rose-500/25'
                      : 'v-surface v-text-secondary v-border hover:text-blue-500'
                  }`}
                >
                  {audioMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  {audioMuted ? 'Speaker Off' : 'Speaker On'}
                </button>
              </div>
            </div>
          )}

          {/* Live Transcript */}
          {history.length > 0 && (
            <div className="space-y-2 max-h-40 sm:max-h-60 overflow-y-auto custom-scrollbar pr-1">
              {history.map((msg, idx) => {
                const isAi = msg.role === 'assistant';
                return (
                  <div
                    key={idx}
                    className={`flex ${isAi ? 'justify-start' : 'justify-end'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                        isAi
                          ? 'v-surface border v-border v-text-primary rounded-tl-sm'
                          : 'bg-blue-600 text-white rounded-tr-sm'
                      }`}
                    >
                      <span
                        className={`block text-[10px] font-semibold uppercase tracking-wider mb-0.5 ${
                          isAi ? 'text-cyan-500' : 'text-blue-100'
                        }`}
                      >
                        {isAi ? 'AI Agent' : customer?.name || 'You'}
                      </span>
                      {msg.content}
                    </div>
                  </div>
                );
              })}
              <div ref={transcriptEndRef} />
            </div>
          )}

          {/* Text fallback input during call */}
          {inCall && (
            <form onSubmit={handleSendTyped} className="flex items-center gap-2">
              <input
                type="text"
                value={typedMessage}
                onChange={(e) => setTypedMessage(e.target.value)}
                disabled={['connecting', 'transcribing', 'thinking'].includes(stage)}
                placeholder="Or type what the customer says and press Enter…"
                className="flex-1 h-9 px-3.5 rounded-xl v-input text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/25 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!typedMessage.trim() || ['connecting', 'transcribing', 'thinking'].includes(stage)}
                className="h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          )}

          {/* Completion Summary */}
          {stage === 'ended' && resultSummary && (
            <div className="p-4 rounded-xl bg-indigo-500/8 border border-indigo-500/20 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-semibold text-indigo-500 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4" />
                  {resultSummary.saved
                    ? 'Call saved & analyzed'
                    : 'Preview evaluation complete'}
                </span>
                {resultSummary.evaluation?.status_outcome && (
                  <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 border border-emerald-500/25">
                    {resultSummary.evaluation.status_outcome}
                  </span>
                )}
              </div>

              {resultSummary.evaluation && (
                <div className="space-y-1.5 text-xs v-text-secondary">
                  <p className="flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                    <span>
                      Sentiment:{' '}
                      <strong className="v-text-primary">
                        {resultSummary.evaluation.tone_label || resultSummary.evaluation.sentiment}
                      </strong>
                    </span>
                    {resultSummary.evaluation.confidence_score != null && (
                      <span>
                        Evidence score:{' '}
                        <strong className="v-text-primary">
                          {Math.round(resultSummary.evaluation.confidence_score * 100)}%
                        </strong>
                      </span>
                    )}
                  </p>
                  {resultSummary.evaluation.reasoning && (
                    <p className="leading-relaxed">{resultSummary.evaluation.reasoning}</p>
                  )}
                </div>
              )}

              {resultSummary.saved && customer && onInspectTranscript && (
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    onInspectTranscript(customer);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-500 hover:underline pt-1"
                >
                  Open in Call Logs
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-t v-border v-surface-muted flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] v-text-muted flex items-center gap-1.5">
            {stage === 'ending' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                <span>Saving &amp; analyzing call…</span>
              </>
            ) : stage === 'ended' ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                <span>{formatDuration(callSeconds)} call completed</span>
              </>
            ) : (
              <span>Browser voice session</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {stage === 'idle' || stage === 'error' || stage === 'ended' ? (
              <>
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-3.5 py-2 rounded-xl v-input text-xs font-semibold v-text-secondary"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleStartCall}
                  disabled={statusMeta && !statusMeta.configured}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 via-cyan-600 to-teal-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm hover:shadow-md transition-all disabled:opacity-50"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  {stage === 'ended' ? 'Call Again' : 'Start Web Call'}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleEndCall}
                disabled={stage === 'ending'}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm disabled:opacity-60"
              >
                {stage === 'ending' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PhoneOff className="w-3.5 h-3.5" />
                )}
                {stage === 'ending' ? 'Finishing…' : 'End Call'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default WebCallModal;
