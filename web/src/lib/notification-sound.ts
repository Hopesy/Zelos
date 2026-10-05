let context: AudioContext | undefined;
const tones: Record<string, { notes: number[]; length: number }> = {
  lively: { notes:[660,880,1100], length:0.12 },
  sunny: { notes:[523.25,659.25,783.99], length:0.18 },
  calm: { notes:[392,523.25], length:0.26 },
};
export async function playNotificationSound(value: string) {
  const tone = tones[value];
  if (!tone || !window.AudioContext) return;
  try {
    context ||= new AudioContext();
    if (context.state === 'suspended') await context.resume();
    const now = context.currentTime;
    tone.notes.forEach((frequency,index) => {
      const start = now + index * tone.length, oscillator = context!.createOscillator(), gain = context!.createGain();
      oscillator.type = 'sine'; oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, start); gain.gain.linearRampToValueAtTime(0.09, start + 0.015); gain.gain.exponentialRampToValueAtTime(0.001, start + tone.length * 1.8);
      oscillator.connect(gain); gain.connect(context!.destination); oscillator.start(start); oscillator.stop(start + tone.length * 2);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    });
  } catch { /* Autoplay restrictions must never hide the notification itself. */ }
}
