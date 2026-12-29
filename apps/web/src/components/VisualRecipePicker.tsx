import { useId, useRef, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';
import { VISUAL_RECIPES, type VisualRecipeId } from '@peta/document-schema';
import { VisualRecipePreview } from './VisualRecipePreview';
import { useMapColorMode, type MapColorMode } from './useMapColorMode';
import './VisualRecipePicker.css';

export interface VisualRecipePickerProps {
  value: VisualRecipeId | null;
  onChange: (recipeId: VisualRecipeId) => void;
  theme?: string;
  colorMode?: MapColorMode;
  disabled?: boolean;
  label?: string;
  compact?: boolean;
  autoFocus?: boolean;
}

export function VisualRecipePicker({ value, onChange, theme = 'minimal', colorMode, disabled = false, label = 'Template gaya', compact = false, autoFocus = false }: VisualRecipePickerProps) {
  const resolvedColorMode = useMapColorMode(colorMode);
  const id = useId();
  const buttons = useRef(new Map<VisualRecipeId, HTMLButtonElement>());
  const tabEntry = value ?? VISUAL_RECIPES[0]!.id;

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % VISUAL_RECIPES.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + VISUAL_RECIPES.length) % VISUAL_RECIPES.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = VISUAL_RECIPES.length - 1;
    else return;
    event.preventDefault();
    event.stopPropagation();
    const recipe = VISUAL_RECIPES[next]!;
    onChange(recipe.id);
    buttons.current.get(recipe.id)?.focus();
  };

  return (
    <div className={`peta-visual-recipe-picker${compact ? ' peta-visual-recipe-picker-compact' : ''}`} role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}>
      {VISUAL_RECIPES.map((recipe, index) => (
        <button
          key={recipe.id}
          ref={(button) => {
            if (button) buttons.current.set(recipe.id, button);
            else buttons.current.delete(recipe.id);
          }}
          type="button"
          role="radio"
          aria-checked={value === recipe.id}
          aria-labelledby={`${id}-${recipe.id}-label`}
          aria-describedby={`${id}-${recipe.id}-description`}
          tabIndex={!disabled && tabEntry === recipe.id ? 0 : -1}
          disabled={disabled}
          className={`peta-visual-recipe-choice${value === recipe.id ? ' is-selected' : ''}`}
          data-visual-recipe={recipe.id}
          data-autofocus={autoFocus && tabEntry === recipe.id ? '' : undefined}
          onClick={() => onChange(recipe.id)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          <span className="peta-visual-recipe-preview" aria-hidden="true"><VisualRecipePreview recipeId={recipe.id} theme={theme} colorMode={resolvedColorMode} /></span>
          <span className="peta-visual-recipe-label">
            <strong id={`${id}-${recipe.id}-label`}>{recipe.label}</strong>
            <span className="peta-visual-recipe-status" aria-hidden="true">{value === recipe.id && <Check size={15} />}</span>
          </span>
          <span className="peta-visual-recipe-description" id={`${id}-${recipe.id}-description`}>{recipe.description}</span>
        </button>
      ))}
    </div>
  );
}
