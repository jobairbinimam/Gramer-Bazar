import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  LogIn,
  LogOut,
  Bell,
  BellRing,
  Package,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Settings,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { User, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  PRIMARY_ADMIN_EMAIL,
} from '../firebase';
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  DEFAULT_PRODUCTS,
  STUDIO_IMAGE_PRESETS,
  formatBDT,
} from '../data/catalog';
import {
  ImageFocal,
  Order,
  OrderStatus,
  PixelEventLog,
  PixelSettings,
  Product,
  ProductCategory,
  StoreSettings,
} from '../types';
import { isValidGaId, isValidMetaPixelId, isValidTiktokId } from '../utils/pixel';
import { ProductImage } from './ProductImage';

interface AdminPanelProps {
  user: User | null;
  authReady: boolean;
  products: Product[];
  hasFirestoreProducts: boolean;
  storeSettings: StoreSettings;
  pixelSettings: PixelSettings;
  pixelLogs: PixelEventLog[];
  onSendTestPixelEvent: () => void;
  onBackToStore: () => void;
}

type AdminTab = 'pixel' | 'orders' | 'products' | 'settings' | 'theme';

// ছবি ছোট করে data URL বানানো (Firestore-এ সেভের জন্য)
async function fileToCompressedDataUrl(file: File, maxSize = 900): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}


// ---- অর্ডার নোটিফিকেশন সাহায্যকারী ----
function normalizeBdPhone(phone: string): string {
  let digits = (phone || '').replace(/[^0-9]/g, '');
  if (digits.startsWith('880')) return digits;
  if (digits.startsWith('0')) digits = digits.slice(1);
  return digits ? `880${digits}` : '';
}

function playOrderSound() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [880, 1174, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.type = 'sine';
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.22 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.22 + 0.2);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.22);
      osc.stop(ctx.currentTime + i * 0.22 + 0.22);
    });
  } catch { /* শব্দ না বাজলে নোটিফিকেশনই যথেষ্ট */ }
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* ignore */ }
}

async function showOrderNotification(order: Order) {
  const itemsText = order.items.map((it) => `${it.name} × ${it.quantity}`).join(', ');
  const title = `🔔 নতুন অর্ডার! #${order.orderNumber}`;
  const body = `${order.customerName} — ${itemsText} — মোট ${formatBDT(order.total)}`;
  const options: NotificationOptions = {
    body,
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: `order-${order.id}`,
    requireInteraction: true,
    data: { url: '/#admin' },
  };
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(title, options);
      return;
    }
    throw new Error('no-sw');
  } catch {
    try { new Notification(title, options); } catch { /* ignore */ }
  }
}

const STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'পেন্ডিং',
  confirmed: 'কনফার্মড',
  shipped: 'ডেলিভারিতে',
  delivered: 'সম্পন্ন',
  cancelled: 'বাতিল',
};

const STATUS_STYLES: Record<OrderStatus, string> = {
  pending: 'text-[#B45309]',
  confirmed: 'text-[#1D4ED8]',
  shipped: 'text-[#0F766E]',
  delivered: 'text-[#15803D]',
  cancelled: 'text-[#DC2626]',
};

const FOCAL_OPTIONS: { value: ImageFocal; label: string }[] = [
  { value: 'center', label: 'সম্পূর্ণ ছবি (Center)' },
  { value: 'left', label: 'বাম পাশ (Left)' },
  { value: 'center-left', label: 'মাঝামাঝি বাম (Center-Left)' },
  { value: 'center-right', label: 'মাঝামাঝি ডান (Center-Right)' },
  { value: 'right', label: 'ডান পাশ (Right)' },
  { value: 'top-center', label: 'উপরের মাঝখান (Top-Center)' },
  { value: 'top-right', label: 'উপরের ডান (Top-Right)' },
  { value: 'bottom-right', label: 'নিচের ডান (Bottom-Right)' },
];

export function AdminPanel({
  user,
  authReady,
  products,
  hasFirestoreProducts,
  storeSettings,
  pixelSettings,
  pixelLogs,
  onSendTestPixelEvent,
  onBackToStore,
}: AdminPanelProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('products');
  const [isAdminVerified, setIsAdminVerified] = useState(false);
  const [checkingAdmin, setCheckingAdmin] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  // Orders state
  const [orders, setOrders] = useState<Order[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [orderFilter, setOrderFilter] = useState<'all' | OrderStatus>('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [notifPermission, setNotifPermission] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );
  const [newOrderIds, setNewOrderIds] = useState<string[]>([]);
  const knownOrderIdsRef = useRef<Set<string> | null>(null);

  // Pixel form state
  const [pixelForm, setPixelForm] = useState<PixelSettings>(pixelSettings);
  const [savingPixel, setSavingPixel] = useState(false);
  const [pixelMessage, setPixelMessage] = useState<string | null>(null);
  const [pixelError, setPixelError] = useState<string | null>(null);

  // Store settings form state
  const [storeForm, setStoreForm] = useState<StoreSettings>(storeSettings);
  const [savingStore, setSavingStore] = useState(false);
  const [storeMessage, setStoreMessage] = useState<string | null>(null);

  // Product editor state
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [showProductForm, setShowProductForm] = useState(false);
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState<ProductCategory>('fruits');
  const [prodUnit, setProdUnit] = useState('১ কেজি');
  const [prodPrice, setProdPrice] = useState('');
  const [prodOldPrice, setProdOldPrice] = useState('');
  const [prodDescription, setProdDescription] = useState('');
  const [prodImageUrl, setProdImageUrl] = useState<string>(STUDIO_IMAGE_PRESETS[0].url);
  const [prodImageFocal, setProdImageFocal] = useState<ImageFocal>('center');
  const [prodInStock, setProdInStock] = useState(true);
  const [prodStock, setProdStock] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [prodFeatured, setProdFeatured] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [seedingCatalog, setSeedingCatalog] = useState(false);
  const [productMessage, setProductMessage] = useState<string | null>(null);

  useEffect(() => {
    setPixelForm(pixelSettings);
  }, [pixelSettings]);

  useEffect(() => {
    setStoreForm(storeSettings);
  }, [storeSettings]);

  // Verify admin status safely
  useEffect(() => {
    let active = true;
    async function verifyAdmin() {
      if (!authReady) return;
      if (!user) {
        if (active) {
          setIsAdminVerified(false);
          setCheckingAdmin(false);
        }
        return;
      }

      if (user.email === PRIMARY_ADMIN_EMAIL && user.emailVerified) {
        if (active) {
          setIsAdminVerified(true);
          setCheckingAdmin(false);
        }
        return;
      }

      try {
        const adminDoc = await getDoc(doc(db, 'admins', user.uid));
        if (active) {
          setIsAdminVerified(adminDoc.exists());
          setCheckingAdmin(false);
        }
      } catch {
        if (active) {
          setIsAdminVerified(false);
          setCheckingAdmin(false);
        }
      }
    }
    void verifyAdmin();
    return () => {
      active = false;
    };
  }, [user, authReady]);

  // Load orders only when verified admin
  useEffect(() => {
    if (!isAdminVerified) {
      setOrders([]);
      setLoadingOrders(false);
      return;
    }

    setLoadingOrders(true);
    const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const rows: Order[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Order, 'id'>),
        }));
        setOrders(rows);
        setLoadingOrders(false);
        if (knownOrderIdsRef.current === null) {
          // প্রথম লোডে পুরনো অর্ডারের জন্য নোটিফিকেশন নয়
          knownOrderIdsRef.current = new Set(rows.map((r) => r.id));
        } else {
          const fresh = rows.filter((r) => !knownOrderIdsRef.current!.has(r.id));
          if (fresh.length > 0) {
            fresh.forEach((r) => knownOrderIdsRef.current!.add(r.id));
            setNewOrderIds((prev) => [...fresh.map((r) => r.id), ...prev]);
            playOrderSound();
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              fresh.forEach((r) => void showOrderNotification(r));
            }
          }
        }
      },
      (err) => {
        setLoadingOrders(false);
        handleFirestoreError(err, OperationType.LIST, 'orders');
      },
    );

    return () => unsub();
  }, [isAdminVerified]);

  const handleLogin = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'গুগল সাইন-ইন সম্পন্ন করা যায়নি।',
      );
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
  };

  const handleEnableNotifications = async () => {
    try {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.register('/sw.js');
      }
    } catch { /* SW ছাড়াও Notification চলবে */ }
    if (typeof Notification === 'undefined') {
      setNotifPermission('unsupported');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
      if (result === 'granted') {
        playOrderSound();
        try {
          const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.ready : null;
          if (reg) {
            await reg.showNotification('✅ অর্ডার নোটিফিকেশন চালু হয়েছে', {
              body: 'নতুন অর্ডার এলেই এই ডিভাইসে জানিয়ে দেওয়া হবে।',
              icon: '/favicon.svg',
              data: { url: '/#admin' },
            });
          }
        } catch { /* ignore */ }
      }
    } catch {
      setNotifPermission(Notification.permission);
    }
  };

  // নতুন অর্ডার থাকলে ব্রাউজার ট্যাবের টাইটেলে ব্যাজ
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, '');
    document.title = newOrderIds.length > 0 ? `(${newOrderIds.length}) 🔔 নতুন অর্ডার — ${base}` : base;
  }, [newOrderIds]);

  const handleSavePixel = async (e: React.FormEvent) => {
    e.preventDefault();
    setPixelMessage(null);
    setPixelError(null);

    const cleanMeta = pixelForm.metaPixelId.trim();
    const cleanGa = pixelForm.gaMeasurementId.trim();
    const cleanTiktok = pixelForm.tiktokPixelId.trim();

    if (pixelForm.metaPixelEnabled && !isValidMetaPixelId(cleanMeta)) {
      setPixelError('সঠিক Meta Pixel ID দিন (শুধু ৫–২৪ ডিজিটের সংখ্যা, যেমন: 123456789012345)।');
      return;
    }
    if (pixelForm.gaEnabled && !isValidGaId(cleanGa)) {
      setPixelError('সঠিক Google Analytics ID দিন (যেমন: G-XXXXXXXXXX)।');
      return;
    }
    if (pixelForm.tiktokEnabled && !isValidTiktokId(cleanTiktok)) {
      setPixelError('সঠিক TikTok Pixel ID দিন (অক্ষর ও সংখ্যা)।');
      return;
    }

    setSavingPixel(true);
    try {
      await setDoc(doc(db, 'settings', 'pixel'), {
        metaPixelId: cleanMeta.slice(0, 64),
        metaPixelEnabled: pixelForm.metaPixelEnabled,
        gaMeasurementId: cleanGa.slice(0, 64),
        gaEnabled: pixelForm.gaEnabled,
        tiktokPixelId: cleanTiktok.slice(0, 64),
        tiktokEnabled: pixelForm.tiktokEnabled,
        trackPageView: pixelForm.trackPageView,
        trackViewContent: pixelForm.trackViewContent,
        trackAddToCart: pixelForm.trackAddToCart,
        trackInitiateCheckout: pixelForm.trackInitiateCheckout,
        trackPurchase: pixelForm.trackPurchase,
        updatedAt: serverTimestamp(),
      });
      setPixelMessage('পিক্সেল সেটআপ সফলভাবে সংরক্ষিত হয়েছে এবং স্টোরফ্রন্টে সক্রিয় করা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/pixel');
    } finally {
      setSavingPixel(false);
    }
  };

  const handleSaveStoreSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setStoreMessage(null);
    setSavingStore(true);
    try {
      await setDoc(doc(db, 'settings', 'store'), {
        storeName: storeForm.storeName.trim().slice(0, 80) || 'নিত্যবাজার',
        tagline: storeForm.tagline.trim().slice(0, 160),
        contactEmail: storeForm.contactEmail.trim().slice(0, 120),
        contactPhone: storeForm.contactPhone.trim().slice(0, 30),
        whatsappNumber: storeForm.whatsappNumber.trim().slice(0, 30),
        notificationWhatsappNumber: (storeForm.notificationWhatsappNumber || '').trim().slice(0, 30),
        address: storeForm.address.trim().slice(0, 200),
        businessHours: storeForm.businessHours.trim().slice(0, 100),
        dhakaDeliveryFee: Math.max(0, Math.min(2000, Number(storeForm.dhakaDeliveryFee) || 0)),
        outsideDeliveryFee: Math.max(0, Math.min(2000, Number(storeForm.outsideDeliveryFee) || 0)),
        themeColor: storeForm.themeColor || '#15803D',
        headerColor: storeForm.headerColor || '#14532D',
        bannerTitle: (storeForm.bannerTitle || '').trim().slice(0, 120),
        bannerSubtitle: (storeForm.bannerSubtitle || '').trim().slice(0, 300),
        bannerImageUrl: storeForm.bannerImageUrl || '',
        updatedAt: serverTimestamp(),
      }, { merge: true });
      setStoreMessage('কন্টাক্ট ও স্টোর সেটিংস সফলভাবে আপডেট হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/store');
    } finally {
      setSavingStore(false);
    }
  };

  const handleUpdateOrderStatus = async (orderId: string, newStatus: OrderStatus) => {
    try {
      await updateDoc(doc(db, 'orders', orderId), {
        status: newStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${orderId}`);
    }
  };

  const handleSeedDefaultCatalog = async () => {
    setSeedingCatalog(true);
    setProductMessage(null);
    try {
      const batch = writeBatch(db);
      for (const prod of DEFAULT_PRODUCTS) {
        const ref = doc(db, 'products', prod.id);
        batch.set(ref, {
          name: prod.name,
          category: prod.category,
          unit: prod.unit,
          price: prod.price,
          oldPrice: prod.oldPrice || 0,
          description: prod.description,
          imageUrl: prod.imageUrl,
          imageFocal: prod.imageFocal,
          inStock: prod.inStock,
          featured: prod.featured,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setProductMessage('সকল ডিফল্ট পণ্য ডেটাবেসে সিঙ্ক করা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'products');
    } finally {
      setSeedingCatalog(false);
    }
  };

  const openNewProductForm = () => {
    setEditingProductId(null);
    setProdName('');
    setProdCategory('fruits');
    setProdUnit('১ কেজি');
    setProdPrice('');
    setProdOldPrice('');
    setProdDescription('');
    setProdImageUrl(STUDIO_IMAGE_PRESETS[0].url);
    setProdImageFocal('center');
    setProdInStock(true);
    setProdStock('');
    setProdFeatured(false);
    setShowProductForm(true);
  };

  const openEditProductForm = (p: Product) => {
    setEditingProductId(p.id);
    setProdName(p.name);
    setProdCategory(p.category);
    setProdUnit(p.unit);
    setProdPrice(String(p.price));
    setProdOldPrice(p.oldPrice ? String(p.oldPrice) : '');
    setProdDescription(p.description);
    setProdImageUrl(p.imageUrl);
    setProdImageFocal(p.imageFocal || 'center');
    setProdInStock(p.inStock);
    setProdStock(p.stock != null ? String(p.stock) : '');
    setProdFeatured(p.featured);
    setShowProductForm(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericPrice = Number(prodPrice);
    const numericOld = Number(prodOldPrice) || 0;
    if (!prodName.trim() || !numericPrice || numericPrice <= 0) return;

    setSavingProduct(true);
    setProductMessage(null);
    const id = editingProductId || `prod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const stockNum = prodStock.trim() === '' ? null : Math.max(0, Number(prodStock) || 0);
    const payload = {
      name: prodName.trim().slice(0, 120),
      category: prodCategory,
      unit: prodUnit.trim().slice(0, 40),
      price: numericPrice,
      oldPrice: numericOld,
      description: prodDescription.trim().slice(0, 500),
      imageUrl: prodImageUrl.trim(),
      imageFocal: prodImageFocal,
      inStock: stockNum != null ? stockNum > 0 : prodInStock,
      stock: stockNum,
      featured: prodFeatured,
      updatedAt: serverTimestamp(),
    };
    try {
      // ডেটাবেসে পণ্য না থাকলে আগে ডিফল্ট পণ্যগুলো সেভ করি, নাহলে নতুন একটা যোগ করলেই বাকিগুলো হারিয়ে যেত
      if (!hasFirestoreProducts) {
        const batch = writeBatch(db);
        for (const prod of DEFAULT_PRODUCTS) {
          if (prod.id === id) continue;
          batch.set(doc(db, 'products', prod.id), {
            name: prod.name, category: prod.category, unit: prod.unit,
            price: prod.price, oldPrice: prod.oldPrice ?? 0,
            description: prod.description, imageUrl: prod.imageUrl,
            imageFocal: prod.imageFocal, inStock: prod.inStock,
            stock: prod.stock ?? null, featured: prod.featured,
            createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
      if (editingProductId) {
        await setDoc(doc(db, 'products', id), payload, { merge: true });
        setProductMessage('পণ্যটি সফলভাবে আপডেট করা হয়েছে। সব কাস্টমার এখনই দেখতে পাবেন।');
      } else {
        await setDoc(doc(db, 'products', id), { ...payload, createdAt: serverTimestamp() });
        setProductMessage('নতুন পণ্য যোগ করা হয়েছে। সব কাস্টমার এখনই দেখতে পাবেন।');
      }
      setShowProductForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `products/${id}`);
    } finally {
      setSavingProduct(false);
    }
  };

  const handleDeleteProduct = async (id: string) => {
    if (!window.confirm('পণ্যটা মুছে ফেলবেন?')) return;
    try {
      await deleteDoc(doc(db, 'products', id));
      setProductMessage('পণ্যটি মুছে ফেলা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `products/${id}`);
    }
  };

  const handleProductImageFile = async (file: File | undefined) => {
    if (!file) return;
    setUploadingImage(true);
    try {
      setProdImageUrl(await fileToCompressedDataUrl(file, 900));
      setProductMessage('ছবি যোগ হয়েছে। এখন সংরক্ষণ করুন চাপুন।');
    } catch {
      setProductMessage('ছবিটা পড়া যায়নি, অন্য ছবি দিন।');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleExportData = () => {
    const data = JSON.stringify({ products, storeSettings }, null, 2);
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gramen-bazar-backup.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportData = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const batch = writeBatch(db);
      for (const prod of parsed.products ?? []) {
        const { id, createdAt, updatedAt, ...rest } = prod;
        batch.set(doc(db, 'products', id || `prod_${Date.now()}`), { ...rest, updatedAt: serverTimestamp() }, { merge: true });
      }
      if (parsed.storeSettings) {
        const { updatedAt, ...rest } = parsed.storeSettings;
        batch.set(doc(db, 'settings', 'store'), { ...rest, updatedAt: serverTimestamp() }, { merge: true });
      }
      await batch.commit();
      setProductMessage('ব্যাকআপ থেকে ডেটা ফিরিয়ে আনা হয়েছে।');
    } catch {
      setProductMessage('ফাইলটা পড়া যায়নি।');
    }
  };

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      const matchStatus = orderFilter === 'all' || o.status === orderFilter;
      const matchQuery =
        !q ||
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerPhone.toLowerCase().includes(q);
      return matchStatus && matchQuery;
    });
  }, [orders, orderFilter, orderSearch]);

  const totalRevenue = useMemo(
    () =>
      orders
        .filter((o) => o.status !== 'cancelled')
        .reduce((sum, o) => sum + o.total, 0),
    [orders],
  );

  if (!authReady || checkingAdmin) {
    return (
      <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-6">
        <div className="text-sm text-[#52525B]">এডমিন প্যানেল লোড হচ্ছে...</div>
      </div>
    );
  }

  // Gate: Not Signed In or Not Verified Admin
  if (!user || !isAdminVerified) {
    return (
      <div className="min-h-screen bg-[#FAFAF8] flex flex-col justify-center items-center p-6">
        <div className="max-w-md w-full bg-white border border-[#E5E3DC] rounded-xl p-8">
          <button
            type="button"
            onClick={onBackToStore}
            className="inline-flex items-center gap-1.5 text-sm text-[#52525B] hover:text-[#18181B] mb-6 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            স্টোরফ্রন্টে ফিরে যান
          </button>

          {!user ? (
            <>
              <h1 className="font-display text-2xl font-bold text-[#18181B] mb-2">
                এডমিন প্যানেল লগইন
              </h1>
              <p className="text-sm text-[#52525B] leading-relaxed mb-6">
                পিক্সেল সেটআপ, পণ্যের মূল্য পরিবর্তন, অর্ডার পরিচালনা এবং কন্টাক্ট তথ্য আপডেট করতে আপনার অনুমোদিত গুগল অ্যাকাউন্ট দিয়ে সাইন-ইন করুন।
              </p>

              {authError && (
                <div className="mb-4 p-3 bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-xs rounded-lg">
                  {authError}
                </div>
              )}

              <button
                type="button"
                onClick={handleLogin}
                className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 bg-[#15803D] text-white text-sm font-semibold rounded-lg hover:bg-[#166534] transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                Google দিয়ে এডমিন সাইন-ইন করুন
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2.5 text-[#DC2626] mb-3">
                <ShieldAlert className="w-6 h-6 shrink-0" />
                <h1 className="text-xl font-bold">এডমিন অনুমতি নেই</h1>
              </div>
              <p className="text-sm text-[#52525B] leading-relaxed mb-4">
                আপনি <span className="font-medium text-[#18181B]">{user.email}</span> দিয়ে সাইন-ইন করেছেন, তবে এই অ্যাকাউন্টটি স্টোর এডমিন হিসেবে অনুমোদিত নয়। অনুগ্রহ করে <span className="font-medium text-[#18181B]">{PRIMARY_ADMIN_EMAIL}</span> দিয়ে সাইন-ইন করুন।
              </p>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 border border-[#E5E3DC] text-sm font-medium rounded-lg hover:bg-[#F2F1EC] cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                অন্য অ্যাকাউন্ট দিয়ে সাইন-ইন করুন
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const tabTitleMap: Record<AdminTab, string> = {
    pixel: 'পিক্সেল সেটআপ ও ট্র্যাকিং',
    orders: 'অর্ডার ম্যানেজমেন্ট',
    products: 'পণ্য ও মূল্য তালিকা',
    settings: 'কন্টাক্ট ও স্টোর সেটিংস',
    theme: 'থিম কাস্টমাইজ',
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#18181B] flex flex-col lg:flex-row">
      {/* Sidebar (240px–260px) */}
      <aside className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-[#E5E3DC] flex flex-col shrink-0">
        <div className="px-5 h-16 border-b border-[#E5E3DC] flex items-center justify-between">
          <span className="font-display text-lg font-bold text-[#18181B]">
            {storeSettings.storeName} এডমিন
          </span>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {(
            [
              { id: 'products', label: `পণ্য যোগ/এডিট (${products.length})`, icon: Package },
              { id: 'theme', label: 'থিম কাস্টমাইজ', icon: Palette },
              { id: 'orders', label: `অর্ডার (${orders.length})${newOrderIds.length ? ` 🔔${newOrderIds.length}` : ''}`, icon: ClipboardList },
              { id: 'settings', label: 'দোকান ও সেটিংস', icon: Settings },
              { id: 'pixel', label: 'পিক্সেল সেটআপ', icon: Activity },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  if (item.id === 'orders') setNewOrderIds([]);
                }}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#15803D] text-white'
                    : 'text-[#52525B] hover:bg-[#F2F1EC] hover:text-[#18181B]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto p-4 border-t border-[#E5E3DC] hidden lg:block space-y-3">
          <div className="text-xs text-[#52525B] truncate">{user.email}</div>
          <button
            type="button"
            onClick={onBackToStore}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 border border-[#E5E3DC] text-xs font-medium rounded-lg hover:bg-[#F2F1EC] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            ওয়েবসাইট দেখুন
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] rounded-lg cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            লগআউট
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Breadcrumb Bar */}
        <header className="h-16 bg-white border-b border-[#E5E3DC] px-6 flex items-center justify-between gap-4">
          <div className="text-sm text-[#52525B] truncate">
            <span>এডমিন প্যানেল</span>
            <span className="mx-2">/</span>
            <span className="font-semibold text-[#18181B]">{tabTitleMap[activeTab]}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onBackToStore}
              className="px-3.5 py-2 border border-[#E5E3DC] text-xs font-medium rounded-lg hover:bg-[#F2F1EC] whitespace-nowrap shrink-0 cursor-pointer"
            >
              স্টোরফ্রন্ট
            </button>
          </div>
        </header>

        <main className="p-6 max-w-6xl w-full space-y-6">
          {notifPermission !== 'granted' ? (
            <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 text-sm text-[#92400E]">
                <span className="font-bold">🔔 অর্ডার নোটিফিকেশন বন্ধ আছে।</span>{' '}
                {notifPermission === 'denied'
                  ? 'ব্রাউজারে অনুমতি বন্ধ করা আছে — ব্রাউজারের সেটিংস থেকে এই সাইটের নোটিফিকেশন চালু করুন।'
                  : notifPermission === 'unsupported'
                    ? 'এই ব্রাউজারে নোটিফিকেশন সাপোর্ট নেই।'
                    : 'চালু করলে নতুন অর্ডার এলেই এই ডিভাইসে শব্দসহ নোটিফিকেশন আসবে। অ্যাডমিন পেজটা খোলা বা ব্যাকগ্রাউন্ড ট্যাবে রাখুন।'}
              </div>
              {notifPermission === 'default' && (
                <button
                  type="button"
                  onClick={handleEnableNotifications}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#15803D] text-white text-sm font-bold rounded-lg hover:bg-[#166534] cursor-pointer shrink-0"
                >
                  <Bell className="w-4 h-4" /> অর্ডার নোটিফিকেশন চালু করুন
                </button>
              )}
            </div>
          ) : (
            <div className="bg-[#F0FDF4] border border-[#BBF7D0] rounded-xl px-4 py-3 flex items-center gap-2 text-sm text-[#15803D]">
              <BellRing className="w-4 h-4 shrink-0" />
              <span>অর্ডার নোটিফিকেশন চালু আছে — নতুন অর্ডার এলেই এই ডিভাইসে শব্দসহ জানিয়ে দেওয়া হবে। অ্যাডমিন পেজটা খোলা বা ব্যাকগ্রাউন্ড ট্যাবে রাখুন।</span>
            </div>
          )}
          {/* KPI Summary Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-[#E5E3DC] rounded-xl p-4">
              <p className="text-xs text-[#52525B] mb-1">মোট অর্ডার</p>
              <p className="font-mono-num text-2xl font-bold text-[#18181B]">
                {orders.length}
              </p>
            </div>
            <div className="bg-white border border-[#E5E3DC] rounded-xl p-4">
              <p className="text-xs text-[#52525B] mb-1">মোট বিক্রয়</p>
              <p className="font-mono-num text-2xl font-bold text-[#15803D]">
                {formatBDT(totalRevenue)}
              </p>
            </div>
            <div className="bg-white border border-[#E5E3DC] rounded-xl p-4">
              <p className="text-xs text-[#52525B] mb-1">মোট পণ্য</p>
              <p className="font-mono-num text-2xl font-bold text-[#18181B]">
                {products.length}
              </p>
            </div>
            <div className="bg-white border border-[#E5E3DC] rounded-xl p-4">
              <p className="text-xs text-[#52525B] mb-1">মেটা পিক্সেল স্ট্যাটাস</p>
              <p
                className={`text-sm font-bold mt-1.5 ${
                  pixelSettings.metaPixelEnabled && pixelSettings.metaPixelId
                    ? 'text-[#15803D]'
                    : 'text-[#52525B]'
                }`}
              >
                {pixelSettings.metaPixelEnabled && pixelSettings.metaPixelId
                  ? `সক্রিয় (#${pixelSettings.metaPixelId})`
                  : 'নিষ্ক্রিয়'}
              </p>
            </div>
          </div>

          {/* TAB 1: PIXEL SETUP */}
          {activeTab === 'pixel' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <form
                onSubmit={handleSavePixel}
                className="lg:col-span-7 bg-white border border-[#E5E3DC] rounded-xl p-6 space-y-5"
              >
                <div>
                  <h2 className="text-lg font-bold text-[#18181B]">
                    মার্কেটিং পিক্সেল কনফিগারেশন
                  </h2>
                  <p className="text-xs text-[#52525B] mt-1">
                    এখানে Meta (Facebook) Pixel ID, Google Analytics বা TikTok Pixel ID বসালে তা সরাসরি ওয়েবসাইটে যুক্ত হবে এবং ক্রেতার প্রতিটি অ্যাকশন ট্র্যাক করবে।
                  </p>
                </div>

                {pixelError && (
                  <div className="p-3 bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-xs rounded-lg">
                    {pixelError}
                  </div>
                )}
                {pixelMessage && (
                  <div className="p-3 bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] text-xs rounded-lg flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{pixelMessage}</span>
                  </div>
                )}

                {/* Meta Pixel */}
                <div className="p-4 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <label
                      htmlFor="meta-pixel-id"
                      className="text-sm font-semibold text-[#18181B]"
                    >
                      Meta (Facebook) Pixel ID
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pixelForm.metaPixelEnabled}
                        onChange={(e) =>
                          setPixelForm((p) => ({
                            ...p,
                            metaPixelEnabled: e.target.checked,
                          }))
                        }
                        className="accent-[#15803D] w-4 h-4"
                      />
                      <span>সক্রিয় করুন</span>
                    </label>
                  </div>
                  <input
                    id="meta-pixel-id"
                    type="text"
                    value={pixelForm.metaPixelId}
                    onChange={(e) =>
                      setPixelForm((p) => ({ ...p, metaPixelId: e.target.value }))
                    }
                    placeholder="যেমন: 123456789012345"
                    className="w-full px-3.5 py-2 bg-white border border-[#E5E3DC] rounded-lg text-sm font-mono-num focus:outline-none focus:border-[#15803D]"
                  />
                </div>

                {/* Google Analytics */}
                <div className="p-4 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <label
                      htmlFor="ga-id"
                      className="text-sm font-semibold text-[#18181B]"
                    >
                      Google Analytics 4 / Tag ID (ঐচ্ছিক)
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pixelForm.gaEnabled}
                        onChange={(e) =>
                          setPixelForm((p) => ({ ...p, gaEnabled: e.target.checked }))
                        }
                        className="accent-[#15803D] w-4 h-4"
                      />
                      <span>সক্রিয় করুন</span>
                    </label>
                  </div>
                  <input
                    id="ga-id"
                    type="text"
                    value={pixelForm.gaMeasurementId}
                    onChange={(e) =>
                      setPixelForm((p) => ({
                        ...p,
                        gaMeasurementId: e.target.value,
                      }))
                    }
                    placeholder="যেমন: G-XXXXXXXXXX"
                    className="w-full px-3.5 py-2 bg-white border border-[#E5E3DC] rounded-lg text-sm font-mono-num focus:outline-none focus:border-[#15803D]"
                  />
                </div>

                {/* TikTok Pixel */}
                <div className="p-4 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <label
                      htmlFor="tiktok-id"
                      className="text-sm font-semibold text-[#18181B]"
                    >
                      TikTok Pixel ID (ঐচ্ছিক)
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pixelForm.tiktokEnabled}
                        onChange={(e) =>
                          setPixelForm((p) => ({
                            ...p,
                            tiktokEnabled: e.target.checked,
                          }))
                        }
                        className="accent-[#15803D] w-4 h-4"
                      />
                      <span>সক্রিয় করুন</span>
                    </label>
                  </div>
                  <input
                    id="tiktok-id"
                    type="text"
                    value={pixelForm.tiktokPixelId}
                    onChange={(e) =>
                      setPixelForm((p) => ({ ...p, tiktokPixelId: e.target.value }))
                    }
                    placeholder="যেমন: C9XXXXXXXXXXXXXX"
                    className="w-full px-3.5 py-2 bg-white border border-[#E5E3DC] rounded-lg text-sm font-mono-num focus:outline-none focus:border-[#15803D]"
                  />
                </div>

                {/* Standard Ecommerce Events */}
                <div className="space-y-2.5">
                  <p className="text-sm font-semibold text-[#18181B]">
                    কোন ইভেন্টগুলো ট্র্যাক হবে
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
                    {(
                      [
                        { key: 'trackPageView', label: 'PageView (পেজ ভিজিট)' },
                        { key: 'trackViewContent', label: 'ViewContent (পণ্য দেখা)' },
                        { key: 'trackAddToCart', label: 'AddToCart (ব্যাগে যোগ)' },
                        { key: 'trackInitiateCheckout', label: 'InitiateCheckout (ফরম শুরু)' },
                        { key: 'trackPurchase', label: 'Purchase (অর্ডার সম্পন্ন)' },
                      ] as const
                    ).map((ev) => (
                      <label
                        key={ev.key}
                        className="flex items-center gap-2.5 p-2.5 border border-[#E5E3DC] rounded-lg cursor-pointer hover:bg-[#FAFAF8]"
                      >
                        <input
                          type="checkbox"
                          checked={pixelForm[ev.key]}
                          onChange={(e) =>
                            setPixelForm((p) => ({
                              ...p,
                              [ev.key]: e.target.checked,
                            }))
                          }
                          className="accent-[#15803D] w-4 h-4"
                        />
                        <span>{ev.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={savingPixel}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#15803D] text-white text-sm font-semibold rounded-lg hover:bg-[#166534] disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    {savingPixel ? 'সংরক্ষণ হচ্ছে...' : 'পিক্সেল সেভ করুন'}
                  </button>
                  <button
                    type="button"
                    onClick={onSendTestPixelEvent}
                    className="px-4 py-2.5 bg-white border border-[#E5E3DC] text-sm font-medium rounded-lg hover:bg-[#F2F1EC] cursor-pointer"
                  >
                    টেস্ট ইভেন্ট পাঠান
                  </button>
                </div>
              </form>

              {/* Live Pixel Event Diagnostics */}
              <div className="lg:col-span-5 bg-white border border-[#E5E3DC] rounded-xl p-6 space-y-4">
                <div>
                  <h3 className="text-base font-bold text-[#18181B]">
                    লাইভ পিক্সেল ইভেন্ট লগ
                  </h3>
                  <p className="text-xs text-[#52525B] mt-1">
                    স্টোরফ্রন্ট থেকে ফায়ার হওয়া সাম্প্রতিক পিক্সেল ইভেন্টগুলো এখানে দেখা যাবে।
                  </p>
                </div>

                {pixelLogs.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[#52525B] border border-dashed border-[#E5E3DC] rounded-lg">
                    এখনো কোনো ইভেন্ট রেকর্ড হয়নি। পিক্সেল সেভ করে &ldquo;টেস্ট ইভেন্ট পাঠান&rdquo; বাটনে ক্লিক করুন অথবা স্টোরে পণ্য যোগ করুন।
                  </div>
                ) : (
                  <div className="divide-y divide-[#F2F1EC] max-h-[420px] overflow-y-auto">
                    {pixelLogs.map((log) => (
                      <div key={log.id} className="py-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#15803D]">
                            {log.platform} · {log.eventName}
                          </span>
                          <span className="font-mono-num text-[#71717A]">
                            {log.timestamp}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[#52525B]">
                          <span className="truncate">{log.details}</span>
                          {typeof log.value === 'number' && (
                            <span className="font-mono-num font-medium text-[#18181B] shrink-0">
                              {formatBDT(log.value)}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: ORDERS */}
          {activeTab === 'orders' && (
            <div className="bg-white border border-[#E5E3DC] rounded-xl overflow-hidden">
              <div className="p-5 border-b border-[#E5E3DC] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-1.5 p-1 bg-[#F2F1EC] rounded-lg overflow-x-auto">
                  {(['all', 'pending', 'confirmed', 'shipped', 'delivered', 'cancelled'] as const).map(
                    (st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setOrderFilter(st)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                          orderFilter === st
                            ? 'bg-white text-[#18181B] shadow-xs'
                            : 'text-[#52525B] hover:text-[#18181B]'
                        }`}
                      >
                        {st === 'all' ? 'সব' : STATUS_LABELS[st]}
                      </button>
                    ),
                  )}
                </div>

                <input
                  type="search"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="অর্ডার নম্বর, নাম বা ফোন খুঁজুন..."
                  className="px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm w-full sm:w-64 focus:outline-none focus:border-[#15803D]"
                />
              </div>

              {loadingOrders ? (
                <div className="p-10 text-center text-sm text-[#52525B]">
                  অর্ডার তালিকা লোড হচ্ছে...
                </div>
              ) : filteredOrders.length === 0 ? (
                <div className="p-12 text-center text-sm text-[#52525B]">
                  কোনো অর্ডার পাওয়া যায়নি। ওয়েবসাইটের অর্ডার ফরম থেকে অর্ডার করলে তা এখানে জমা হবে।
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-[#E5E3DC] bg-[#FAFAF8] text-xs font-semibold text-[#52525B]">
                        <th className="py-3 px-4">অর্ডার নং</th>
                        <th className="py-3 px-4">ক্রেতা ও যোগাযোগ</th>
                        <th className="py-3 px-4">পণ্যসমূহ</th>
                        <th className="py-3 px-4">ঠিকানা</th>
                        <th className="py-3 px-4 text-right">মোট মূল্য</th>
                        <th className="py-3 px-4">স্ট্যাটাস</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2F1EC]">
                      {filteredOrders.map((order) => (
                        <tr key={order.id} className={newOrderIds.includes(order.id) ? 'bg-[#FEF9C3]' : 'hover:bg-[#FAFAF8]'}>
                          <td className="py-3.5 px-4 align-top">
                            <span className="font-mono-num font-semibold text-[#18181B]">
                              #{order.orderNumber}
                            </span>
                            <div className="text-xs text-[#71717A] mt-0.5 uppercase">
                              {order.paymentMethod}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 align-top">
                            <div className="font-medium text-[#18181B]">
                              {order.customerName}
                            </div>
                            <div className="font-mono-num text-xs text-[#52525B]">
                              {order.customerPhone}
                            </div>
                            {normalizeBdPhone(order.customerPhone) && (
                              <a
                                href={`https://wa.me/${normalizeBdPhone(order.customerPhone)}?text=${encodeURIComponent(`আসসালামু আলাইকুম ${order.customerName}, আপনার অর্ডার #${order.orderNumber} পেয়েছি। মোট ${formatBDT(order.total)}। ধন্যবাদ!`)}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 mt-1.5 px-2 py-1 bg-[#25D366] text-white text-[11px] font-bold rounded-md hover:bg-[#1DA851]"
                              >
                                WhatsApp-এ মেসেজ
                              </a>
                            )}
                          </td>
                          <td className="py-3.5 px-4 align-top max-w-xs">
                            <ul className="space-y-0.5 text-xs text-[#18181B]">
                              {order.items.map((it, idx) => (
                                <li key={idx}>
                                  {it.name} × {it.quantity}
                                </li>
                              ))}
                            </ul>
                          </td>
                          <td className="py-3.5 px-4 align-top max-w-xs text-xs text-[#52525B]">
                            {order.deliveryAddress}
                          </td>
                          <td className="py-3.5 px-4 align-top text-right font-mono-num font-bold text-[#18181B]">
                            {formatBDT(order.total)}
                          </td>
                          <td className="py-3.5 px-4 align-top">
                            <select
                              aria-label="অর্ডার স্ট্যাটাস পরিবর্তন"
                              value={order.status}
                              onChange={(e) =>
                                handleUpdateOrderStatus(
                                  order.id,
                                  e.target.value as OrderStatus,
                                )
                              }
                              className={`px-2.5 py-1.5 bg-white border border-[#E5E3DC] rounded-md text-xs font-semibold focus:outline-none focus:border-[#15803D] ${STATUS_STYLES[order.status]}`}
                            >
                              {(['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'] as const).map(
                                (st) => (
                                  <option key={st} value={st}>
                                    {STATUS_LABELS[st]}
                                  </option>
                                ),
                              )}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: PRODUCTS */}
          {activeTab === 'products' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-[#18181B]">
                    পণ্য ও মূল্য ব্যবস্থাপনা
                  </h2>
                  <p className="text-xs text-[#52525B]">
                    নতুন পণ্য যোগ করুন অথবা বিদ্যমান পণ্যের দাম ও স্টক পরিবর্তন করুন।
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {!hasFirestoreProducts && (
                    <button
                      type="button"
                      disabled={seedingCatalog}
                      onClick={handleSeedDefaultCatalog}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-[#E5E3DC] text-xs font-medium rounded-lg hover:bg-[#F2F1EC] cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${seedingCatalog ? 'animate-spin' : ''}`}
                      />
                      ডিফল্ট ১৮টি পণ্য ডেটাবেসে সংরক্ষণ করুন
                    </button>
                  )}
                  <button type="button" onClick={handleExportData} className="px-3 py-2 bg-white border border-[#E5E3DC] text-xs font-medium rounded-lg hover:bg-[#F2F1EC] cursor-pointer">ব্যাকআপ ডাউনলোড</button>
                  <label className="px-3 py-2 bg-white border border-[#E5E3DC] text-xs font-medium rounded-lg hover:bg-[#F2F1EC] cursor-pointer">ব্যাকআপ ফেরত আনুন<input type="file" accept="application/json" className="hidden" onChange={(e) => handleImportData(e.target.files?.[0])} /></label>
                  <button
                    type="button"
                    onClick={openNewProductForm}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#15803D] text-white text-sm font-medium rounded-lg hover:bg-[#166534] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    নতুন পণ্য যোগ করুন
                  </button>
                </div>
              </div>

              {productMessage && (
                <div className="p-3 bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] text-xs rounded-lg flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{productMessage}</span>
                </div>
              )}

              {showProductForm && (
                <form
                  onSubmit={handleSaveProduct}
                  className="bg-white border border-[#E5E3DC] rounded-xl p-6 space-y-4"
                >
                  <h3 className="text-base font-bold text-[#18181B]">
                    {editingProductId ? 'পণ্য সম্পাদনা করুন' : 'নতুন পণ্য যোগ করুন'}
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium mb-1">পণ্যের নাম *</label>
                      <input
                        type="text"
                        required
                        value={prodName}
                        onChange={(e) => setProdName(e.target.value)}
                        placeholder="যেমন: লিচু / চিনিগুঁড়া চাল"
                        className="w-full px-3 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">ক্যাটাগরি *</label>
                      <select
                        value={prodCategory}
                        onChange={(e) => setProdCategory(e.target.value as ProductCategory)}
                        className="w-full px-3 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                      >
                        {CATEGORY_ORDER.map((cat) => (
                          <option key={cat} value={cat}>
                            {CATEGORY_LABELS[cat]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">পরিমাণ / ইউনিট *</label>
                      <input
                        type="text"
                        required
                        value={prodUnit}
                        onChange={(e) => setProdUnit(e.target.value)}
                        placeholder="যেমন: ১ কেজি"
                        className="w-full px-3 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div>
                      <label className="block text-xs font-medium mb-1">দাম (টাকায়) *</label>
                      <input
                        type="number"
                        required
                        min={1}
                        value={prodPrice}
                        onChange={(e) => setProdPrice(e.target.value)}
                        placeholder="180"
                        className="w-full px-3 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">পূর্বের দাম (ঐচ্ছিক)</label>
                      <input
                        type="number"
                        min={0}
                        value={prodOldPrice}
                        onChange={(e) => setProdOldPrice(e.target.value)}
                        placeholder="220"
                        className="w-full px-3 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">স্টুডিও ছবি বাছাই</label>
                      <select
                        value={
                          STUDIO_IMAGE_PRESETS.some((p) => p.url === prodImageUrl)
                            ? prodImageUrl
                            : 'custom'
                        }
                        onChange={(e) => {
                          if (e.target.value !== 'custom') {
                            setProdImageUrl(e.target.value);
                          }
                        }}
                        className="w-full px-3 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                      >
                        {STUDIO_IMAGE_PRESETS.map((preset) => (
                          <option key={preset.url} value={preset.url}>
                            {preset.label}
                          </option>
                        ))}
                        <option value="custom">কাস্টম HTTPS ছবি লিংক</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">ছবির ফোকাস</label>
                      <select
                        value={prodImageFocal}
                        onChange={(e) => setProdImageFocal(e.target.value as ImageFocal)}
                        className="w-full px-3 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                      >
                        {FOCAL_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="bg-[#F0FDF4] border border-[#BBF7D0] rounded-xl p-4 space-y-3">
                    <label className="block text-sm font-bold">পণ্যের ছবি</label>
                    <div className="flex flex-wrap items-center gap-4">
                      {prodImageUrl && <img src={prodImageUrl} alt="পণ্যের ছবি" className="w-28 h-20 object-cover rounded-lg border border-[#E5E3DC]" />}
                      <label className="px-4 py-2.5 bg-[#15803D] text-white text-sm font-semibold rounded-lg cursor-pointer">
                        {uploadingImage ? 'ছবি উঠছে...' : '📷 মোবাইল/কম্পিউটার থেকে ছবি দিন'}
                        <input type="file" accept="image/*" className="hidden" onChange={(e) => handleProductImageFile(e.target.files?.[0])} />
                      </label>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">অথবা ছবির লিংক (https://)</label>
                      <input type="text" value={prodImageUrl.startsWith('data:') ? '' : prodImageUrl} placeholder="https://..." onChange={(e) => setProdImageUrl(e.target.value)} className="w-full px-3 py-2 bg-white border border-[#E5E3DC] rounded-lg text-xs" />
                    </div>
                  </div>
                  <div className="max-w-xs">
                    <label className="block text-xs font-medium mb-1">স্টক কতটি আছে? (খালি রাখলে শুধু আছে/নেই)</label>
                    <input type="number" min={0} value={prodStock} onChange={(e) => setProdStock(e.target.value)} placeholder="যেমন: ৫০" className="w-full px-3 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm" />
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">সংক্ষিপ্ত বিবরণ</label>
                    <textarea
                      rows={2}
                      value={prodDescription}
                      onChange={(e) => setProdDescription(e.target.value)}
                      className="w-full px-3 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-6 text-sm">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={prodInStock}
                        onChange={(e) => setProdInStock(e.target.checked)}
                        className="accent-[#15803D] w-4 h-4"
                      />
                      <span>স্টকে আছে</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={prodFeatured}
                        onChange={(e) => setProdFeatured(e.target.checked)}
                        className="accent-[#15803D] w-4 h-4"
                      />
                      <span>বিশেষ পণ্য</span>
                    </label>
                  </div>

                  <div className="flex items-center gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={savingProduct}
                      className="px-5 py-2 bg-[#15803D] text-white text-sm font-semibold rounded-lg hover:bg-[#166534] cursor-pointer"
                    >
                      {savingProduct ? 'সংরক্ষণ হচ্ছে...' : 'সংরক্ষণ করুন'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowProductForm(false)}
                      className="px-4 py-2 border border-[#E5E3DC] text-sm rounded-lg hover:bg-[#F2F1EC] cursor-pointer"
                    >
                      বাতিল
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-white border border-[#E5E3DC] rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-[#E5E3DC] bg-[#FAFAF8] text-xs font-semibold text-[#52525B]">
                        <th className="py-3 px-4">পণ্য</th>
                        <th className="py-3 px-4">ক্যাটাগরি</th>
                        <th className="py-3 px-4">ইউনিট</th>
                        <th className="py-3 px-4 text-right">দাম</th>
                        <th className="py-3 px-4">অবস্থা</th>
                        <th className="py-3 px-4 text-right">অ্যাকশন</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2F1EC]">
                      {products.map((prod) => (
                        <tr key={prod.id} className="hover:bg-[#FAFAF8]">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              <div className="w-12 h-9 rounded overflow-hidden bg-[#F2F1EC] shrink-0">
                                <ProductImage
                                  src={prod.imageUrl}
                                  alt={prod.name}
                                  focal={prod.imageFocal}
                                />
                              </div>
                              <span className="font-medium text-[#18181B]">
                                {prod.name}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-[#52525B]">
                            {CATEGORY_LABELS[prod.category]}
                          </td>
                          <td className="py-3 px-4 text-xs text-[#52525B]">
                            {prod.unit}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num font-bold text-[#18181B]">
                            {formatBDT(prod.price)}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            <span
                              className={
                                prod.inStock
                                  ? 'text-[#15803D] font-medium'
                                  : 'text-[#DC2626] font-medium'
                              }
                            >
                              {prod.inStock ? (prod.stock != null ? `স্টকে আছে (${prod.stock}টি)` : 'স্টকে আছে') : 'স্টক শেষ'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditProductForm(prod)}
                                className="p-1.5 text-[#52525B] hover:text-[#18181B] rounded hover:bg-[#F2F1EC] cursor-pointer"
                                aria-label="সম্পাদনা"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              {hasFirestoreProducts && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteProduct(prod.id)}
                                  className="p-1.5 text-[#71717A] hover:text-[#DC2626] rounded hover:bg-[#FEF2F2] cursor-pointer"
                                  aria-label="মুছে ফেলুন"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}


          {/* TAB: THEME */}
          {activeTab === 'theme' && (
            <form onSubmit={handleSaveStoreSettings} className="bg-white border border-[#E5E3DC] rounded-xl p-6 max-w-3xl space-y-5">
              <div>
                <h2 className="text-lg font-bold">থিম কাস্টমাইজ</h2>
                <p className="text-xs text-[#52525B] mt-1">রঙ আর ব্যানার বদলালে ওয়েবসাইটে সাথে সাথে সব কাস্টমার দেখতে পাবেন। কোডে যেতে হবে না।</p>
              </div>
              {storeMessage && <div className="p-3 bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] text-xs rounded-lg">{storeMessage}</div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">প্রধান রঙ (বাটন ইত্যাদি)</label>
                  <div className="flex items-center gap-3">
                    <input type="color" value={storeForm.themeColor || '#15803D'} onChange={(e) => setStoreForm((s) => ({ ...s, themeColor: e.target.value }))} className="w-14 h-11 rounded cursor-pointer" />
                    <span className="text-sm font-mono-num">{storeForm.themeColor || '#15803D'}</span>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">উপরের বার / হেডার রঙ</label>
                  <div className="flex items-center gap-3">
                    <input type="color" value={storeForm.headerColor || '#14532D'} onChange={(e) => setStoreForm((s) => ({ ...s, headerColor: e.target.value }))} className="w-14 h-11 rounded cursor-pointer" />
                    <span className="text-sm font-mono-num">{storeForm.headerColor || '#14532D'}</span>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {[['সবুজ','#15803D','#14532D'],['কমলা','#EA580C','#9A3412'],['নীল','#1D4ED8','#1E3A8A'],['লাল','#DC2626','#7F1D1D'],['বেগুনি','#7C3AED','#4C1D95'],['কালো','#18181B','#000000']].map(([label,tc,hc]) => (
                  <button key={label} type="button" onClick={() => setStoreForm((s) => ({ ...s, themeColor: tc, headerColor: hc }))} className="px-3 py-1.5 text-xs font-semibold text-white rounded-full cursor-pointer" style={{ background: tc }}>{label}</button>
                ))}
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">ব্যানারের বড় লেখা (খালি রাখলে আগেরটাই থাকবে)</label>
                <input type="text" value={storeForm.bannerTitle || ''} onChange={(e) => setStoreForm((s) => ({ ...s, bannerTitle: e.target.value }))} placeholder="যেমন: ঈদের অফার চলছে!" className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">ব্যানারের ছোট লেখা</label>
                <textarea rows={2} value={storeForm.bannerSubtitle || ''} onChange={(e) => setStoreForm((s) => ({ ...s, bannerSubtitle: e.target.value }))} className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm" />
              </div>
              <div className="space-y-3">
                <label className="block text-xs font-medium">ব্যানারের ছবি</label>
                {storeForm.bannerImageUrl && <img src={storeForm.bannerImageUrl} alt="ব্যানার" className="w-full max-w-md h-40 object-cover rounded-lg border border-[#E5E3DC]" />}
                <div className="flex flex-wrap gap-3">
                  <label className="px-4 py-2.5 bg-[#15803D] text-white text-sm font-semibold rounded-lg cursor-pointer">📷 ব্যানারের ছবি দিন<input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setStoreForm((s) => ({ ...s, bannerImageUrl: '' })); if (f) { const url = await fileToCompressedDataUrl(f, 1200); setStoreForm((s) => ({ ...s, bannerImageUrl: url })); } }} /></label>
                  {storeForm.bannerImageUrl && <button type="button" onClick={() => setStoreForm((s) => ({ ...s, bannerImageUrl: '' }))} className="px-4 py-2.5 border border-[#E5E3DC] text-sm rounded-lg cursor-pointer">আগের ব্যানারে ফিরুন</button>}
                </div>
              </div>
              <button type="submit" disabled={savingStore} className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#15803D] text-white text-sm font-semibold rounded-lg disabled:opacity-60 cursor-pointer"><Save className="w-4 h-4" />{savingStore ? 'সেভ হচ্ছে...' : 'থিম সেভ করুন'}</button>
            </form>
          )}

          {/* TAB 4: CONTACT & STORE SETTINGS */}
          {activeTab === 'settings' && (
            <form
              onSubmit={handleSaveStoreSettings}
              className="bg-white border border-[#E5E3DC] rounded-xl p-6 max-w-3xl space-y-5"
            >
              <div>
                <h2 className="text-lg font-bold text-[#18181B]">
                  কন্টাক্ট তথ্য (Gmail ও নাম্বার) ও ডেলিভারি সেটিংস
                </h2>
                <p className="text-xs text-[#52525B] mt-1">
                  এখানে পরিবর্তন করলে ওয়েবসাইটের হেডার, ফুটার কন্টাক্ট এবং অর্ডার ফরমের ডেলিভারি চার্জ সাথে সাথে আপডেট হবে।
                </p>
              </div>

              {storeMessage && (
                <div className="p-3 bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] text-xs rounded-lg flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{storeMessage}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">দোকানের নাম *</label>
                  <input
                    type="text"
                    required
                    value={storeForm.storeName}
                    onChange={(e) =>
                      setStoreForm((s) => ({ ...s, storeName: e.target.value }))
                    }
                    className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">যোগাযোগের Gmail *</label>
                  <input
                    type="email"
                    required
                    value={storeForm.contactEmail}
                    onChange={(e) =>
                      setStoreForm((s) => ({ ...s, contactEmail: e.target.value }))
                    }
                    className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">যোগাযোগের মোবাইল নম্বর *</label>
                  <input
                    type="text"
                    required
                    value={storeForm.contactPhone}
                    onChange={(e) =>
                      setStoreForm((s) => ({ ...s, contactPhone: e.target.value }))
                    }
                    className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">হোয়াটসঅ্যাপ নম্বর</label>
                  <input
                    type="text"
                    value={storeForm.whatsappNumber}
                    onChange={(e) =>
                      setStoreForm((s) => ({ ...s, whatsappNumber: e.target.value }))
                    }
                    className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm font-mono-num"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">🔔 অর্ডার নোটিফিকেশনের WhatsApp নম্বর</label>
                <input
                  type="text"
                  value={storeForm.notificationWhatsappNumber || ''}
                  onChange={(e) =>
                    setStoreForm((s) => ({ ...s, notificationWhatsappNumber: e.target.value }))
                  }
                  placeholder="যেমন: 01707-128451"
                  className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm font-mono-num"
                />
                <p className="text-[11px] text-[#71717A] mt-1">
                  এই নম্বরটা সংরক্ষণ থাকবে। অটোমেটিক WhatsApp মেসেজ পাঠাতে WhatsApp Business API লাগে — সেটা চালু হলে এই নম্বরেই অর্ডারের খবর যাবে। এখন অর্ডার এলে ডিভাইস নোটিফিকেশন আসবে, আর অর্ডার তালিকা থেকে ক্রেতাকে WhatsApp মেসেজ পাঠাতে পারবেন।
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">ঢাকার ভেতরে ডেলিভারি চার্জ (৳)</label>
                  <input
                    type="number"
                    min={0}
                    value={storeForm.dhakaDeliveryFee}
                    onChange={(e) =>
                      setStoreForm((s) => ({
                        ...s,
                        dhakaDeliveryFee: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">ঢাকার বাইরে ডেলিভারি চার্জ (৳)</label>
                  <input
                    type="number"
                    min={0}
                    value={storeForm.outsideDeliveryFee}
                    onChange={(e) =>
                      setStoreForm((s) => ({
                        ...s,
                        outsideDeliveryFee: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm font-mono-num"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">দোকানের ঠিকানা *</label>
                <input
                  type="text"
                  required
                  value={storeForm.address}
                  onChange={(e) =>
                    setStoreForm((s) => ({ ...s, address: e.target.value }))
                  }
                  className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">সেবা প্রদানের সময়সূচি</label>
                <input
                  type="text"
                  value={storeForm.businessHours}
                  onChange={(e) =>
                    setStoreForm((s) => ({ ...s, businessHours: e.target.value }))
                  }
                  className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">স্টোর বিবরণ / ট্যাগলাইন</label>
                <input
                  type="text"
                  value={storeForm.tagline}
                  onChange={(e) =>
                    setStoreForm((s) => ({ ...s, tagline: e.target.value }))
                  }
                  className="w-full px-3.5 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={savingStore}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#15803D] text-white text-sm font-semibold rounded-lg hover:bg-[#166534] disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {savingStore ? 'সংরক্ষণ হচ্ছে...' : 'কন্টাক্ট ও সেটিংস সেভ করুন'}
              </button>
            </form>
          )}
        </main>
      </div>
    </div>
  );
}
