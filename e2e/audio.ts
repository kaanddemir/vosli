import type { Page } from '@playwright/test';

/** How a recording behaves: plays briefly, keeps playing, errors, never starts, or needs a tap as autoplay rules can. */
type Mode = 'end' | 'long' | 'fail' | 'hang' | 'block';
interface Fake { plays: string[]; pauses: number; released: number; mode: Mode }

/** Stands in for the browser's audio, so playback is the same on every run and machine. For addInitScript. */
export function fakeAudio(): void {
  const fake: Fake = { plays: [], pauses: 0, released: 0, mode: 'end' };
  class FakeAudio extends EventTarget {
    src = '';
    currentTime = 0;
    preload = '';
    play(): Promise<void> {
      const src = this.src;
      fake.plays.push(src);
      if (fake.mode === 'block') return Promise.reject(new DOMException('needs a tap', 'NotAllowedError'));
      if (fake.mode === 'hang') return new Promise(() => {});
      if (fake.mode === 'fail') {
        setTimeout(() => this.dispatchEvent(new Event('error')), 20);
        return Promise.resolve();
      }
      setTimeout(() => this.src === src && this.dispatchEvent(new Event('playing')), 20);
      if (fake.mode === 'end') setTimeout(() => this.src === src && this.dispatchEvent(new Event('ended')), 300);
      return Promise.resolve();
    }
    pause() {
      fake.pauses++;
    }
    load() {}
    canPlayType() {
      return '';
    }
    removeAttribute(name: string) {
      if (name !== 'src') return;
      if (this.src) fake.released++;
      this.src = '';
    }
  }
  Object.assign(window, { __audio: fake, Audio: FakeAudio });
}

/** What the app asked of the audio so far. */
export const audio = (page: Page): Promise<Fake> => page.evaluate(() => (window as unknown as { __audio: Fake }).__audio);
export const setAudioMode = (page: Page, mode: Mode): Promise<void> => page.evaluate((value) => void ((window as unknown as { __audio: Fake }).__audio.mode = value), mode);
