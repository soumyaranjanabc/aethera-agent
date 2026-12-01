/**
 * Local-only Text-to-Speech.
 * Filters speechSynthesis voices to localService === true so text never leaves the device.
 */
export function selectLocalVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const local = voices.filter((v) => v.localService);
  if (local.length === 0) return null;
  return local.find((v) => v.lang.toLowerCase().startsWith("en")) ?? local[0];
}

export function speakLocal(text: string): boolean {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
  const synth = window.speechSynthesis;
  const voice = selectLocalVoice(synth.getVoices());
  if (!voice) return false; // Fail closed on privacy: do not send text to remote TTS voices
  synth.cancel();
  const utter = new SpeechSynthesisUtterance(text.slice(0, 240));
  utter.voice = voice;
  utter.rate = 1.05;
  synth.speak(utter);
  return true;
}
