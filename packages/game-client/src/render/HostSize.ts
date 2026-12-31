/**
 * The room that the page gives to the canvas. The page says when it changes. Asked in every
 * frame, it would have to work out its layout each time, because the HUD on top never stops changing.
 */
export class HostSize {
  width = 0;
  height = 0;
  readonly #observer: ResizeObserver;

  constructor(host: HTMLElement) {
    const measure = () => {
      this.width = host.clientWidth;
      this.height = host.clientHeight;
    };
    measure();
    this.#observer = new ResizeObserver(measure);
    this.#observer.observe(host);
  }

  dispose(): void {
    this.#observer.disconnect();
  }
}
