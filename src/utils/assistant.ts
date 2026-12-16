import { CATEGORY_LABELS, formatBDT } from '../data/catalog';
import { Product, StoreSettings } from '../types';

export interface AssistantReply {
  text: string;
  productIds: string[];
  /** True when we could not answer — offer a WhatsApp handoff. */
  fallback: boolean;
}

// Extra search words per known product: Bangla, English and common
// transliteration, so customers can ask however they like.
const PRODUCT_KEYWORDS: Record<string, string[]> = {
  prod_himsagar_mango: ['আম', 'হিমসাগর', 'mango', 'aam', 'am'],
  prod_sagor_banana: ['কলা', 'সাগর কলা', 'banana', 'kola'],
  prod_red_apple: ['আপেল', 'apple'],
  prod_malta_orange: ['মাল্টা', 'কমলা', 'malta', 'orange', 'komla'],
  prod_miniket_rice: ['চাল', 'মিনিকেট', 'rice', 'chal'],
  prod_farm_eggs: ['ডিম', 'dim', 'egg', 'eggs'],
  prod_green_chili: ['মরিচ', 'কাঁচা মরিচ', 'ধনেপাতা', 'chili', 'morich'],
  prod_cauliflower: ['ফুলকপি', 'টমেটো', 'সবজি', 'cauliflower', 'tomato', 'fulkopi'],
  prod_padma_hilsa: ['ইলিশ', 'মাছ', 'ilish', 'hilsa', 'fish'],
  prod_rice_fish_combo: ['ফ্যামিলি প্যাক', 'কম্বো', 'family pack', 'combo'],
  prod_herbal_soap: ['সাবান', 'soap', 'saban'],
  prod_hand_wash: ['হ্যান্ড ওয়াশ', 'হ্যান্ড ওয়াশ', 'তোয়ালে', 'তোয়ালে', 'hand wash', 'handwash', 'towel'],
  prod_detergent: ['ডিটারজেন্ট', 'ওয়াশিং পাউডার', 'detergent', 'washing powder'],
  prod_cotton_panjabi: ['পাঞ্জাবি', 'panjabi'],
  prod_handloom_saree: ['শাড়ি', 'শাড়ি', 'জামদানি', 'saree', 'jamdani'],
  prod_polo_tshirt: ['পোলো', 'টি-শার্ট', 'টিশার্ট', 'polo', 'tshirt', 't-shirt'],
  prod_canvas_backpack: ['ব্যাকপ্যাক', 'ব্যাগ', 'backpack'],
  prod_everyday_sneakers: ['স্নিকার্স', 'জুতা', 'sneakers', 'shoe', 'shoes', 'juta'],
  prod_leather_handbag: ['হ্যান্ডব্যাগ', 'লেডিস ব্যাগ', 'ব্যাগ', 'handbag', 'ladies bag'],
};

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  fruits: ['ফল', 'ফলমূল', 'fruit', 'fruits'],
  groceries: ['কাঁচাবাজার', 'সদাই', 'বাজার', 'grocery', 'groceries'],
  fish: ['মাছ', 'প্রোটিন'],
  essentials: ['দৈনন্দিন', 'essentials'],
  clothing: ['কাপড়', 'কাপড়', 'পোশাক', 'clothing', 'clothes'],
  shoes_bags: ['জুতা ও ব্যাগ', 'ব্যাগ', 'bag', 'bags'],
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[।?!.,:;'"()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsKeyword(haystack: string, needle: string): boolean {
  const n = normalize(needle);
  if (!n) return false;
  // English/transliteration words must match as whole words, so that
  // e.g. "price" does not match the keyword "rice".
  if (/^[a-z0-9 -]+$/.test(n)) {
    return new RegExp(`\\b${n.replace(/[-]/g, '\\-')}\\b`).test(haystack);
  }
  return haystack.includes(n);
}

function includesAny(haystack: string, needles: string[]): boolean {
  return needles.some((n) => containsKeyword(haystack, n));
}

function productLine(p: Product): string {
  const stock = p.inStock ? 'স্টকে আছে' : 'এই মুহূর্তে স্টকে নেই';
  const discount =
    p.oldPrice && p.oldPrice > p.price
      ? ` (আগের দাম ${formatBDT(p.oldPrice)})`
      : '';
  return `${p.name} — ${formatBDT(p.price)} / ${p.unit}${discount}, ${stock}।`;
}

function findProducts(question: string, products: Product[]): Product[] {
  const q = normalize(question);
  const scored = products
    .map((p) => {
      let score = 0;
      const keywords = PRODUCT_KEYWORDS[p.id] ?? [];
      for (const kw of keywords) {
        if (containsKeyword(q, kw)) score += normalize(kw).length >= 4 ? 3 : 2;
      }
      // Match words from the product's own name too (covers new products
      // added later through the admin panel).
      for (const word of normalize(p.name).split(' ')) {
        if (word.length >= 3 && q.includes(word)) score += 2;
      }
      return { p, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return [];
  const top = scored[0].score;
  return scored.filter((s) => s.score >= top - 1).slice(0, 4).map((s) => s.p);
}

function findCategoryProducts(question: string, products: Product[]): Product[] {
  const q = normalize(question);
  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    if (includesAny(q, keywords)) {
      return products.filter((p) => p.category === category).slice(0, 6);
    }
  }
  return [];
}

export function answerQuestion(
  rawQuestion: string,
  products: Product[],
  settings: StoreSettings,
): AssistantReply {
  const q = normalize(rawQuestion);
  const phone = settings.contactPhone;

  const reply = (text: string, found: Product[] = [], fallback = false): AssistantReply => ({
    text,
    productIds: found.map((p) => p.id),
    fallback,
  });

  if (!q) {
    return reply('কী জানতে চান বলুন—পণ্যের দাম, ডেলিভারি চার্জ বা অর্ডারের নিয়ম, যেকোনোটা জিজ্ঞেস করতে পারেন।');
  }

  // Greeting / thanks
  if (includesAny(q, ['আসসালামু', 'সালাম', 'হ্যালো', 'hello', 'hi', 'হাই'])) {
    return reply(
      `ওয়ালাইকুম আসসালাম! ${settings.storeName}-এ স্বাগতম। কোন পণ্যের দাম জানতে চান, নাকি ডেলিভারি ও অর্ডার সম্পর্কে জানতে চান?`,
    );
  }
  if (includesAny(q, ['ধন্যবাদ', 'thank', 'থ্যাংক'])) {
    return reply('আপনাকেও ধন্যবাদ! আর কিছু জানার থাকলে জিজ্ঞেস করুন।');
  }

  // Delivery charge / area / time
  if (
    includesAny(q, [
      'ডেলিভারি চার্জ', 'ডেলিভারি খরচ', 'ডেলিভারি ফি', 'delivery charge',
      'delivery fee', 'কত টাকা লাগবে পৌঁছাতে', 'ডেলিভারি',
    ])
  ) {
    return reply(
      `ডেলিভারি চার্জ ঢাকার ভেতরে ${formatBDT(settings.dhakaDeliveryFee)} এবং ঢাকার বাইরে ${formatBDT(settings.outsideDeliveryFee)}। অর্ডারের সময় আপনার এলাকা অনুযায়ী চার্জ যোগ হবে। পণ্য হাতে পেয়ে চেক করে তারপর টাকা পরিশোধ করতে পারবেন।`,
    );
  }

  // Payment
  if (
    includesAny(q, [
      'পেমেন্ট', 'টাকা কিভাবে', 'টাকা কীভাবে', 'ক্যাশ', 'বিকাশ', 'নগদ',
      'bkash', 'nagad', 'payment', 'cod',
    ])
  ) {
    return reply(
      'আমাদের এখানে ক্যাশ অন ডেলিভারি (পণ্য হাতে পেয়ে টাকা), বিকাশ ও নগদে পেমেন্ট করা যায়। অর্ডার ফরমে আপনার পছন্দের পদ্ধতি বেছে নিলেই হবে।',
    );
  }

  // How to order
  if (
    includesAny(q, [
      'অর্ডার করব', 'অর্ডার কিভাবে', 'অর্ডার কীভাবে', 'কিভাবে কিনব', 'কীভাবে কিনব',
      'how to order', 'order korbo', 'অর্ডার করতে চাই',
    ])
  ) {
    return reply(
      `অর্ডার করা খুব সহজ: ১) পছন্দের পণ্য ব্যাগে যোগ করুন, ২) নিচের অর্ডার ফরমে নাম, মোবাইল নম্বর ও ঠিকানা দিন, ৩) "অর্ডার নিশ্চিত করুন" চাপুন। চাইলে হোয়াটসঅ্যাপেও অর্ডার করতে পারেন: ${phone}।`,
    );
  }

  // Contact
  if (
    includesAny(q, [
      'যোগাযোগ', 'ফোন নম্বর', 'নম্বর', 'নাম্বার', 'কল কর', 'কল দিন', 'ফোন', 'হোয়াটসঅ্যাপ নম্বর',
      'হোয়াটসঅ্যাপ নম্বর', 'phone', 'number', 'contact', 'ইমেইল', 'email',
    ])
  ) {
    return reply(
      `আমাদের সাথে যোগাযোগ করুন: কল/হোয়াটসঅ্যাপ ${phone}${settings.contactEmail ? `, ইমেইল ${settings.contactEmail}` : ''}। ${settings.businessHours}।`,
    );
  }

  // Address / hours
  if (includesAny(q, ['ঠিকানা', 'address', 'দোকান কোথায়', 'দোকান কোথায়', 'অবস্থান'])) {
    return reply(`আমাদের ঠিকানা: ${settings.address}। খোলা থাকে ${settings.businessHours}।`);
  }
  if (includesAny(q, ['কখন খোলা', 'খোলা থাকে', 'সময়', 'সময়', 'hours', 'open'])) {
    return reply(`আমরা খোলা থাকি ${settings.businessHours}। এই সময়ের মধ্যে অর্ডার বা কল করতে পারেন: ${phone}।`);
  }

  // Return / problem
  if (
    includesAny(q, [
      'রিটার্ন', 'ফেরত', 'সমস্যা', 'নষ্ট', 'ভুল পণ্য', 'return', 'refund', 'রিফান্ড',
    ])
  ) {
    return reply(
      `পণ্য হাতে পেয়ে চেক করে নিন। কোনো সমস্যা থাকলে সাথে সাথে আমাদের কল করুন: ${phone} — আমরা সমাধান করে দেব।`,
    );
  }

  // Discount / offer — only real discounts from product data
  if (includesAny(q, ['ছাড়', 'ছাড়', 'অফার', 'discount', 'offer', 'কম দাম'])) {
    const discounted = products
      .filter((p) => p.oldPrice && p.oldPrice > p.price)
      .slice(0, 6);
    if (discounted.length > 0) {
      return reply(
        `এখন ছাড় চলছে এই পণ্যগুলোতে:\n${discounted.map(productLine).join('\n')}`,
        discounted,
      );
    }
    return reply('এই মুহূর্তে কোনো পণ্যে ছাড় নেই। তবে সব পণ্যই সাশ্রয়ী দামে পাচ্ছেন।');
  }

  // Specific product(s)
  const found = findProducts(rawQuestion, products);
  if (found.length > 0) {
    const wantsStock = includesAny(q, ['আছে', 'পাওয়া যাবে', 'পাওয়া যাবে', 'stock', 'স্টক']);
    const intro = wantsStock
      ? 'হ্যাঁ, দেখে নিন:'
      : found.length === 1
        ? 'এই নিন বিস্তারিত:'
        : 'আপনার খোঁজা পণ্যগুলো:';
    return reply(
      `${intro}\n${found.map(productLine).join('\n')}\n${found.map((p) => p.description).join(' ')}`,
      found,
    );
  }

  // Category browsing
  const categoryProducts = findCategoryProducts(rawQuestion, products);
  if (categoryProducts.length > 0) {
    const label = CATEGORY_LABELS[categoryProducts[0].category];
    return reply(
      `${label} বিভাগে আছে:\n${categoryProducts.map(productLine).join('\n')}`,
      categoryProducts,
    );
  }

  // General price / product list
  if (
    includesAny(q, [
      'দাম', 'price', 'পণ্য', 'কী কী আছে', 'কি কি আছে', 'তালিকা', 'list',
    ])
  ) {
    const featured = products.filter((p) => p.featured).slice(0, 6);
    const shown = featured.length > 0 ? featured : products.slice(0, 6);
    return reply(
      `কোন পণ্যের দাম জানতে চান, নামটা লিখলেই হবে। জনপ্রিয় কিছু পণ্য:\n${shown.map(productLine).join('\n')}`,
      shown,
    );
  }

  // Fallback — polite, with WhatsApp handoff
  return reply(
    `দুঃখিত, এই প্রশ্নের উত্তর আমার কাছে নেই। আপনি চাইলে হোয়াটসঅ্যাপে সরাসরি জিজ্ঞেস করুন (${phone}) — অথবা পণ্যের নাম, ডেলিভারি চার্জ, অর্ডারের নিয়ম নিয়ে জিজ্ঞেস করুন, আমি সাথে সাথে উত্তর দেব।`,
    [],
    true,
  );
}
