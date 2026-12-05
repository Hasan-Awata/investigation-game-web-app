import { useEffect, useRef, useState } from 'react';

export function useMediaVisibility<T extends HTMLElement>(enabled: boolean, rootMargin = '200px', eager = false) {
  const ref = useRef<T>(null);
  const [entered, setEntered] = useState(false);
  const ready = enabled && (eager || entered || typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    const target = ref.current;
    if (!enabled || ready || !target) return;
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (active && entries.some(entry => entry.isIntersecting)) {
        setEntered(true);
        observer.disconnect();
      }
    }, { root: target.closest('[data-room-media-viewport]'), rootMargin });
    observer.observe(target);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [enabled, ready, rootMargin]);

  return { ref, ready };
}
