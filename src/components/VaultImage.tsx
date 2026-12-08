import { useResolvedDocumentUrl } from '../utils/documentStorage';

interface VaultImageProps {
  src?: string | null;
  alt: string;
  className?: string;
}

export function VaultImage({ src, alt, className }: VaultImageProps) {
  const url = useResolvedDocumentUrl(src);
  if (!url) {
    return (
      <div
        aria-label={alt}
        className={`bg-[#F1F5F9] animate-pulse ${className || ''}`}
      />
    );
  }
  return <img src={url} alt={alt} className={className} />;
}
