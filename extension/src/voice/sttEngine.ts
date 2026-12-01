/**
 * On-device Speech-to-Text interface.
 * Privacy guarantee:
 * - Primary engine expects local Whisper-tiny ONNX weights bundled inside the extension.
 * - Chrome's Web Speech API (webkitSpeechRecognition) can stream audio to remote servers by default;
 *   it is NEVER used automatically and is gated behind an explicit opt-in toggle (OFF by default).
 */

export type SttProviderMode = "on-device-whisper" | "web-speech-nonprivate";

export interface SttResult {
  ok: boolean;
  transcript?: string;
  provider: SttProviderMode;
  needsMicPermission?: boolean;
  error?: string;
}

/** Requests microphone access once in a normal tab so Chrome persists permission for the side panel. */
export async function requestMicPermission(): Promise<{ ok: boolean; error?: string }> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return { ok: false, error: "navigator.mediaDevices.getUserMedia is unavailable" };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export const WHISPER_MODEL_ASSET = "models/whisper_tiny_encoder.onnx";

/** Linearly resamples mono Float32 PCM audio to 16 kHz for Whisper-tiny. */
export function resampleTo16k(samples: Float32Array, sourceRate: number): Float32Array {
  if (sourceRate <= 0 || samples.length === 0) return new Float32Array(0);
  if (sourceRate === 16000) return samples;
  const ratio = sourceRate / 16000;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = samples[Math.min(idx, samples.length - 1)];
    const s1 = samples[Math.min(idx + 1, samples.length - 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

export async function isOnDeviceWhisperAvailable(): Promise<boolean> {
  if (typeof chrome === "undefined" || !chrome.runtime?.getURL) return false;
  try {
    const res = await fetch(chrome.runtime.getURL(WHISPER_MODEL_ASSET), { method: "HEAD" });
    return res.ok;
  } catch {
    return false;
  }
}

export function isWebSpeechAvailable(): boolean {
  const w = globalThis as Record<string, unknown>;
  return typeof w.SpeechRecognition === "function" || typeof w.webkitSpeechRecognition === "function";
}

export async function transcribeOnce(allowNonPrivateWebSpeech: boolean): Promise<SttResult> {
  const whisperReady = await isOnDeviceWhisperAvailable();
  if (whisperReady) {
    return {
      ok: false,
      provider: "on-device-whisper",
      error: "Whisper-tiny ONNX weights detected; wire AudioWorklet PCM buffer into offscreen Whisper decoder.",
    };
  }

  if (!allowNonPrivateWebSpeech) {
    return {
      ok: false,
      provider: "on-device-whisper",
      error:
        "On-device Whisper-tiny ONNX weights are not installed (models/whisper_tiny_encoder.onnx). Refusing cloud Speech API unless non-private fallback is explicitly enabled.",
    };
  }

  const w = globalThis as Record<string, any>;
  const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!SR) {
    return {
      ok: false,
      provider: "web-speech-nonprivate",
      error: "Browser SpeechRecognition API unavailable.",
    };
  }

  return new Promise<SttResult>((resolve) => {
    const rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let settled = false;

    rec.onresult = (ev: any) => {
      settled = true;
      const text = ev?.results?.[0]?.[0]?.transcript ?? "";
      resolve({ ok: Boolean(text), transcript: text, provider: "web-speech-nonprivate", error: text ? undefined : "Empty transcript" });
    };
    rec.onerror = (ev: any) => {
      if (!settled) {
        settled = true;
        const code = String(ev?.error ?? "unknown");
        const needsMicPermission = code === "not-allowed" || code === "service-not-allowed";
        resolve({
          ok: false,
          provider: "web-speech-nonprivate",
          needsMicPermission,
          error: needsMicPermission
            ? "Microphone permission blocked in side panel. Click 'Grant mic access' to approve it in a tab once."
            : `Speech error: ${code}`,
        });
      }
    };
    rec.onend = () => {
      if (!settled) {
        settled = true;
        resolve({ ok: false, provider: "web-speech-nonprivate", error: "No speech detected" });
      }
    };
    try {
      rec.start();
    } catch (e) {
      resolve({ ok: false, provider: "web-speech-nonprivate", error: (e as Error).message });
    }
  });
}
