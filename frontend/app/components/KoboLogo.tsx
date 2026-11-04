import Image from 'next/image';

interface KoboLogoProps {
  /** Height in pixels — width scales proportionally (aspect ratio 2616:378 ≈ 6.92:1) */
  height?: number;
  className?: string;
}

export default function KoboLogo({ height = 28, className = '' }: KoboLogoProps) {
  const width = Math.round(height * (2616 / 378));
  return (
    <div className={`flex items-center ${className}`}>
      <Image
        src="/kobo-logo.png"
        alt="KoboToolbox"
        width={width}
        height={height}
        priority
        style={{ height: `${height}px`, width: 'auto' }}
      />
    </div>
  );
}
