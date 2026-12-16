import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { collection, doc, onSnapshot, orderBy, query } from 'firebase/firestore';

// Admin panel is only needed on #admin — load it lazily so storefront
// visitors do not download it in the initial bundle.
const AdminPanel = lazy(() =>
  import('./components/AdminPanel').then((m) => ({ default: m.AdminPanel })),
);
import { ErrorBoundary } from './components/ErrorBoundary';
import { Storefront } from './components/Storefront';
import {
  DEFAULT_PIXEL_SETTINGS,
  DEFAULT_PRODUCTS,
  DEFAULT_STORE_SETTINGS,
  PRODUCT_IMAGE_BY_ID,
} from './data/catalog';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  CartItem,
  PixelEventLog,
  PixelSettings,
  Product,
  StoreSettings,
} from './types';
import { dispatchPixelEvent, initializePixels } from './utils/pixel';

function StoreApp() {
  const [view, setView] = useState<'store' | 'admin'>(() =>
    window.location.hash === '#admin' ? 'admin' : 'store',
  );
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [firestoreProducts, setFirestoreProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [storeSettings, setStoreSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [pixelSettings, setPixelSettings] = useState<PixelSettings>(DEFAULT_PIXEL_SETTINGS);
  const [pixelLogs, setPixelLogs] = useState<PixelEventLog[]>([]);

  const [cart, setCart] = useState<CartItem[]>([]);
  const pageViewFiredRef = useRef<string>('');

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Products real-time listener
  useEffect(() => {
    const q = query(collection(db, 'products'), orderBy('createdAt', 'asc'));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const items: Product[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Product, 'id'>),
        }));
        setFirestoreProducts(items);
        setLoadingProducts(false);
      },
      (err) => {
        setLoadingProducts(false);
        handleFirestoreError(err, OperationType.LIST, 'products');
      },
    );
    return () => unsub();
  }, []);

  // Store settings listener
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'store'),
      (snap) => {
        if (snap.exists()) {
          const merged = {
            ...DEFAULT_STORE_SETTINGS,
            ...(snap.data() as Partial<StoreSettings>),
          };
          // Older saved settings may still carry the placeholder number;
          // never show it to customers.
          if (!merged.contactPhone || merged.contactPhone.includes('1711-000000')) {
            merged.contactPhone = DEFAULT_STORE_SETTINGS.contactPhone;
          }
          if (!merged.whatsappNumber || merged.whatsappNumber.includes('1711-000000')) {
            merged.whatsappNumber = DEFAULT_STORE_SETTINGS.whatsappNumber;
          }
          setStoreSettings(merged);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'settings/store');
      },
    );
    return () => unsub();
  }, []);

  // Pixel settings listener
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'pixel'),
      (snap) => {
        if (snap.exists()) {
          setPixelSettings({
            ...DEFAULT_PIXEL_SETTINGS,
            ...(snap.data() as Partial<PixelSettings>),
          });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'settings/pixel');
      },
    );
    return () => unsub();
  }, []);

  const appendPixelLog = useCallback((log: PixelEventLog) => {
    setPixelLogs((prev) => [log, ...prev].slice(0, 40));
  }, []);

  const handleTrackEvent = useCallback(
    (
      eventName: 'PageView' | 'ViewContent' | 'AddToCart' | 'InitiateCheckout' | 'Purchase',
      payload: Record<string, unknown>,
    ) => {
      dispatchPixelEvent(pixelSettings, eventName, payload, appendPixelLog);
    },
    [pixelSettings, appendPixelLog],
  );

  // Initialize pixel scripts & fire PageView once per pixel ID activation
  useEffect(() => {
    initializePixels(pixelSettings);
    const activeSignature = `${pixelSettings.metaPixelEnabled ? pixelSettings.metaPixelId : ''}|${pixelSettings.gaEnabled ? pixelSettings.gaMeasurementId : ''}|${pixelSettings.tiktokEnabled ? pixelSettings.tiktokPixelId : ''}`;
    if (
      activeSignature !== '||' &&
      pageViewFiredRef.current !== activeSignature
    ) {
      pageViewFiredRef.current = activeSignature;
      dispatchPixelEvent(
        pixelSettings,
        'PageView',
        { content_name: storeSettings.storeName },
        appendPixelLog,
      );
    }
  }, [pixelSettings, storeSettings.storeName, appendPixelLog]);

  const baseProducts =
    firestoreProducts.length > 0 ? firestoreProducts : DEFAULT_PRODUCTS;
  // Guarantee every known product shows its own distinct image, even if an
  // older saved record still points at a shared category picture.
  const displayedProducts = baseProducts.map((p) =>
    PRODUCT_IMAGE_BY_ID[p.id]
      ? { ...p, imageUrl: PRODUCT_IMAGE_BY_ID[p.id], imageFocal: 'center' as const }
      : p,
  );

  const handleAddToCart = (product: Product, qty = 1) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.product.id === product.id
            ? { ...i, quantity: Math.min(200, i.quantity + qty) }
            : i,
        );
      }
      return [...prev, { product, quantity: qty }];
    });
  };

  const handleUpdateCartQty = (productId: string, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) =>
        i.product.id === productId
          ? { ...i, quantity: Math.min(200, qty) }
          : i,
      ),
    );
  };

  const handleRemoveFromCart = (productId: string) => {
    setCart((prev) => prev.filter((i) => i.product.id !== productId));
  };

  const handleClearCart = () => {
    setCart([]);
  };

  const handleSendTestPixelEvent = () => {
    if (
      !pixelSettings.metaPixelEnabled &&
      !pixelSettings.gaEnabled &&
      !pixelSettings.tiktokEnabled
    ) {
      appendPixelLog({
        id: `${Date.now()}_warn`,
        timestamp: new Date().toLocaleTimeString('bn-BD'),
        platform: 'Meta Pixel',
        eventName: 'Notice',
        details: 'আগে কমপক্ষে একটি পিক্সেল ID দিয়ে সক্রিয় করে সেভ করুন।',
      });
      return;
    }

    dispatchPixelEvent(
      pixelSettings,
      'ViewContent',
      {
        content_name: 'Admin Pixel Test Event',
        content_category: 'Test',
        value: 500,
      },
      appendPixelLog,
    );
  };

  const openAdmin = () => {
    window.location.hash = 'admin';
    setView('admin');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openStore = () => {
    window.location.hash = '';
    setView('store');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (view === 'admin') {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center text-sm text-[#52525B]">
            এডমিন প্যানেল লোড হচ্ছে…
          </div>
        }
      >
        <AdminPanel
        user={user}
        authReady={authReady}
        products={displayedProducts}
        hasFirestoreProducts={firestoreProducts.length > 0}
        storeSettings={storeSettings}
        pixelSettings={pixelSettings}
        pixelLogs={pixelLogs}
        onSendTestPixelEvent={handleSendTestPixelEvent}
          onBackToStore={openStore}
        />
      </Suspense>
    );
  }

  return (
    <Storefront
      products={displayedProducts}
      loadingProducts={loadingProducts && firestoreProducts.length === 0}
      storeSettings={storeSettings}
      pixelSettings={pixelSettings}
      cart={cart}
      onAddToCart={handleAddToCart}
      onUpdateCartQty={handleUpdateCartQty}
      onRemoveFromCart={handleRemoveFromCart}
      onClearCart={handleClearCart}
      onTrackEvent={handleTrackEvent}
      onOpenAdmin={openAdmin}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StoreApp />
    </ErrorBoundary>
  );
}
