import { useEffect, useRef } from 'react';

const COPYRIGHT_YEARS = `2026–${Math.max(2027, new Date().getFullYear())}`;

interface IntroSplashProps {
  onComplete: () => void;
}

export function IntroSplash({ onComplete }: IntroSplashProps) {
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      onCompleteRef.current();
    }, 4000);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="relative min-h-screen bg-[#F0F9FF] flex items-center justify-center p-6 overflow-hidden">
      {/* Single ultra-subtle faded light ice-blue Bingwa Wa Magari Used watermark */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none fixed inset-0 flex items-center justify-center overflow-hidden"
      >
        <span className="-rotate-12 whitespace-nowrap text-4xl sm:text-6xl font-bold tracking-[0.22em] text-[#38BDF8]/10 uppercase">
          BINGWA WA MAGARI USED
        </span>
      </div>

      <div className="intro-fade-up relative z-10 flex items-center justify-center">
        <span
          aria-hidden="true"
          className="intro-logo-ring absolute w-56 h-56 sm:w-64 sm:h-64 rounded-full border-2 border-[#4ADE80]/60 pointer-events-none"
        />
        <span
          aria-hidden="true"
          className="intro-logo-ring-delay absolute w-56 h-56 sm:w-64 sm:h-64 rounded-full border-2 border-[#86EFAC]/55 pointer-events-none"
        />
        <img
          src="/bingwa-logo.png"
          alt="Bingwa Wa Magari Used"
          className="intro-logo-beep relative z-10 w-56 h-56 sm:w-64 sm:h-64 rounded-full object-contain bg-white"
        />
      </div>

      <footer className="fixed bottom-5 inset-x-0 z-10 text-center px-4">
        <p className="text-xs font-medium text-[#64748B]">
          Bingwa Wa Magari Used • Magomeni, Dar es Salaam • © {COPYRIGHT_YEARS}
        </p>
      </footer>
    </div>
  );
}
