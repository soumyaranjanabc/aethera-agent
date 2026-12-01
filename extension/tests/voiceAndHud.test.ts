import { describe, it, expect } from "vitest";
import { matchWakeWord } from "../src/voice/wakeWord";
import { resampleTo16k, transcribeOnce } from "../src/voice/sttEngine";
import { selectLocalVoice } from "../src/voice/ttsEngine";

describe("Phase 9 voice module", () => {
  it("matches Aethera and fuzzy variants (Ethera, Aethra) and extracts command", () => {
    expect(matchWakeWord("Aethera open telemetry")).toEqual({
      matched: true,
      command: "open telemetry",
      matchedToken: "Aethera",
      distance: 0,
    });
    expect(matchWakeWord("Ethera, search for bus").matched).toBe(true);
    expect(matchWakeWord("Aethra click operators").matched).toBe(true);
    expect(matchWakeWord("Aethra click operators").command).toBe("click operators");
    expect(matchWakeWord("open telemetry without wake").matched).toBe(false);
  });

  it("resamples audio to 16 kHz cleanly", () => {
    const src = new Float32Array(48000).fill(0.25);
    const dst = resampleTo16k(src, 48000);
    expect(dst.length).toBe(16000);
    expect(dst[0]).toBeCloseTo(0.25, 5);
  });

  it("fails closed when Whisper ONNX weights are absent and non-private fallback is OFF", async () => {
    const res = await transcribeOnce(false);
    expect(res.ok).toBe(false);
    expect(res.provider).toBe("on-device-whisper");
    expect(res.error).toContain("Refusing cloud Speech API");
  });

  it("selectLocalVoice never picks remote network voices", () => {
    const remoteOnly = [{ name: "Cloud Voice", lang: "en-US", localService: false }] as unknown as SpeechSynthesisVoice[];
    expect(selectLocalVoice(remoteOnly)).toBeNull();

    const mixed = [
      { name: "Cloud Voice", lang: "en-US", localService: false },
      { name: "Mac Samantha", lang: "en-US", localService: true },
    ] as unknown as SpeechSynthesisVoice[];
    expect(selectLocalVoice(mixed)?.name).toBe("Mac Samantha");
  });
});
