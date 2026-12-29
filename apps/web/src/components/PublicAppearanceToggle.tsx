import { Moon, Sun } from 'lucide-react';
import type { ResolvedColorMode } from '../lib/theme';
import { useMapColorMode } from './useMapColorMode';

export interface PublicAppearanceProps {
  colorMode?: ResolvedColorMode;
  onColorModeChange?: (mode: ResolvedColorMode) => void;
}

export function PublicAppearanceToggle({ colorMode, onColorModeChange }: PublicAppearanceProps) {
  const resolvedMode = useMapColorMode(colorMode);
  if (!onColorModeChange) return null;
  const nextMode = resolvedMode === 'dark' ? 'light' : 'dark';
  return (
    <button className="public-appearance-toggle" type="button" aria-label={`Gunakan mode ${nextMode === 'dark' ? 'gelap' : 'terang'}`} onClick={() => onColorModeChange(nextMode)}>
      {resolvedMode === 'dark' ? <Sun size={19} aria-hidden="true" /> : <Moon size={19} aria-hidden="true" />}
    </button>
  );
}
