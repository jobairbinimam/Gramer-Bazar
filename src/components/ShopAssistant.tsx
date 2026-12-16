import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, ShoppingBag, X } from 'lucide-react';
import { formatBDT } from '../data/catalog';
import { Product, StoreSettings } from '../types';
import { answerQuestion } from '../utils/assistant';
import { ProductImage } from './ProductImage';

interface ShopAssistantProps {
  products: Product[];
  storeSettings: StoreSettings;
  onAddToCart: (product: Product) => void;
  onOpenProduct: (product: Product) => void;
}

interface ChatMessage {
  id: number;
  from: 'assistant' | 'user';
  text: string;
  productIds?: string[];
  fallbackQuestion?: string;
}

const QUICK_REPLIES = [
  'পণ্যের দাম জানতে চাই',
  'ডেলিভারি চার্জ কত?',
  'অর্ডার করব কীভাবে?',
  'যোগাযোগের নম্বর',
];

export function ShopAssistant({
  products,
  storeSettings,
  onAddToCart,
  onOpenProduct,
}: ShopAssistantProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 0,
      from: 'assistant',
      text: `আসসালামু আলাইকুম! আমি ${storeSettings.storeName}-এর সহকারী। পণ্যের দাম, ডেলিভারি চার্জ বা অর্ডারের নিয়ম—যা জানতে চান জিজ্ঞেস করুন।`,
    },
  ]);
  const idRef = useRef(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const whatsappDigits = (storeSettings.whatsappNumber || storeSettings.contactPhone)
    .replace(/[^\d]/g, '')
    .replace(/^0/, '880');
  const whatsappHref = (message: string) =>
    `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(message)}`;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, typing, open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const ask = (raw: string) => {
    const question = raw.trim();
    if (!question || typing) return;
    setMessages((prev) => [
      ...prev,
      { id: idRef.current++, from: 'user', text: question },
    ]);
    setInput('');
    setTyping(true);
    window.setTimeout(() => {
      const reply = answerQuestion(question, products, storeSettings);
      setMessages((prev) => [
        ...prev,
        {
          id: idRef.current++,
          from: 'assistant',
          text: reply.text,
          productIds: reply.productIds,
          fallbackQuestion: reply.fallback ? question : undefined,
        },
      ]);
      setTyping(false);
    }, 550);
  };

  const productById = (id: string) => products.find((p) => p.id === id);

  return (
    <>
      {/* Floating assistant button — WhatsApp sits bottom-left, this bottom-right */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`${storeSettings.storeName} সহকারীর সাথে কথা বলুন`}
          className="fixed bottom-5 right-5 z-40 relative inline-flex items-center gap-2 pl-3.5 pr-4 py-3 bg-[#15803D] text-white text-sm font-semibold rounded-full shadow-lg hover:bg-[#166534] transition-colors cursor-pointer"
        >
          <MessageCircle className="w-5 h-5" />
          <span>সহকারী</span>
          <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#25D366] border-2 border-white" />
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-label={`${storeSettings.storeName} সহকারী`}
          className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-[380px] z-50 flex flex-col bg-white rounded-2xl shadow-2xl border border-[#E5E3DC] overflow-hidden"
          style={{ height: 'min(72dvh, 560px)' }}
        >
          {/* Header */}
          <div className="flex items-center gap-3 px-4 py-3 bg-[#15803D] text-white shrink-0">
            <div className="w-10 h-10 rounded-full bg-white/15 flex items-center justify-center font-bold text-lg shrink-0">
              {storeSettings.storeName.slice(0, 1)}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-bold leading-tight truncate">
                {storeSettings.storeName} সহকারী
              </p>
              <p className="text-xs text-white/85 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#4ADE80] inline-block" />
                অনলাইন — সাথে সাথে উত্তর দেয়
              </p>
            </div>
            <button
              type="button"
              aria-label="চ্যাট বন্ধ করুন"
              onClick={() => setOpen(false)}
              className="p-2 rounded-lg hover:bg-white/15 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 bg-[#FAFAF7]">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={msg.from === 'user' ? 'flex justify-end' : 'flex justify-start'}
              >
                <div
                  className={
                    msg.from === 'user'
                      ? 'max-w-[85%] bg-[#15803D] text-white rounded-2xl rounded-br-md px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line'
                      : 'max-w-[92%] bg-white border border-[#E5E3DC] text-[#27272A] rounded-2xl rounded-bl-md px-3.5 py-2.5 text-sm leading-relaxed shadow-sm'
                  }
                >
                  <p className="whitespace-pre-line">{msg.text}</p>

                  {msg.productIds && msg.productIds.length > 0 && (
                    <div className="mt-2.5 space-y-2">
                      {msg.productIds.map((id) => {
                        const p = productById(id);
                        if (!p) return null;
                        return (
                          <div
                            key={id}
                            className="flex gap-2.5 items-center bg-[#FAFAF7] border border-[#E5E3DC] rounded-xl p-2"
                          >
                            <button
                              type="button"
                              onClick={() => onOpenProduct(p)}
                              className="shrink-0 cursor-pointer"
                              aria-label={`${p.name} বিস্তারিত দেখুন`}
                            >
                              <span className="block w-12 h-12 rounded-lg overflow-hidden">
                                <ProductImage
                                  src={p.imageUrl}
                                  alt={p.name}
                                  focal={p.imageFocal}
                                />
                              </span>
                            </button>
                            <div className="flex-1 min-w-0">
                              <p className="font-semibold text-[13px] leading-snug truncate">
                                {p.name}
                              </p>
                              <p className="text-[13px] text-[#15803D] font-bold">
                                {formatBDT(p.price)}{' '}
                                <span className="text-[#71717A] font-normal">/ {p.unit}</span>
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={!p.inStock}
                              onClick={() => onAddToCart(p)}
                              className="shrink-0 inline-flex items-center gap-1 text-xs font-semibold bg-[#15803D] text-white px-2.5 py-2 rounded-lg hover:bg-[#166534] disabled:opacity-40 cursor-pointer"
                            >
                              <ShoppingBag className="w-3.5 h-3.5" />
                              ব্যাগে যোগ
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {msg.fallbackQuestion && (
                    <a
                      href={whatsappHref(
                        `আসসালামু আলাইকুম, আমার একটি প্রশ্ন আছে: ${msg.fallbackQuestion}`,
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold bg-[#25D366] text-white px-3 py-2 rounded-lg hover:bg-[#1EBE5B]"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      হোয়াটসঅ্যাপে জিজ্ঞেস করুন
                    </a>
                  )}
                </div>
              </div>
            ))}

            {typing && (
              <div className="flex justify-start">
                <div className="bg-white border border-[#E5E3DC] rounded-2xl rounded-bl-md px-3.5 py-2.5 text-sm text-[#71717A] shadow-sm">
                  লিখছে…
                </div>
              </div>
            )}
          </div>

          {/* Quick replies */}
          <div className="px-3 pt-2 pb-1 flex flex-wrap gap-1.5 bg-white shrink-0">
            {QUICK_REPLIES.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => ask(chip)}
                className="text-xs font-medium border border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] px-2.5 py-1.5 rounded-full hover:bg-[#DCFCE7] cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>

          {/* Input */}
          <form
            className="flex items-center gap-2 px-3 py-2.5 bg-white border-t border-[#E5E3DC] shrink-0"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="আপনার প্রশ্ন লিখুন…"
              aria-label="আপনার প্রশ্ন লিখুন"
              className="flex-1 min-w-0 text-sm border border-[#E5E3DC] rounded-full px-4 py-2.5 outline-none focus:border-[#15803D]"
            />
            <button
              type="submit"
              aria-label="পাঠান"
              className="shrink-0 w-10 h-10 rounded-full bg-[#15803D] text-white flex items-center justify-center hover:bg-[#166534] cursor-pointer"
            >
              <Send className="w-4.5 h-4.5" />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
