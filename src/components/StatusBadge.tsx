import type { ReactNode } from 'react';

export type BadgeVariant = 'green' | 'amber' | 'red' | 'neutral';

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  green: 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]',
  amber: 'bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A]',
  red: 'bg-[#FEE2E2] text-[#991B1B] border border-[#FECACA]',
  neutral: 'bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0]',
};

export function StatusBadge({
  variant = 'neutral',
  children,
}: {
  variant?: BadgeVariant;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${VARIANT_CLASSES[variant]}`}
    >
      {children}
    </span>
  );
}
