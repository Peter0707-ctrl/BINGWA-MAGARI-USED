import { Globe } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export function LanguageSwitch() {
  const { language, setLanguage } = useLanguage();

  return (
    <div
      className="inline-flex items-center bg-white border border-[#E2E8F0] rounded-xl p-0.5 text-[11px] font-semibold"
      role="group"
      aria-label="Language switcher"
    >
      <Globe className="w-3.5 h-3.5 text-[#64748B] ml-1.5 mr-1 hidden sm:inline shrink-0" />
      <button
        type="button"
        onClick={() => setLanguage('en')}
        className={`px-2 py-1 rounded-lg cursor-pointer transition-colors ${
          language === 'en'
            ? 'bg-[#DCFCE7] text-[#14532D]'
            : 'text-[#64748B] hover:text-[#0F172A]'
        }`}
      >
        EN
      </button>
      <button
        type="button"
        onClick={() => setLanguage('sw')}
        className={`px-2 py-1 rounded-lg cursor-pointer transition-colors ${
          language === 'sw'
            ? 'bg-[#DCFCE7] text-[#14532D]'
            : 'text-[#64748B] hover:text-[#0F172A]'
        }`}
      >
        SW
      </button>
    </div>
  );
}
