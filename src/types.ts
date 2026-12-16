export type ProductCategory =
  | 'fruits'
  | 'groceries'
  | 'fish'
  | 'essentials'
  | 'clothing'
  | 'shoes_bags';

export type ImageFocal =
  | 'center'
  | 'left'
  | 'center-left'
  | 'center-right'
  | 'right'
  | 'top-center'
  | 'top-right'
  | 'bottom-right';

export interface Product {
  id: string;
  name: string;
  category: ProductCategory;
  unit: string;
  price: number;
  oldPrice?: number;
  description: string;
  imageUrl: string;
  imageFocal: ImageFocal;
  inStock: boolean;
  stock?: number;
  featured: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CartItem {
  product: Product;
  quantity: number;
}

export type OrderStatus = 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';
export type DeliveryZone = 'dhaka_inside' | 'dhaka_outside';
export type PaymentMethod = 'cod' | 'bkash' | 'nagad';

export interface OrderLineItem {
  productId: string;
  name: string;
  unit: string;
  price: number;
  quantity: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  deliveryAddress: string;
  deliveryZone: DeliveryZone;
  deliveryFee: number;
  paymentMethod: PaymentMethod;
  notes?: string;
  items: OrderLineItem[];
  subtotal: number;
  total: number;
  status: OrderStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoreSettings {
  storeName: string;
  tagline: string;
  contactEmail: string;
  contactPhone: string;
  whatsappNumber: string;
  notificationWhatsappNumber?: string;
  address: string;
  businessHours: string;
  dhakaDeliveryFee: number;
  outsideDeliveryFee: number;
  themeColor?: string;
  headerColor?: string;
  bannerTitle?: string;
  bannerSubtitle?: string;
  bannerImageUrl?: string;
  updatedAt?: unknown;
}

export interface PixelSettings {
  metaPixelId: string;
  metaPixelEnabled: boolean;
  gaMeasurementId: string;
  gaEnabled: boolean;
  tiktokPixelId: string;
  tiktokEnabled: boolean;
  trackPageView: boolean;
  trackViewContent: boolean;
  trackAddToCart: boolean;
  trackInitiateCheckout: boolean;
  trackPurchase: boolean;
  updatedAt?: unknown;
}

export interface PixelEventLog {
  id: string;
  timestamp: string;
  platform: 'Meta Pixel' | 'Google Analytics' | 'TikTok Pixel';
  eventName: string;
  details: string;
  value?: number;
}
