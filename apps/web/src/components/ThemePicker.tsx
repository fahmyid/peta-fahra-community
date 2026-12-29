import { useId, useRef, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';
import { THEME_CATALOG, type ThemeName } from '@peta/document-schema';
import { ThemePreview } from './ThemePreview';
import { useMapColorMode, type MapColorMode } from './useMapColorMode';
import './ThemePicker.css';

export interface ThemePickerProps {
  value: ThemeName;
  onChange: (theme: ThemeName) => void;
  colorMode?: MapColorMode;
  disabled?: boolean;
  label?: string;
  compact?: boolean;
}

export function ThemePicker({ value, onChange, colorMode, disabled = false, label = 'Tema peta', compact = false }: ThemePickerProps) {
  const resolvedColorMode = useMapColorMode(colorMode);
  const id = useId();
  const buttons = useRef(new Map<ThemeName, HTMLButtonElement>());

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % THEME_CATALOG.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + THEME_CATALOG.length) % THEME_CATALOG.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = THEME_CATALOG.length - 1;
    else return;
    event.preventDefault();
    event.stopPropagation();
    const theme = THEME_CATALOG[next]!;
    onChange(theme.id);
    buttons.current.get(theme.id)?.focus();
  };

  return (
    <div className={`peta-theme-picker${compact ? ' peta-theme-picker-compact' : ''}`} role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}>
      {THEME_CATALOG.map((theme, index) => (
        <button
          key={theme.id}
          ref={(button) => {
            if (button) buttons.current.set(theme.id, button);
            else buttons.current.delete(theme.id);
          }}
          type="button"
          role="radio"
          aria-checked={value === theme.id}
          aria-labelledby={`${id}-${theme.id}-label`}
          aria-describedby={`${id}-${theme.id}-description`}
          tabIndex={!disabled && value === theme.id ? 0 : -1}
          disabled={disabled}
          className={`peta-theme-choice${value === theme.id ? ' is-selected' : ''}`}
          data-theme={theme.id}
          onClick={() => onChange(theme.id)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          <span className="peta-theme-choice-preview" aria-hidden="true"><ThemePreview theme={theme.id} colorMode={resolvedColorMode} /></span>
          <span className="peta-theme-choice-label">
            <strong id={`${id}-${theme.id}-label`}>{theme.label}</strong>
            <span className="peta-theme-choice-status" aria-hidden="true">{value === theme.id && <Check size={15} />}</span>
          </span>
          <span className="peta-theme-choice-description" id={`${id}-${theme.id}-description`}>{theme.description}</span>
        </button>
      ))}
    </div>
  );
}
