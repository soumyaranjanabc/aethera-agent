export interface WakeWordMatch {
  matched: boolean;
  command: string;
  matchedToken?: string;
  distance?: number;
}

const TARGET = "aethera";
const KNOWN_VARIANTS = new Set(["aethera", "ethera", "aethra", "aether", "athera", "athira", "ethra"]);

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
}

/**
 * Matches the wake word "Aethera" (plus common phonetic variants like Ethera / Aethra)
 * at the start of a transcript, returning the trailing command.
 */
export function matchWakeWord(transcript: string, maxDistance = 2): WakeWordMatch {
  const trimmed = transcript.trim();
  if (!trimmed) return { matched: false, command: "" };

  const words = trimmed.split(/\s+/);
  const rawFirst = words[0].replace(/^[^a-zA-Z]+|[^a-zA-Z,:;!?]+$/g, "");
  const normFirst = rawFirst.toLowerCase();

  if (!normFirst) return { matched: false, command: trimmed };

  const dist = levenshtein(normFirst, TARGET);
  const matched = KNOWN_VARIANTS.has(normFirst) || (normFirst.length >= 4 && dist <= maxDistance);
  if (!matched) {
    return { matched: false, command: trimmed };
  }

  const command = words.slice(1).join(" ").replace(/^[,:;\s-]+/, "").trim();
  return { matched: true, command, matchedToken: rawFirst, distance: dist };
}
