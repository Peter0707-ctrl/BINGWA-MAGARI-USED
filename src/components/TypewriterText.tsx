import { useEffect, useState } from 'react';

interface TypewriterTextProps {
  text: string;
  speedMs?: number;
}

export function TypewriterText({ text, speedMs = 38 }: TypewriterTextProps) {
  const [progress, setProgress] = useState<{ forText: string; count: number }>({
    forText: text,
    count: 0,
  });

  const visibleCount = progress.forText === text ? progress.count : 0;

  useEffect(() => {
    if (!text) return;

    const interval = window.setInterval(() => {
      setProgress((prev) => {
        const currentCount = prev.forText === text ? prev.count : 0;
        if (currentCount >= text.length) {
          window.clearInterval(interval);
          return prev;
        }
        return { forText: text, count: currentCount + 1 };
      });
    }, speedMs);

    return () => window.clearInterval(interval);
  }, [text, speedMs]);

  return <span>{text.slice(0, visibleCount)}</span>;
}
