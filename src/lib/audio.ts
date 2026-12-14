import { duck } from "./sound";
import { speak } from "./speech";

export { stopAudio } from "./speech";

let playing = 0;

/** Play a recording, falling back to the device voice. Resolves when playback ends. */
export async function play(
  url: string | null | undefined,
  text: string,
  accent: "uk" | "us" = "uk",
  rate = 1,
) {
  playing++;
  duck(true);
  try {
    return await speak(url, text, accent, rate);
  } finally {
    // Overlapping clicks settle out of order; only the last one restores the ambience.
    if (--playing === 0) duck(false);
  }
}
