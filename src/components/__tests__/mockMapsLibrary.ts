import { vi } from 'vitest';

export const mockOpenPopup = vi.fn();
export const mockClosePopup = vi.fn();
export const mockPopupOptions = vi.fn();

class MockInfoWindow extends EventTarget {
  private readonly content: HTMLElement;

  constructor({ content }: { content: HTMLElement }) {
    super();
    this.content = content;
    content.dataset.testid = 'info-window';
  }

  addListener(event: string, listener: EventListener) {
    this.addEventListener(event, listener);
    return { remove: () => this.removeEventListener(event, listener) };
  }

  setOptions = mockPopupOptions;

  open(options: { map: unknown; shouldFocus?: boolean }) {
    mockOpenPopup(options);
    (document.querySelector('.gm-style') ?? document.body).append(this.content);
    this.dispatchEvent(new Event('visible'));
  }

  close() {
    mockClosePopup();
    this.content.remove();
  }
}

export const mockMapsLibrary = { InfoWindow: MockInfoWindow };
