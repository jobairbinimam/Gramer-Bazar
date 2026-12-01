import { PixelEventLog, PixelSettings } from '../types';

declare global {
  interface Window {
    fbq?: ((...args: unknown[]) => void) & {
      callMethod?: (...args: unknown[]) => void;
      queue?: unknown[];
      loaded?: boolean;
      version?: string;
      push?: (...args: unknown[]) => void;
    };
    _fbq?: unknown;
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    ttq?: {
      track?: (event: string, payload?: Record<string, unknown>) => void;
      page?: () => void;
    };
  }
}

const META_PIXEL_REGEX = /^[0-9]{5,24}$/;
const GA_ID_REGEX = /^(G|AW|GT)-[A-Z0-9]{4,20}$/i;
const TIKTOK_ID_REGEX = /^[A-Z0-9]{6,32}$/i;

let initializedMetaId = '';
let initializedGaId = '';

export function isValidMetaPixelId(id: string): boolean {
  return META_PIXEL_REGEX.test(id.trim());
}

export function isValidGaId(id: string): boolean {
  return GA_ID_REGEX.test(id.trim());
}

export function isValidTiktokId(id: string): boolean {
  return TIKTOK_ID_REGEX.test(id.trim());
}

export function initializePixels(settings: PixelSettings): void {
  if (typeof window === 'undefined') return;

  // Meta (Facebook) Pixel
  const metaId = settings.metaPixelId.trim();
  if (settings.metaPixelEnabled && isValidMetaPixelId(metaId)) {
    if (!window.fbq) {
      const fbqFn = function (...args: unknown[]) {
        if (fbqFn.callMethod) {
          fbqFn.callMethod(...args);
        } else {
          fbqFn.queue?.push(args);
        }
      } as NonNullable<Window['fbq']>;
      fbqFn.queue = [];
      fbqFn.loaded = true;
      fbqFn.version = '2.0';
      fbqFn.push = fbqFn;
      window.fbq = fbqFn;
      window._fbq = fbqFn;

      const script = document.createElement('script');
      script.async = true;
      script.src = 'https://connect.facebook.net/en_US/fbevents.js';
      document.head.appendChild(script);
    }

    if (initializedMetaId !== metaId) {
      window.fbq('init', metaId);
      initializedMetaId = metaId;
    }
  }

  // Google Analytics 4 / Google Tag
  const gaId = settings.gaMeasurementId.trim();
  if (settings.gaEnabled && isValidGaId(gaId) && initializedGaId !== gaId) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function (...args: unknown[]) {
      window.dataLayer?.push(args);
    };
    window.gtag('js', new Date());
    window.gtag('config', gaId);

    const gaScript = document.createElement('script');
    gaScript.async = true;
    gaScript.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`;
    document.head.appendChild(gaScript);
    initializedGaId = gaId;
  }
}

export function dispatchPixelEvent(
  settings: PixelSettings,
  eventName: 'PageView' | 'ViewContent' | 'AddToCart' | 'InitiateCheckout' | 'Purchase',
  payload: Record<string, unknown>,
  onLog: (log: PixelEventLog) => void,
): void {
  const eventToggleMap = {
    PageView: settings.trackPageView,
    ViewContent: settings.trackViewContent,
    AddToCart: settings.trackAddToCart,
    InitiateCheckout: settings.trackInitiateCheckout,
    Purchase: settings.trackPurchase,
  };

  if (!eventToggleMap[eventName]) return;

  const now = new Date().toLocaleTimeString('bn-BD', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const value = typeof payload.value === 'number' ? payload.value : undefined;
  const detailSummary = String(payload.content_name || payload.orderNumber || 'Storefront');

  if (settings.metaPixelEnabled && isValidMetaPixelId(settings.metaPixelId)) {
    try {
      if (eventName === 'PageView') {
        window.fbq?.('track', 'PageView');
      } else {
        window.fbq?.('track', eventName, { currency: 'BDT', ...payload });
      }
      onLog({
        id: `${Date.now()}_meta_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        platform: 'Meta Pixel',
        eventName,
        details: `Pixel #${settings.metaPixelId} · ${detailSummary}`,
        value,
      });
    } catch {
      // Ignore blocked third-party tracker scripts in strict browsers
    }
  }

  if (settings.gaEnabled && isValidGaId(settings.gaMeasurementId)) {
    try {
      window.gtag?.('event', eventName, { currency: 'BDT', ...payload });
      onLog({
        id: `${Date.now()}_ga_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        platform: 'Google Analytics',
        eventName,
        details: `${settings.gaMeasurementId} · ${detailSummary}`,
        value,
      });
    } catch {
      // Ignore blocked third-party tracker scripts
    }
  }

  if (settings.tiktokEnabled && isValidTiktokId(settings.tiktokPixelId)) {
    try {
      window.ttq?.track?.(eventName, { currency: 'BDT', ...payload });
      onLog({
        id: `${Date.now()}_tt_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        platform: 'TikTok Pixel',
        eventName,
        details: `${settings.tiktokPixelId} · ${detailSummary}`,
        value,
      });
    } catch {
      // Ignore blocked third-party tracker scripts
    }
  }
}
