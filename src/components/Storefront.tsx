import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  Clock,
  Mail,
  MapPin,
  Menu,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  HERO_IMAGE,
  formatBDT,
} from '../data/catalog';
import {
  CartItem,
  DeliveryZone,
  Order,
  PaymentMethod,
  PixelSettings,
  Product,
  ProductCategory,
  StoreSettings,
} from '../types';
import { ProductImage } from './ProductImage';

// Shop assistant chat — lazy so it never slows the first paint.
const ShopAssistant = lazy(() =>
  import('./ShopAssistant').then((m) => ({ default: m.ShopAssistant })),
);

interface StorefrontProps {
  products: Product[];
  loadingProducts: boolean;
  storeSettings: StoreSettings;
  pixelSettings: PixelSettings;
  cart: CartItem[];
  onAddToCart: (product: Product, qty?: number) => void;
  onUpdateCartQty: (productId: string, qty: number) => void;
  onRemoveFromCart: (productId: string) => void;
  onClearCart: () => void;
  onTrackEvent: (
    eventName: 'PageView' | 'ViewContent' | 'AddToCart' | 'InitiateCheckout' | 'Purchase',
    payload: Record<string, unknown>,
  ) => void;
  onOpenAdmin: () => void;
}

export function Storefront({
  products,
  loadingProducts,
  storeSettings,
  cart,
  onAddToCart,
  onUpdateCartQty,
  onRemoveFromCart,
  onClearCart,
  onTrackEvent,
}: StorefrontProps) {
  const [selectedCategory, setSelectedCategory] = useState<'all' | ProductCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [cartOpen, setCartOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [quickViewProduct, setQuickViewProduct] = useState<Product | null>(null);
  const [quickViewQty, setQuickViewQty] = useState(1);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Order form state
  const [quickPickProductId, setQuickPickProductId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [deliveryZone, setDeliveryZone] = useState<DeliveryZone>('dhaka_inside');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cod');
  const [notes, setNotes] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [checkoutStartedTracked, setCheckoutStartedTracked] = useState(false);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      const matchesCat = selectedCategory === 'all' || p.category === selectedCategory;
      const matchesQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        CATEGORY_LABELS[p.category].toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });
  }, [products, selectedCategory, searchQuery]);

  const totalItemsInCart = useMemo(
    () => cart.reduce((acc, item) => acc + item.quantity, 0),
    [cart],
  );

  const subtotal = useMemo(
    () => cart.reduce((acc, item) => acc + item.product.price * item.quantity, 0),
    [cart],
  );

  const deliveryFee =
    cart.length === 0
      ? 0
      : deliveryZone === 'dhaka_inside'
        ? storeSettings.dhakaDeliveryFee
        : storeSettings.outsideDeliveryFee;

  const grandTotal = subtotal + deliveryFee;

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 2600);
  };

  const handleAdd = (product: Product, openOrderSection = false, qty = 1) => {
    if (!product.inStock) return;
    onAddToCart(product, qty);
    onTrackEvent('AddToCart', {
      content_ids: [product.id],
      content_name: product.name,
      content_type: 'product',
      value: product.price * qty,
    });
    showToast(`"${product.name}" ব্যাগে যোগ করা হয়েছে`);
    if (openOrderSection) {
      const el = document.getElementById('order-form');
      el?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleOpenProduct = (product: Product) => {
    setQuickViewQty(1);
    setQuickViewProduct(product);
    onTrackEvent('ViewContent', {
      content_ids: [product.id],
      content_name: product.name,
      content_category: CATEGORY_LABELS[product.category],
      value: product.price,
    });
  };

  const handleCheckoutFocus = () => {
    if (!checkoutStartedTracked && cart.length > 0) {
      setCheckoutStartedTracked(true);
      onTrackEvent('InitiateCheckout', {
        num_items: totalItemsInCart,
        value: grandTotal,
        content_name: `${totalItemsInCart}টি পণ্য`,
      });
    }
  };

  const handleQuickPickAdd = () => {
    const targetId = quickPickProductId || products.find((p) => p.inStock)?.id;
    if (!targetId) return;
    const found = products.find((p) => p.id === targetId);
    if (found) {
      handleAdd(found, false);
    }
  };

  const phoneDigits = storeSettings.contactPhone.replace(/[^\d]/g, '');
  const phoneHref = `tel:+88${phoneDigits.replace(/^88/, '')}`;
  const whatsappDigits = (storeSettings.whatsappNumber || storeSettings.contactPhone)
    .replace(/[^\d]/g, '')
    .replace(/^0/, '880');
  const whatsappHref = (message: string) =>
    `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(message)}`;

  // Product detail: lock background scroll and allow Escape to close.
  useEffect(() => {
    if (!quickViewProduct) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuickViewProduct(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [quickViewProduct]);

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError(null);

    if (cart.length === 0) {
      setOrderError('অনুগ্রহ করে অর্ডার করার আগে কমপক্ষে একটি পণ্য যোগ করুন।');
      return;
    }

    const cleanName = customerName.trim();
    const cleanPhone = customerPhone.trim();
    const cleanEmail = customerEmail.trim();
    const cleanAddress = deliveryAddress.trim();
    const cleanNotes = notes.trim();

    if (cleanName.length < 2) {
      setOrderError('আপনার পূর্ণ নাম লিখুন (কমপক্ষে ২ অক্ষর)।');
      return;
    }
    if (cleanPhone.length < 6) {
      setOrderError('সঠিক মোবাইল নম্বর লিখুন।');
      return;
    }
    if (cleanAddress.length < 5) {
      setOrderError('বিস্তারিত ডেলিভারি ঠিকানা লিখুন।');
      return;
    }

    setSubmittingOrder(true);
    const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const orderNumber = `NB-${Math.floor(100000 + Math.random() * 900000)}`;

    const lineItems = cart.slice(0, 50).map((item) => ({
      productId: item.product.id,
      name: item.product.name.slice(0, 120),
      unit: item.product.unit.slice(0, 40),
      price: item.product.price,
      quantity: item.quantity,
    }));

    const payload: Record<string, unknown> = {
      orderNumber,
      customerName: cleanName.slice(0, 100),
      customerPhone: cleanPhone.slice(0, 25),
      deliveryAddress: cleanAddress.slice(0, 300),
      deliveryZone,
      deliveryFee,
      paymentMethod,
      items: lineItems,
      subtotal,
      total: grandTotal,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (cleanEmail) {
      payload.customerEmail = cleanEmail.slice(0, 120);
    }
    if (cleanNotes) {
      payload.notes = cleanNotes.slice(0, 300);
    }

    try {
      await setDoc(doc(db, 'orders', orderId), payload);
      onTrackEvent('Purchase', {
        value: grandTotal,
        currency: 'BDT',
        orderNumber,
        num_items: totalItemsInCart,
        content_ids: lineItems.map((i) => i.productId),
      });

      setConfirmedOrder({
        id: orderId,
        orderNumber,
        customerName: cleanName,
        customerPhone: cleanPhone,
        customerEmail: cleanEmail || undefined,
        deliveryAddress: cleanAddress,
        deliveryZone,
        deliveryFee,
        paymentMethod,
        notes: cleanNotes || undefined,
        items: lineItems,
        subtotal,
        total: grandTotal,
        status: 'pending',
      });

      onClearCart();
      setCustomerName('');
      setCustomerPhone('');
      setCustomerEmail('');
      setDeliveryAddress('');
      setNotes('');
      setCheckoutStartedTracked(false);
    } catch (err) {
      setOrderError('অর্ডার জমা দিতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
      handleFirestoreError(err, OperationType.CREATE, `orders/${orderId}`);
    } finally {
      setSubmittingOrder(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#18181B]">
      {/* Top info bar */}
      <div className="text-white text-xs" style={{ background: storeSettings.headerColor || '#14532D' }}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex items-center justify-between gap-4">
          <span className="truncate">
            সারা বাংলাদেশে হোম ডেলিভারি · ক্যাশ অন ডেলিভারি সুবিধা
          </span>
          <a
            href={phoneHref}
            className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0 hover:underline underline-offset-4"
          >
            <Phone className="w-3.5 h-3.5" />
            <span className="font-mono-num">{storeSettings.contactPhone}</span>
          </a>
        </div>
      </div>

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-40 bg-[#FAFAF8]/95 backdrop-blur-sm border-b border-[#E5E3DC]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Logo */}
          <a
            href="#top"
            aria-label="গ্রামীণ বাজার"
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <svg viewBox="0 0 64 64" className="w-10 h-10 shrink-0" aria-hidden="true">
              <path d="M14 30Q32 4 50 30" fill="none" stroke="#D95D00" strokeWidth="3.4" strokeLinecap="round" />
              <circle cx="21" cy="26" r="5.5" fill="#E65100" />
              <circle cx="32" cy="21" r="6.5" fill="#B97E00" />
              <circle cx="43" cy="26" r="5.5" fill="#0E7A3E" />
              <path d="M32 15C31 9 27.5 5.5 22.5 4.5 23 10 26.5 14 32 15Z" fill="#063F2A" />
              <path d="M8 33H56" fill="none" stroke="#063F2A" strokeWidth="4" strokeLinecap="round" />
              <path d="M12 37H52L47 56Q32 60 17 56Z" fill="#0A5C36" fillOpacity="0.10" stroke="#075E3B" strokeWidth="3.4" strokeLinejoin="round" />
              <path d="M22 37L24 57M32 37V58M42 37L40 57" fill="none" stroke="#9A6B00" strokeWidth="2" />
              <path d="M14.5 45Q32 48.5 49.5 45M16 51.5Q32 55 48 51.5" fill="none" stroke="#9A6B00" strokeWidth="2" fillRule="evenodd" />
            </svg>
            <span className="flex flex-col">
              <span className="font-display text-[20px] sm:text-[22px] font-bold leading-none tracking-tight">
                <span className="text-[#063F2A]">Gramen</span>
                <span className="text-[#B45309]">-Bazar</span>
              </span>
              <span
                aria-hidden="true"
                className="mt-1.5 h-[3px] w-full rounded-full"
                style={{ background: 'linear-gradient(90deg, #D95D00 0%, #B97E00 55%, #E65100 100%)' }}
              />
              <span className="text-[10px] font-semibold tracking-wide text-[#075E3B] mt-1">
                গ্রামীণ বাজার
              </span>
            </span>
          </a>

          {/* Zone 2: 5 Single-Line Text Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#52525B]">
            <a
              href="#catalog"
              className="hover:text-[#18181B] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              পণ্যসমূহ
            </a>
            <a
              href="#categories"
              className="hover:text-[#18181B] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              ক্যাটাগরি
            </a>
            <a
              href="#order-form"
              className="hover:text-[#18181B] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              অর্ডার ফরম
            </a>
            <a
              href="#contact"
              className="hover:text-[#18181B] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              যোগাযোগ
            </a>
          </nav>

          {/* Zone 3: 1 Primary Action Button */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#15803D] text-white text-sm font-medium rounded-lg hover:bg-[#166534] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>ব্যাগ</span>
              <span className="font-mono-num text-xs bg-white/15 px-1.5 py-0.5 rounded">
                {totalItemsInCart}
              </span>
            </button>

            <button
              type="button"
              aria-label="মেনু খুলুন"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="md:hidden p-2 rounded-lg border border-[#E5E3DC] text-[#18181B] hover:bg-[#F2F1EC]"
            >
              {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileNavOpen && (
          <div className="md:hidden border-t border-[#E5E3DC] bg-white px-4 py-3 flex flex-col gap-2 text-sm font-medium">
            <a
              href="#catalog"
              onClick={() => setMobileNavOpen(false)}
              className="py-2 text-[#18181B] border-b border-[#F2F1EC]"
            >
              পণ্যসমূহ
            </a>
            <a
              href="#categories"
              onClick={() => setMobileNavOpen(false)}
              className="py-2 text-[#18181B] border-b border-[#F2F1EC]"
            >
              ক্যাটাগরি
            </a>
            <a
              href="#order-form"
              onClick={() => setMobileNavOpen(false)}
              className="py-2 text-[#18181B] border-b border-[#F2F1EC]"
            >
              অর্ডার ফরম
            </a>
            <a
              href="#contact"
              onClick={() => setMobileNavOpen(false)}
              className="py-2 text-[#18181B] border-b border-[#F2F1EC]"
            >
              যোগাযোগ
            </a>
            <a
              href={phoneHref}
              className="py-2 text-[#15803D] font-semibold inline-flex items-center gap-2"
            >
              <Phone className="w-4 h-4" />
              কল করুন: <span className="font-mono-num">{storeSettings.contactPhone}</span>
            </a>
          </div>
        )}
      </header>

      {/* Subtle Toast */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#18181B] text-white text-sm px-4 py-3 rounded-lg shadow-lg flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      <main id="top">
        {/* Section 1: Storefront Hero */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-14 lg:pt-12 lg:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center py-2">
              <p className="text-xs font-medium text-[#15803D] tracking-wide mb-3">
                {storeSettings.storeName} · তাজা ও নিত্যপ্রয়োজনীয় বাজার
              </p>
              <h1
                className="font-display font-bold text-[#18181B] leading-[1.18] tracking-tight mb-4"
                style={{
                  fontSize: 'clamp(2rem, 3.6vw, 3.25rem)',
                  textWrap: 'balance',
                }}
              >
                {storeSettings.bannerTitle || 'প্রতিদিনের তাজা ফলমূল, বাজার সদাই ও পোশাক এক ঠিকানায়'}
              </h1>
              <p className="text-base text-[#52525B] leading-relaxed max-w-xl mb-7">
                {storeSettings.bannerSubtitle || 'বাছাইকৃত মৌসুমি ফল, পদ্মার ইলিশ, মিনিকেট চাল, ফার্মের ডিম, কাঁচা মরিচ, সবজি থেকে শুরু করে দৈনন্দিন ব্যবহারের সামগ্রী, কাপড়চোপড়, জুতা ও ব্যাগ—সবকিছু সরাসরি বাসায় ডেলিভারি।'}
              </p>

              <div className="flex flex-wrap items-center gap-4 mb-8">
                <a
                  href="#order-form"
                  className="inline-flex items-center justify-center px-6 py-3 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
                  style={{ background: storeSettings.themeColor || '#15803D' }}
                >
                  সরাসরি অর্ডার করুন
                </a>
                <a
                  href="#catalog"
                  className="inline-flex items-center justify-center px-5 py-3 bg-white border border-[#E5E3DC] text-[#18181B] text-sm font-medium rounded-lg hover:bg-[#F2F1EC] transition-colors whitespace-nowrap shrink-0"
                >
                  সকল পণ্য দেখুন
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#52525B] pt-5 border-t border-[#E5E3DC]">
                <span>ক্যাশ অন ডেলিভারি সুবিধা</span>
                <span aria-hidden="true">·</span>
                <span>বিকাশ ও নগদ পেমেন্ট</span>
                <span aria-hidden="true">·</span>
                <span>সারা বাংলাদেশে হোম ডেলিভারি</span>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[280px] sm:min-h-[360px] lg:min-h-[420px] rounded-xl overflow-hidden border border-[#E5E3DC] bg-[#F2F1EC]">
                <img
                  src={storeSettings.bannerImageUrl || HERO_IMAGE}
                  alt="তাজা ফলমূল, কাঁচা মরিচ, ফুলকপি, চাল ও প্রতিদিনের বাজার"
                  fetchPriority="high"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Delivery & payment assurance */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-12">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-[#E5E3DC] rounded-xl p-5 flex gap-3.5">
              <Truck className="w-6 h-6 text-[#15803D] shrink-0" strokeWidth={1.75} />
              <div>
                <h3 className="text-sm font-bold text-[#18181B] mb-1">হোম ডেলিভারি</h3>
                <p className="text-sm text-[#52525B] leading-relaxed">
                  ঢাকার ভেতরে ডেলিভারি চার্জ{' '}
                  <span className="font-mono-num font-medium text-[#18181B]">
                    {formatBDT(storeSettings.dhakaDeliveryFee)}
                  </span>
                  , ঢাকার বাইরে{' '}
                  <span className="font-mono-num font-medium text-[#18181B]">
                    {formatBDT(storeSettings.outsideDeliveryFee)}
                  </span>
                  ।
                </p>
              </div>
            </div>
            <div className="bg-white border border-[#E5E3DC] rounded-xl p-5 flex gap-3.5">
              <Banknote className="w-6 h-6 text-[#15803D] shrink-0" strokeWidth={1.75} />
              <div>
                <h3 className="text-sm font-bold text-[#18181B] mb-1">ক্যাশ অন ডেলিভারি</h3>
                <p className="text-sm text-[#52525B] leading-relaxed">
                  পণ্য হাতে পেয়ে টাকা পরিশোধ করুন। বিকাশ ও নগদেও পেমেন্ট করা যায়।
                </p>
              </div>
            </div>
            <div className="bg-white border border-[#E5E3DC] rounded-xl p-5 flex gap-3.5">
              <ShieldCheck className="w-6 h-6 text-[#15803D] shrink-0" strokeWidth={1.75} />
              <div>
                <h3 className="text-sm font-bold text-[#18181B] mb-1">পণ্য চেক করে নিন</h3>
                <p className="text-sm text-[#52525B] leading-relaxed">
                  ডেলিভারির সময় পণ্য দেখে নিন। কোনো সমস্যা হলে সাথে সাথে কল করুন:{' '}
                  <a href={phoneHref} className="font-mono-num font-medium text-[#15803D] hover:underline">
                    {storeSettings.contactPhone}
                  </a>
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Category Filter & Product Catalog */}
        <section
          id="catalog"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 border-t border-[#E5E3DC]"
        >
          <div id="categories" className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#18181B] mb-1.5">
                আমাদের সকল পণ্য ও মূল্যতালিকা
              </h2>
              <p className="text-sm text-[#52525B]">
                প্রতিটি পণ্যের সাথে সঠিক দাম দেওয়া আছে—পছন্দের পণ্য ব্যাগে যোগ করুন অথবা সরাসরি অর্ডার করুন।
              </p>
            </div>

            <div className="relative w-full lg:w-72 shrink-0">
              <Search className="w-4 h-4 text-[#52525B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="পণ্য খুঁজুন (যেমন: আম, ডিম, ইলিশ)..."
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-[#E5E3DC] rounded-lg text-sm text-[#18181B] placeholder:text-[#71717A] focus:outline-none focus:border-[#15803D]"
              />
            </div>
          </div>

          {/* Interactive Category Segmented Tabs */}
          <div className="flex items-center gap-1.5 p-1.5 bg-[#F2F1EC] rounded-xl overflow-x-auto mb-8">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedCategory === 'all'
                  ? 'bg-white text-[#18181B] shadow-xs'
                  : 'text-[#52525B] hover:text-[#18181B]'
              }`}
            >
              সব পণ্য ({products.length})
            </button>
            {CATEGORY_ORDER.map((cat) => {
              const count = products.filter((p) => p.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedCategory === cat
                      ? 'bg-white text-[#18181B] shadow-xs'
                      : 'text-[#52525B] hover:text-[#18181B]'
                  }`}
                >
                  {CATEGORY_LABELS[cat]} ({count})
                </button>
              );
            })}
          </div>

          {/* Product Grid */}
          {loadingProducts ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="bg-white border border-[#E5E3DC] rounded-xl overflow-hidden animate-pulse"
                >
                  <div className="aspect-[4/3] bg-[#F2F1EC]" />
                  <div className="p-5 space-y-3">
                    <div className="h-3 w-28 bg-[#F2F1EC] rounded" />
                    <div className="h-5 w-3/4 bg-[#F2F1EC] rounded" />
                    <div className="h-4 w-full bg-[#F2F1EC] rounded" />
                    <div className="h-9 w-full bg-[#F2F1EC] rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="bg-white border border-[#E5E3DC] rounded-xl p-12 text-center">
              <p className="text-base font-semibold text-[#18181B] mb-2">
                কোনো পণ্য পাওয়া যায়নি
              </p>
              <p className="text-sm text-[#52525B] mb-5">
                অন্য ক্যাটাগরি নির্বাচন করুন অথবা সার্চ শব্দ পরিবর্তন করে দেখুন।
              </p>
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('all');
                  setSearchQuery('');
                }}
                className="px-4 py-2 bg-[#15803D] text-white text-sm font-medium rounded-lg hover:bg-[#166534]"
              >
                সব পণ্য দেখুন
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredProducts.map((product) => (
                <article
                  key={product.id}
                  className="group bg-white border border-[#E5E3DC] rounded-xl overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenProduct(product)}
                    className="aspect-[4/3] w-full overflow-hidden bg-[#F2F1EC] block text-left cursor-pointer"
                  >
                    <ProductImage
                      src={product.imageUrl}
                      alt={product.name}
                      focal={product.imageFocal}
                      className="group-hover:scale-[1.03]"
                    />
                  </button>

                  <div className="p-5 flex-1 flex flex-col">
                    <div className="flex items-center gap-2 text-xs text-[#52525B] mb-1.5">
                      <span>{CATEGORY_LABELS[product.category]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{product.unit}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenProduct(product)}
                      className="text-left cursor-pointer"
                    >
                      <h3 className="text-[17px] font-semibold text-[#18181B] group-hover:text-[#15803D] transition-colors mb-1.5">
                        {product.name}
                      </h3>
                    </button>

                    <p className="text-sm text-[#52525B] line-clamp-2 mb-2">
                      {product.description}
                    </p>
                    <button
                      type="button"
                      onClick={() => handleOpenProduct(product)}
                      className="text-left text-sm font-medium text-[#15803D] hover:underline underline-offset-4 mb-4 flex-1 cursor-pointer"
                    >
                      ছবি ও বিস্তারিত দেখুন →
                    </button>

                    <div className="flex items-baseline justify-between gap-2 mb-4 pt-3 border-t border-[#F2F1EC]">
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono-num text-xl font-bold text-[#18181B]">
                          {formatBDT(product.price)}
                        </span>
                        {product.oldPrice && product.oldPrice > product.price ? (
                          <span className="font-mono-num text-xs text-[#71717A] line-through">
                            {formatBDT(product.oldPrice)}
                          </span>
                        ) : null}
                      </div>
                      <span
                        className={`text-xs font-medium ${
                          product.inStock ? 'text-[#15803D]' : 'text-[#DC2626]'
                        }`}
                      >
                        {product.inStock ? 'স্টকে আছে' : 'স্টক শেষ'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={!product.inStock}
                        onClick={() => handleAdd(product, false)}
                        className="px-3 py-2.5 bg-[#15803D] text-white text-sm font-medium rounded-lg hover:bg-[#166534] disabled:bg-[#E5E3DC] disabled:text-[#71717A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        ব্যাগে যোগ করুন
                      </button>
                      <button
                        type="button"
                        disabled={!product.inStock}
                        onClick={() => handleAdd(product, true)}
                        className="px-3 py-2.5 bg-white border border-[#E5E3DC] text-[#18181B] text-sm font-medium rounded-lg hover:bg-[#F2F1EC] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        অর্ডার করুন
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Section 3: Direct On-Page Order Form */}
        <section
          id="order-form"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 border-t border-[#E5E3DC]"
        >
          <div className="mb-8">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#18181B] mb-2">
              সরাসরি অর্ডার ফরম
            </h2>
            <p className="text-sm text-[#52525B]">
              পণ্য বাছাই করে আপনার নাম, মোবাইল নম্বর ও ঠিকানা লিখে অর্ডার কনফার্ম করুন। ক্যাশ অন ডেলিভারি ও মোবাইল পেমেন্টের সুবিধা রয়েছে।
            </p>
          </div>

          {confirmedOrder ? (
            <div className="bg-white border border-[#E5E3DC] rounded-xl p-6 sm:p-8 max-w-2xl">
              <div className="flex items-start gap-3 mb-5">
                <CheckCircle2 className="w-7 h-7 text-[#15803D] shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-medium text-[#15803D] mb-1">
                    অর্ডার সফলভাবে গৃহীত হয়েছে
                  </p>
                  <h3 className="text-xl font-bold text-[#18181B]">
                    অর্ডার নম্বর #{confirmedOrder.orderNumber}
                  </h3>
                </div>
              </div>

              <div className="border-t border-b border-[#E5E3DC] py-4 mb-5 space-y-2 text-sm">
                <div className="flex justify-between gap-4">
                  <span className="text-[#52525B]">ক্রেতার নাম:</span>
                  <span className="font-medium text-[#18181B]">{confirmedOrder.customerName}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-[#52525B]">মোবাইল নম্বর:</span>
                  <span className="font-mono-num text-[#18181B]">{confirmedOrder.customerPhone}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-[#52525B]">ঠিকানা:</span>
                  <span className="text-right text-[#18181B]">{confirmedOrder.deliveryAddress}</span>
                </div>
                <div className="flex justify-between gap-4 pt-2 border-t border-[#F2F1EC]">
                  <span className="font-semibold text-[#18181B]">সর্বমোট মূল্য:</span>
                  <span className="font-mono-num text-base font-bold text-[#15803D]">
                    {formatBDT(confirmedOrder.total)}
                  </span>
                </div>
              </div>

              <p className="text-sm text-[#52525B] mb-5">
                আমাদের প্রতিনিধি শীঘ্রই আপনার মোবাইল নম্বরে কল করে ডেলিভারি নিশ্চিত করবেন। যেকোনো প্রয়োজনে যোগাযোগ করুন:{' '}
                <span className="font-mono-num font-medium text-[#18181B]">
                  {storeSettings.contactPhone}
                </span>
              </p>

              <button
                type="button"
                onClick={() => setConfirmedOrder(null)}
                className="px-5 py-2.5 bg-[#15803D] text-white text-sm font-medium rounded-lg hover:bg-[#166534] transition-colors cursor-pointer"
              >
                নতুন আরেকটি অর্ডার করুন
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Order Summary & Quick Product Picker */}
              <div className="lg:col-span-5 bg-white border border-[#E5E3DC] rounded-xl p-6">
                <h3 className="text-lg font-bold text-[#18181B] mb-4">
                  ১. আপনার নির্বাচিত পণ্যসমূহ
                </h3>

                {/* Direct product selector inside Order Form */}
                <div className="flex gap-2 mb-5 pb-5 border-b border-[#E5E3DC]">
                  <select
                    aria-label="পণ্য নির্বাচন করুন"
                    value={quickPickProductId}
                    onChange={(e) => setQuickPickProductId(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-2 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm text-[#18181B] focus:outline-none focus:border-[#15803D]"
                  >
                    <option value="">তালিকা থেকে পণ্য বেছে নিন...</option>
                    {products
                      .filter((p) => p.inStock)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.unit}) — {formatBDT(p.price)}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleQuickPickAdd}
                    className="px-4 py-2 bg-[#18181B] text-white text-sm font-medium rounded-lg hover:bg-[#27272A] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    যোগ করুন
                  </button>
                </div>

                {cart.length === 0 ? (
                  <div className="py-8 text-center text-sm text-[#52525B]">
                    এখনো কোনো পণ্য যোগ করা হয়নি। উপরের তালিকা বা ক্যাটালগ থেকে পণ্য যোগ করুন।
                  </div>
                ) : (
                  <div className="space-y-3 mb-5">
                    {cart.map((item) => (
                      <div
                        key={item.product.id}
                        className="flex items-center justify-between gap-3 py-2.5 border-b border-[#F2F1EC] last:border-b-0"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[#18181B] truncate">
                            {item.product.name}
                          </p>
                          <p className="text-xs text-[#52525B] font-mono-num">
                            {formatBDT(item.product.price)} × {item.quantity} ({item.product.unit})
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            aria-label="পরিমাণ কমান"
                            onClick={() =>
                              onUpdateCartQty(item.product.id, item.quantity - 1)
                            }
                            className="w-7 h-7 flex items-center justify-center border border-[#E5E3DC] rounded-md hover:bg-[#F2F1EC] cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="font-mono-num text-sm w-6 text-center">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            aria-label="পরিমাণ বাড়ান"
                            onClick={() =>
                              onUpdateCartQty(item.product.id, item.quantity + 1)
                            }
                            className="w-7 h-7 flex items-center justify-center border border-[#E5E3DC] rounded-md hover:bg-[#F2F1EC] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="মুছে ফেলুন"
                            onClick={() => onRemoveFromCart(item.product.id)}
                            className="p-1.5 text-[#71717A] hover:text-[#DC2626] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-4 border-t border-[#E5E3DC] space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-[#52525B]">পণ্যের মোট দাম:</span>
                    <span className="font-mono-num font-medium text-[#18181B]">
                      {formatBDT(subtotal)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#52525B]">ডেলিভারি চার্জ:</span>
                    <span className="font-mono-num font-medium text-[#18181B]">
                      {formatBDT(deliveryFee)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-[#F2F1EC] text-base font-bold">
                    <span className="text-[#18181B]">সর্বমোট পরিশোধযোগ্য:</span>
                    <span className="font-mono-num text-[#15803D]">
                      {formatBDT(grandTotal)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Customer Checkout Details Form */}
              <form
                onSubmit={handleSubmitOrder}
                onFocus={handleCheckoutFocus}
                className="lg:col-span-7 bg-white border border-[#E5E3DC] rounded-xl p-6 space-y-5"
              >
                <h3 className="text-lg font-bold text-[#18181B]">
                  ২. ডেলিভারি তথ্য দিন
                </h3>

                {orderError && (
                  <div className="p-3.5 bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-sm rounded-lg">
                    {orderError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="order-name"
                      className="block text-sm font-medium text-[#18181B] mb-1.5"
                    >
                      আপনার নাম *
                    </label>
                    <input
                      id="order-name"
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="যেমন: মো. করিম উদ্দিন"
                      className="w-full px-3.5 py-2.5 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm focus:outline-none focus:border-[#15803D]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="order-phone"
                      className="block text-sm font-medium text-[#18181B] mb-1.5"
                    >
                      মোবাইল নম্বর *
                    </label>
                    <input
                      id="order-phone"
                      type="tel"
                      required
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="017XXXXXXXX"
                      className="w-full px-3.5 py-2.5 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm font-mono-num focus:outline-none focus:border-[#15803D]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="order-email"
                      className="block text-sm font-medium text-[#18181B] mb-1.5"
                    >
                      জিমেইল / ইমেইল (ঐচ্ছিক)
                    </label>
                    <input
                      id="order-email"
                      type="email"
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="example@gmail.com"
                      className="w-full px-3.5 py-2.5 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm focus:outline-none focus:border-[#15803D]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="order-zone"
                      className="block text-sm font-medium text-[#18181B] mb-1.5"
                    >
                      ডেলিভারি এলাকা *
                    </label>
                    <select
                      id="order-zone"
                      value={deliveryZone}
                      onChange={(e) => setDeliveryZone(e.target.value as DeliveryZone)}
                      className="w-full px-3.5 py-2.5 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm focus:outline-none focus:border-[#15803D]"
                    >
                      <option value="dhaka_inside">
                        ঢাকার ভেতরে ({formatBDT(storeSettings.dhakaDeliveryFee)})
                      </option>
                      <option value="dhaka_outside">
                        ঢাকার বাইরে ({formatBDT(storeSettings.outsideDeliveryFee)})
                      </option>
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="order-address"
                    className="block text-sm font-medium text-[#18181B] mb-1.5"
                  >
                    সম্পূর্ণ ডেলিভারি ঠিকানা *
                  </label>
                  <textarea
                    id="order-address"
                    rows={2}
                    required
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    placeholder="বাড়ি নং, রোড নং, এলাকা, থানা ও জেলার নাম লিখুন..."
                    className="w-full px-3.5 py-2.5 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm focus:outline-none focus:border-[#15803D]"
                  />
                </div>

                <div>
                  <span className="block text-sm font-medium text-[#18181B] mb-2">
                    পেমেন্ট মাধ্যম
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {(
                      [
                        { id: 'cod', label: 'ক্যাশ অন ডেলিভারি' },
                        { id: 'bkash', label: 'বিকাশ (bKash)' },
                        { id: 'nagad', label: 'নগদ (Nagad)' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPaymentMethod(opt.id)}
                        className={`px-3.5 py-2.5 text-sm font-medium rounded-lg border text-center transition-colors cursor-pointer ${
                          paymentMethod === opt.id
                            ? 'bg-[#15803D]/8 border-[#15803D] text-[#15803D]'
                            : 'bg-[#FAFAF8] border-[#E5E3DC] text-[#52525B] hover:text-[#18181B]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="order-notes"
                    className="block text-sm font-medium text-[#18181B] mb-1.5"
                  >
                    অতিরিক্ত নির্দেশনা (ঐচ্ছিক)
                  </label>
                  <input
                    id="order-notes"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="যেমন: বিকাল ৫টার পর ডেলিভারি দিলে ভালো হয়"
                    className="w-full px-3.5 py-2.5 bg-[#FAFAF8] border border-[#E5E3DC] rounded-lg text-sm focus:outline-none focus:border-[#15803D]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submittingOrder}
                  className="w-full py-3.5 bg-[#15803D] text-white text-base font-semibold rounded-lg hover:bg-[#166534] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {submittingOrder
                    ? 'অর্ডার পাঠানো হচ্ছে...'
                    : `অর্ডার কনফার্ম করুন (${formatBDT(grandTotal)})`}
                </button>
              </form>
            </div>
          )}
        </section>
      </main>

      {/* Section 4: Contact & Footer */}
      <footer
        id="contact"
        className="bg-white border-t border-[#E5E3DC] mt-8"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 pb-10 border-b border-[#E5E3DC]">
            <div className="md:col-span-5">
              <a
                href="#top"
                aria-label="গ্রামীণ বাজার"
                className="flex items-center gap-2.5 whitespace-nowrap shrink-0 mb-3 w-fit"
              >
                <svg viewBox="0 0 64 64" className="w-11 h-11 shrink-0" aria-hidden="true">
                  <path d="M14 30Q32 4 50 30" fill="none" stroke="#D95D00" strokeWidth="3.4" strokeLinecap="round" />
                  <circle cx="21" cy="26" r="5.5" fill="#E65100" />
                  <circle cx="32" cy="21" r="6.5" fill="#B97E00" />
                  <circle cx="43" cy="26" r="5.5" fill="#0E7A3E" />
                  <path d="M32 15C31 9 27.5 5.5 22.5 4.5 23 10 26.5 14 32 15Z" fill="#063F2A" />
                  <path d="M8 33H56" fill="none" stroke="#063F2A" strokeWidth="4" strokeLinecap="round" />
                  <path d="M12 37H52L47 56Q32 60 17 56Z" fill="#0A5C36" fillOpacity="0.10" stroke="#075E3B" strokeWidth="3.4" strokeLinejoin="round" />
                  <path d="M22 37L24 57M32 37V58M42 37L40 57" fill="none" stroke="#9A6B00" strokeWidth="2" />
                  <path d="M14.5 45Q32 48.5 49.5 45M16 51.5Q32 55 48 51.5" fill="none" stroke="#9A6B00" strokeWidth="2" fillRule="evenodd" />
                </svg>
                <span className="flex flex-col">
                  <span className="font-display text-[24px] font-bold leading-none tracking-tight">
                    <span className="text-[#063F2A]">Gramen</span>
                    <span className="text-[#B45309]">-Bazar</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="mt-1.5 h-[3px] w-full rounded-full"
                    style={{ background: 'linear-gradient(90deg, #D95D00 0%, #B97E00 55%, #E65100 100%)' }}
                  />
                  <span className="text-[11px] font-semibold tracking-wide text-[#075E3B] mt-1">
                    গ্রামীণ বাজার
                  </span>
                </span>
              </a>
              <p className="text-sm text-[#52525B] leading-relaxed max-w-md mb-4">
                {storeSettings.tagline}
              </p>
              <div className="flex flex-wrap gap-2.5">
                <a
                  href={phoneHref}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#15803D] text-white text-sm font-medium rounded-lg hover:bg-[#166534] transition-colors"
                >
                  <Phone className="w-4 h-4" />
                  <span className="font-mono-num">{storeSettings.contactPhone}</span>
                </a>
                <a
                  href={whatsappHref('আসসালামু আলাইকুম, আমি নিত্যবাজার থেকে অর্ডার করতে চাই।')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-[#E5E3DC] text-[#18181B] text-sm font-medium rounded-lg hover:bg-[#F2F1EC] transition-colors"
                >
                  <MessageCircle className="w-4 h-4 text-[#15803D]" />
                  হোয়াটসঅ্যাপে অর্ডার
                </a>
              </div>
            </div>

            <div className="md:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-[#18181B]">
                  সরাসরি যোগাযোগ (Gmail ও ফোন)
                </h4>
                <a
                  href={`mailto:${storeSettings.contactEmail}`}
                  className="flex items-center gap-2.5 text-sm text-[#52525B] hover:text-[#15803D]"
                >
                  <Mail className="w-4 h-4 text-[#15803D] shrink-0" />
                  <span>{storeSettings.contactEmail}</span>
                </a>
                <a
                  href={phoneHref}
                  className="flex items-center gap-2.5 text-sm text-[#52525B] hover:text-[#15803D]"
                >
                  <Phone className="w-4 h-4 text-[#15803D] shrink-0" />
                  <span className="font-mono-num">{storeSettings.contactPhone}</span>
                </a>
                <a
                  href={whatsappHref('আসসালামু আলাইকুম, আমি নিত্যবাজার থেকে অর্ডার করতে চাই।')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2.5 text-sm text-[#52525B] hover:text-[#15803D]"
                >
                  <MessageCircle className="w-4 h-4 text-[#15803D] shrink-0" />
                  <span>
                    হোয়াটসঅ্যাপ:{' '}
                    <span className="font-mono-num">
                      {storeSettings.whatsappNumber || storeSettings.contactPhone}
                    </span>
                  </span>
                </a>
              </div>

              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-[#18181B]">
                  অফিস ও সময়সূচি
                </h4>
                <div className="flex items-start gap-2.5 text-sm text-[#52525B]">
                  <MapPin className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                  <span>{storeSettings.address}</span>
                </div>
                {storeSettings.businessHours && (
                  <div className="flex items-start gap-2.5 text-sm text-[#52525B]">
                    <Clock className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                    <span>{storeSettings.businessHours}</span>
                  </div>
                )}
                <div className="flex items-start gap-2.5 text-sm text-[#52525B]">
                  <Truck className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                  <span>
                    ডেলিভারি চার্জ: ঢাকার ভেতরে{' '}
                    <span className="font-mono-num">{formatBDT(storeSettings.dhakaDeliveryFee)}</span>,
                    ঢাকার বাইরে{' '}
                    <span className="font-mono-num">{formatBDT(storeSettings.outsideDeliveryFee)}</span>
                  </span>
                </div>
                <div className="flex items-start gap-2.5 text-sm text-[#52525B]">
                  <Banknote className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                  <span>ক্যাশ অন ডেলিভারি, বিকাশ ও নগদ পেমেন্ট সুবিধা</span>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#52525B]">
            <p>© {new Date().getFullYear()} {storeSettings.storeName}। সর্বস্বত্ব সংরক্ষিত।</p>
            <div className="flex items-center gap-4">
              <a href="#catalog" className="hover:text-[#18181B]">
                পণ্যসমূহ
              </a>
              <a href="#order-form" className="hover:text-[#18181B]">
                অর্ডার ফরম
              </a>
              <a href="#contact" className="hover:text-[#18181B]">
                যোগাযোগ
              </a>
            </div>
          </div>
        </div>
      </footer>

      {/* Floating WhatsApp order button */}
      <a
        href={whatsappHref('আসসালামু আলাইকুম, আমি নিত্যবাজার থেকে অর্ডার করতে চাই।')}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="হোয়াটসঅ্যাপে অর্ডার করুন"
        className="fixed bottom-5 left-5 z-40 inline-flex items-center gap-2 pl-3.5 pr-4 py-3 bg-[#25D366] text-white text-sm font-semibold rounded-full shadow-lg hover:bg-[#1EBE5B] transition-colors"
      >
        <MessageCircle className="w-5 h-5" />
        <span className="hidden sm:inline">হোয়াটসঅ্যাপে অর্ডার</span>
      </a>

      {/* Shop assistant chat (bottom-right; WhatsApp stays bottom-left) */}
      <Suspense fallback={null}>
        <ShopAssistant
          products={products}
          storeSettings={storeSettings}
          onAddToCart={(p) => handleAdd(p)}
          onOpenProduct={handleOpenProduct}
        />
      </Suspense>

      {/* Cart Slide-Over Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="w-full max-w-md bg-white h-full flex flex-col border-l border-[#E5E3DC]">
            <div className="px-6 py-4 border-b border-[#E5E3DC] flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#18181B]">
                আপনার শপিং ব্যাগ ({totalItemsInCart})
              </h3>
              <button
                type="button"
                aria-label="ব্যাগ বন্ধ করুন"
                onClick={() => setCartOpen(false)}
                className="p-2 rounded-lg hover:bg-[#F2F1EC] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {cart.length === 0 ? (
                <div className="text-center py-16">
                  <ShoppingBag className="w-10 h-10 text-[#A1A1AA] mx-auto mb-3" strokeWidth={1.5} />
                  <p className="text-sm text-[#52525B] mb-4">আপনার ব্যাগ এখনো খালি।</p>
                  <button
                    type="button"
                    onClick={() => setCartOpen(false)}
                    className="px-4 py-2 bg-[#15803D] text-white text-sm font-medium rounded-lg cursor-pointer"
                  >
                    পণ্য দেখুন
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {cart.map((item) => (
                    <div
                      key={item.product.id}
                      className="flex gap-3.5 pb-4 border-b border-[#F2F1EC]"
                    >
                      <div className="w-20 h-16 rounded-lg overflow-hidden bg-[#F2F1EC] shrink-0">
                        <ProductImage
                          src={item.product.imageUrl}
                          alt={item.product.name}
                          focal={item.product.imageFocal}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-[#18181B] truncate">
                          {item.product.name}
                        </p>
                        <p className="text-xs text-[#52525B] mb-2">
                          {item.product.unit} ·{' '}
                          <span className="font-mono-num">
                            {formatBDT(item.product.price)}
                          </span>
                        </p>
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateCartQty(item.product.id, item.quantity - 1)
                              }
                              className="w-7 h-7 flex items-center justify-center border border-[#E5E3DC] rounded hover:bg-[#F2F1EC] cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="font-mono-num text-sm w-6 text-center">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateCartQty(item.product.id, item.quantity + 1)
                              }
                              className="w-7 h-7 flex items-center justify-center border border-[#E5E3DC] rounded hover:bg-[#F2F1EC] cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => onRemoveFromCart(item.product.id)}
                            className="text-xs text-[#DC2626] hover:underline cursor-pointer"
                          >
                            বাদ দিন
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {cart.length > 0 && (
              <div className="p-6 border-t border-[#E5E3DC] bg-[#FAFAF8] space-y-4">
                <div className="flex justify-between text-base font-bold">
                  <span>সাবটোটাল:</span>
                  <span className="font-mono-num text-[#15803D]">
                    {formatBDT(subtotal)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCartOpen(false);
                    document.getElementById('order-form')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="w-full py-3 bg-[#15803D] text-white text-sm font-semibold rounded-lg hover:bg-[#166534] transition-colors cursor-pointer"
                >
                  অর্ডার ফরমে এগিয়ে যান
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Product Detail View */}
      {quickViewProduct && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
          onClick={() => setQuickViewProduct(null)}
          role="dialog"
          aria-modal="true"
          aria-label={quickViewProduct.name}
        >
          <div
            className="bg-white w-full max-w-3xl max-h-[94dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl shadow-2xl grid grid-cols-1 md:grid-cols-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative aspect-[4/3] md:aspect-auto md:min-h-[520px] bg-[#F2F1EC]">
              <ProductImage
                src={quickViewProduct.imageUrl}
                alt={quickViewProduct.name}
                focal={quickViewProduct.imageFocal}
                eager
              />
              <button
                type="button"
                aria-label="বন্ধ করুন"
                onClick={() => setQuickViewProduct(null)}
                className="md:hidden absolute top-3 right-3 p-2 bg-white/95 rounded-full shadow hover:bg-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
              {quickViewProduct.oldPrice &&
              quickViewProduct.oldPrice > quickViewProduct.price ? (
                <span className="absolute top-3 left-3 px-2.5 py-1 bg-[#DC2626] text-white text-xs font-bold rounded-full">
                  {formatBDT(quickViewProduct.oldPrice - quickViewProduct.price)} ছাড়
                </span>
              ) : null}
            </div>

            <div className="p-5 sm:p-7 flex flex-col">
              <div className="flex items-start justify-between gap-3 mb-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D] bg-[#15803D]/8 px-2.5 py-1 rounded-full">
                  {CATEGORY_LABELS[quickViewProduct.category]}
                </span>
                <button
                  type="button"
                  aria-label="বন্ধ করুন"
                  onClick={() => setQuickViewProduct(null)}
                  className="hidden md:block p-1.5 rounded-lg hover:bg-[#F2F1EC] cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <h3 className="text-2xl font-bold text-[#18181B] leading-snug mb-2">
                {quickViewProduct.name}
              </h3>
              <p className="text-sm text-[#52525B] mb-4">
                পরিমাণ: <span className="font-medium text-[#18181B]">{quickViewProduct.unit}</span>
                <span aria-hidden="true"> · </span>
                <span className={quickViewProduct.inStock ? 'text-[#15803D] font-medium' : 'text-[#DC2626] font-medium'}>
                  {quickViewProduct.inStock ? 'স্টকে আছে' : 'স্টক শেষ'}
                </span>
              </p>

              <div className="mb-5">
                <h4 className="text-sm font-bold text-[#18181B] mb-1.5">পণ্যের বিবরণ</h4>
                <p className="text-base text-[#3F3F46] leading-7">
                  {quickViewProduct.description}
                </p>
              </div>

              <div className="flex items-baseline gap-2.5 mb-5 pb-5 border-b border-[#E5E3DC]">
                <span className="font-mono-num text-3xl font-bold text-[#15803D]">
                  {formatBDT(quickViewProduct.price)}
                </span>
                {quickViewProduct.oldPrice &&
                quickViewProduct.oldPrice > quickViewProduct.price ? (
                  <span className="font-mono-num text-base text-[#71717A] line-through">
                    {formatBDT(quickViewProduct.oldPrice)}
                  </span>
                ) : null}
                <span className="text-sm text-[#52525B]">/ {quickViewProduct.unit}</span>
              </div>

              <div className="flex items-center justify-between gap-3 mb-4">
                <span className="text-sm font-medium text-[#18181B]">পরিমাণ</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="পরিমাণ কমান"
                    onClick={() => setQuickViewQty((q) => Math.max(1, q - 1))}
                    className="w-9 h-9 flex items-center justify-center border border-[#E5E3DC] rounded-lg hover:bg-[#F2F1EC] cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="font-mono-num text-base font-semibold w-8 text-center">
                    {quickViewQty}
                  </span>
                  <button
                    type="button"
                    aria-label="পরিমাণ বাড়ান"
                    onClick={() => setQuickViewQty((q) => Math.min(200, q + 1))}
                    className="w-9 h-9 flex items-center justify-center border border-[#E5E3DC] rounded-lg hover:bg-[#F2F1EC] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 mb-2.5">
                <button
                  type="button"
                  disabled={!quickViewProduct.inStock}
                  onClick={() => {
                    handleAdd(quickViewProduct, false, quickViewQty);
                    setQuickViewProduct(null);
                  }}
                  className="py-3 px-3 bg-white border border-[#15803D] text-[#15803D] text-sm font-semibold rounded-lg hover:bg-[#15803D]/5 disabled:opacity-50 cursor-pointer"
                >
                  ব্যাগে যোগ করুন
                </button>
                <button
                  type="button"
                  disabled={!quickViewProduct.inStock}
                  onClick={() => {
                    handleAdd(quickViewProduct, true, quickViewQty);
                    setQuickViewProduct(null);
                  }}
                  className="py-3 px-3 bg-[#15803D] text-white text-sm font-semibold rounded-lg hover:bg-[#166534] disabled:opacity-50 cursor-pointer"
                >
                  অর্ডার করুন · {formatBDT(quickViewProduct.price * quickViewQty)}
                </button>
              </div>
              <a
                href={whatsappHref(
                  `আসসালামু আলাইকুম, আমি "${quickViewProduct.name}" (${quickViewProduct.unit}) ${quickViewQty}টি অর্ডার করতে চাই। দাম: ${formatBDT(quickViewProduct.price * quickViewQty)}`,
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 py-3 px-3 bg-[#25D366]/12 border border-[#25D366]/50 text-[#128C4B] text-sm font-semibold rounded-lg hover:bg-[#25D366]/20 transition-colors mb-5"
              >
                <MessageCircle className="w-4 h-4" />
                হোয়াটসঅ্যাপে অর্ডার করুন
              </a>

              <ul className="mt-auto space-y-2 text-sm text-[#52525B] pt-4 border-t border-[#E5E3DC]">
                <li className="flex items-start gap-2.5">
                  <Truck className="w-4.5 h-4.5 text-[#15803D] shrink-0 mt-0.5" />
                  <span>
                    ডেলিভারি চার্জ: ঢাকার ভেতরে {formatBDT(storeSettings.dhakaDeliveryFee)},
                    ঢাকার বাইরে {formatBDT(storeSettings.outsideDeliveryFee)}
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Banknote className="w-4.5 h-4.5 text-[#15803D] shrink-0 mt-0.5" />
                  <span>ক্যাশ অন ডেলিভারি · বিকাশ · নগদ</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Phone className="w-4.5 h-4.5 text-[#15803D] shrink-0 mt-0.5" />
                  <span>
                    অর্ডার বা তথ্যের জন্য কল করুন:{' '}
                    <a href={phoneHref} className="font-mono-num font-medium text-[#15803D] hover:underline">
                      {storeSettings.contactPhone}
                    </a>
                  </span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
