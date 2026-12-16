import { useState } from 'react';
import { Package } from 'lucide-react';
import { ImageFocal } from '../types';

interface ProductImageProps {
  src: string;
  alt: string;
  focal?: ImageFocal;
  className?: string;
  eager?: boolean;
}

const FOCAL_CLASSES: Record<ImageFocal, string> = {
  center: 'object-center',
  left: 'object-[12%_55%] scale-[1.28]',
  'center-left': 'object-[40%_50%] scale-[1.28]',
  'center-right': 'object-[64%_55%] scale-[1.28]',
  right: 'object-[90%_55%] scale-[1.28]',
  'top-center': 'object-[56%_20%] scale-[1.35]',
  'top-right': 'object-[84%_25%] scale-[1.35]',
  'bottom-right': 'object-[82%_75%] scale-[1.3]',
};

export function ProductImage({
  src,
  alt,
  focal = 'center',
  className = '',
  eager = false,
}: ProductImageProps) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#F2F1EC] text-[#52525B] p-4 text-center ${className}`}
      >
        <Package className="w-8 h-8 mb-2 opacity-50" strokeWidth={1.5} />
        <span className="text-xs font-medium line-clamp-2">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : 'auto'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`w-full h-full object-cover transition-transform duration-300 ease-out ${FOCAL_CLASSES[focal] || 'object-center'} ${className}`}
    />
  );
}
