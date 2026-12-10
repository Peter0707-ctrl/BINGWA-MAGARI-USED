import { formatNidaInput, normalizeNidaDigits, validateTanzanianNida } from '../utils/validation';

interface NidaInputProps {
  value: string;
  onChange: (formattedValue: string) => void;
  placeholder?: string;
  required?: boolean;
  className?: string;
  compact?: boolean;
  label?: string;
}

/**
 * Strict Tanzanian 20-digit NIDA input (XXXXXXXX-XXXXX-XXXXX-XX) with live digit counter
 * so staff can never accidentally save 18, 19, or 21 digits.
 */
export function NidaInput({
  value,
  onChange,
  placeholder = '19900101-12345-00001-23',
  required = false,
  className = '',
  compact = true,
  label,
}: NidaInputProps) {
  const digits = normalizeNidaDigits(value);
  const count = digits.length;
  const check = validateTanzanianNida(value, label || 'NIDA Number', required);
  const isCompleteValid = count === 20 && check.ok;
  const isIncomplete = count > 0 && !isCompleteValid;

  const borderClass = isCompleteValid
    ? 'border-[#22C55E] focus:border-[#16A34A]'
    : isIncomplete
      ? 'border-[#F59E0B] focus:border-[#D97706]'
      : 'border-[#CBD5E1] focus:border-[#22C55E]';

  const basePadding = compact ? 'px-3 py-2 pr-14 rounded-lg text-xs' : 'px-3 py-2 pr-14 rounded-xl text-sm';

  return (
    <div className="w-full">
      <div className="relative">
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          required={required}
          maxLength={23}
          value={value}
          onChange={(e) => onChange(formatNidaInput(e.target.value))}
          placeholder={placeholder}
          className={`w-full ${basePadding} border bg-white font-mono tracking-tight focus:outline-none ${borderClass} ${className}`}
        />
        <span
          className={`pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
            isCompleteValid
              ? 'bg-[#DCFCE7] text-[#15803D]'
              : isIncomplete
                ? 'bg-[#FEF3C7] text-[#B45309]'
                : 'bg-[#F1F5F9] text-[#64748B]'
          }`}
        >
          {count}/20{isCompleteValid ? ' ✓' : ''}
        </span>
      </div>
      {isIncomplete && (
        <p className="mt-1 text-[10px] font-medium text-[#B45309]">
          {check.reason || `Enter all 20 NIDA digits (${20 - count} remaining).`}
        </p>
      )}
    </div>
  );
}
