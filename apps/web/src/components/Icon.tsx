import type { LucideIcon } from 'lucide-react';
export function Icon({ icon: I, size=16 }: { icon: LucideIcon; size?: number }) { return <I size={size} strokeWidth={1.8} aria-hidden="true"/> }
